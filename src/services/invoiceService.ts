import { inWriteTransaction, type DatabaseTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { DomainError } from '@/domain/errors';
import type { JournalLine } from '@/domain/accounting/journal';
import { issueAtMovingAverage } from '@/domain/inventory/costing';
import { calculateInvoice, roundRatio, type Discount } from '@/domain/money';
import { postJournal } from '@/repositories/journalRepository';
import { issueDocumentNumber } from '@/repositories/sequenceRepository';
import { assertDate, assertStockDate, finishPosting, resolveWarehouse, startPosting, type PostingContext } from './postingSupport';
import { postPaymentInTransaction } from './paymentService';

export interface InvoiceInput extends PostingContext {
  customerId: string | null;
  cashAccountId?: string;
  warehouseId?: string;
  dueDate?: string;
  notes?: string;
  terms?: string;
  invoiceDiscountMinor?: number;
  shippingMinor?: number;
  chargesMinor?: number;
  items: readonly { catalogItemId: string; quantityMilli: number; unitPriceMinor: number; discount?: Discount; taxRateBps?: number; taxInclusive?: boolean }[];
}
export interface PostedInvoice { id: string; number: string; totalMinor: number; costMinor: number; journalId: string; paymentId?: string }

/** Posts credit invoices or atomically settled cash sales. */
export async function postInvoice(input: InvoiceInput): Promise<PostedInvoice> {
  return inWriteTransaction((tx) => postInvoiceInTransaction(tx, input));
}

export async function postInvoiceInTransaction(tx: DatabaseTransaction, input: InvoiceInput): Promise<PostedInvoice> {
    const now = new Date().toISOString();
    const started = await startPosting<PostedInvoice>(tx, input, 'invoice.post', now);
    if (started.saved) return started.saved;
    if (!input.items.length) throw new Error('An invoice requires at least one item.');
    if (input.dueDate) { assertDate(input.dueDate); if (input.dueDate < input.transactionDate) throw new Error('Due date cannot precede the invoice date.'); }
    if (!input.customerId && !input.cashAccountId) throw new Error('Choose a customer for a credit invoice or a cash account for a walk-in sale.');
    if (input.customerId && !await tx.getFirstAsync('SELECT id FROM customers WHERE business_id=? AND id=? AND archived_at IS NULL', input.businessId, input.customerId)) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'Customer is unavailable in this business.');
    const warehouseId = await resolveWarehouse(tx, input.businessId, input.warehouseId);
    const items = [];
    for (const line of input.items) {
      const catalog = await tx.getFirstAsync<{ name: string; sku: string; itemType: 'product' | 'service'; tracksInventory: number; taxRateBps: number }>('SELECT name,sku,item_type AS itemType,tracks_inventory AS tracksInventory,tax_rate_bps AS taxRateBps FROM catalog_items WHERE business_id=? AND id=? AND archived_at IS NULL', input.businessId, line.catalogItemId);
      if (!catalog) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'Invoice item is unavailable in this business.');
      const rowId = newUuid();
      items.push({ ...line, ...catalog, id: rowId, rowId, allocationKey: `${line.catalogItemId}:${rowId}`, taxRateBps: line.taxRateBps ?? catalog.taxRateBps });
    }
    const totals = calculateInvoice({ lines: items, invoiceDiscountMinor: input.invoiceDiscountMinor, shipping: { amountMinor: input.shippingMinor ?? 0 }, additionalCharges: [{ amountMinor: input.chargesMinor ?? 0 }] });
    if (totals.totalMinor <= 0) throw new Error('Invoice total must be greater than zero.');
    const id = newUuid();
    const number = await issueDocumentNumber(tx, input.businessId, 'invoice', input.operationId);
    await tx.runAsync(`INSERT INTO invoices (id,business_id,invoice_number,customer_id,warehouse_id,operation_id,currency_code,transaction_date,due_date,state,subtotal_minor,item_discount_minor,document_discount_minor,tax_minor,shipping_minor,charges_minor,total_minor,notes,terms,finalized_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,'finalized',?,?,?,?,?,?,?,?,?,?,?,?)`, id, input.businessId, number, input.customerId, warehouseId, input.operationId, started.currencyCode, input.transactionDate, input.dueDate ?? input.transactionDate, totals.grossMinor, totals.itemDiscountMinor, totals.invoiceDiscountMinor, totals.taxMinor, totals.shippingMinor, totals.additionalChargesMinor, totals.totalMinor, input.notes?.trim() ?? '', input.terms?.trim() ?? '', now, now, now);
    let costMinor = 0;
    const journalLines: JournalLine[] = [{ accountKey: 'accounts_receivable', debitMinor: totals.totalMinor, creditMinor: 0, ...(input.customerId ? { partyType: 'customer' as const, partyId: input.customerId } : {}) }];
    // Match the server's bytewise client-line order without separating each
    // priced result from its original line.
    const postingOrder = items.map((item, index) => ({ id: item.rowId, index }))
      .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    for (const { index } of postingOrder) {
      const item = items[index]!;
      const line = totals.lines[index]!;
      let cost = 0;
      if (item.tracksInventory === 1) {
        await assertStockDate(tx, input, item.catalogItemId, warehouseId);
        const current = await tx.getFirstAsync<{ quantityMilli: number; inventoryValueMinor: number }>('SELECT quantity_milli AS quantityMilli,inventory_value_minor AS inventoryValueMinor FROM stock_balances WHERE business_id=? AND catalog_item_id=? AND warehouse_id=?', input.businessId, item.catalogItemId, warehouseId);
        const issue = issueAtMovingAverage(current ?? { quantityMilli: 0, inventoryValueMinor: 0 }, item.quantityMilli);
        cost = issue.costMinor;
        await tx.runAsync('UPDATE stock_balances SET quantity_milli=?,inventory_value_minor=?,updated_at=? WHERE business_id=? AND catalog_item_id=? AND warehouse_id=?', issue.remaining.quantityMilli, issue.remaining.inventoryValueMinor, now, input.businessId, item.catalogItemId, warehouseId);
        await tx.runAsync(`INSERT INTO stock_movements (id,business_id,catalog_item_id,warehouse_id,operation_id,movement_type,quantity_delta_milli,value_delta_minor,unit_cost_snapshot_minor,source_type,source_id,transaction_date,created_at) VALUES (?,?,?,?,?,'sale',?,?,?,'invoice',?,?,?)`, newUuid(), input.businessId, item.catalogItemId, warehouseId, input.operationId, -item.quantityMilli, -cost, roundRatio(BigInt(cost) * 1000n, BigInt(item.quantityMilli)), id, input.transactionDate, now);
      }
      costMinor += cost;
      if (!Number.isSafeInteger(costMinor)) throw new Error('Invoice cost exceeds the safe integer range.');
      await tx.runAsync(`INSERT INTO invoice_items (id,business_id,invoice_id,catalog_item_id,item_type,description_snapshot,sku_snapshot,quantity_milli,unit_price_minor,gross_minor,discount_minor,document_discount_minor,taxable_minor,tax_rate_bps,tax_minor,total_minor,cost_minor,tax_inclusive) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, item.rowId, input.businessId, id, item.catalogItemId, item.itemType, item.name, item.sku, item.quantityMilli, item.unitPriceMinor, line.grossMinor, line.itemDiscountMinor, line.invoiceDiscountMinor, line.taxableMinor, item.taxRateBps, line.taxMinor, line.totalMinor, cost, item.taxInclusive ? 1 : 0);
      if (line.taxableMinor > 0) journalLines.push({ accountKey: item.itemType === 'service' ? 'service_revenue' : 'sales_revenue', debitMinor: 0, creditMinor: line.taxableMinor });
    }
    const charges = totals.shippingMinor + totals.additionalChargesMinor;
    if (charges) journalLines.push({ accountKey: 'sales_revenue', debitMinor: 0, creditMinor: charges });
    if (totals.taxMinor) journalLines.push({ accountKey: 'sales_tax_payable', debitMinor: 0, creditMinor: totals.taxMinor });
    if (costMinor) journalLines.push({ accountKey: 'cost_of_goods_sold', debitMinor: costMinor, creditMinor: 0 }, { accountKey: 'inventory', debitMinor: 0, creditMinor: costMinor });
    const journal = await postJournal(tx, { ...input, description: `Invoice ${number}`, sourceType: 'invoice', sourceId: id, lines: journalLines, now });
    const result: PostedInvoice = { id, number, totalMinor: totals.totalMinor, costMinor, journalId: journal.id };
    if (input.cashAccountId) {
      const payment = await postPaymentInTransaction(tx, { ...input, operationId: newUuid(), parentOperationId: input.operationId, direction: 'in', partyId: input.customerId, financialAccountId: input.cashAccountId, amountMinor: totals.totalMinor, method: 'cash', note: `Cash sale ${number}`, allocations: [{ documentId: id, amountMinor: totals.totalMinor }] });
      result.paymentId = payment.id;
    }
    await finishPosting(tx, input, 'invoice.posted', 'invoice', result, now);
    return result;
}
