import { inWriteTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import type { JournalLine } from '@/domain/accounting/journal';
import { calculateReturnAllocation, roundRatio } from '@/domain/money';
import { receiveWeightedAverage } from '@/domain/inventory/costing';
import { postJournal } from '@/repositories/journalRepository';
import { nextDocumentNumber } from '@/repositories/sequenceRepository';
import { assertStockDate, finishPosting, startPosting, type PostingContext } from './postingSupport';

export interface SalesReturnInput extends PostingContext {
  invoiceId: string;
  items: readonly { invoiceItemId: string; quantityMilli: number; restock: boolean }[];
}
export interface PostedSalesReturn { id: string; number: string; totalMinor: number; costMinor: number; journalId: string }

/** Issues a credit note; paid portions become customer credit, without claiming a cash refund. */
export async function postSalesReturn(input: SalesReturnInput): Promise<PostedSalesReturn> {
  return inWriteTransaction(async (tx) => {
    const now = new Date().toISOString();
    const started = await startPosting<PostedSalesReturn>(tx, input, 'sales_return.post', now);
    if (started.saved) return started.saved;
    if (!input.items.length || new Set(input.items.map((line) => line.invoiceItemId)).size !== input.items.length) throw new Error('Select unique invoice lines to return.');
    const invoice = await tx.getFirstAsync<{ customerId: string | null; warehouseId: string; total: number; date: string }>("SELECT customer_id AS customerId,warehouse_id AS warehouseId,total_minor AS total,transaction_date AS date FROM invoices WHERE business_id=? AND id=? AND state='finalized'", input.businessId, input.invoiceId);
    if (!invoice?.customerId) throw new Error('Return requires a finalized customer invoice in this business.');
    if (input.transactionDate < invoice.date) throw new Error('Return date cannot precede the original invoice.');
    const lines = [];
    let totalMinor = 0;
    let costMinor = 0;
    for (const item of input.items) {
      const original = await tx.getFirstAsync<{ itemId: string; quantity: number; subtotal: number; tax: number; cost: number; itemType: string }>('SELECT catalog_item_id AS itemId,quantity_milli AS quantity,taxable_minor AS subtotal,tax_minor AS tax,cost_minor AS cost,item_type AS itemType FROM invoice_items WHERE business_id=? AND invoice_id=? AND id=?', input.businessId, input.invoiceId, item.invoiceItemId);
      if (!original) throw new Error('Return line does not belong to the selected invoice.');
      const previous = (await tx.getFirstAsync<{ quantity: number }>('SELECT COALESCE(SUM(quantity_milli),0) AS quantity FROM sales_return_items WHERE business_id=? AND invoice_item_id=?', input.businessId, item.invoiceItemId))?.quantity ?? 0;
      const amounts = calculateReturnAllocation({ originalQuantityMilli: original.quantity, previouslyReturnedMilli: previous, requestedQuantityMilli: item.quantityMilli, originalSubtotalMinor: original.subtotal, originalTaxMinor: original.tax });
      // Use the original stock issue, even if the catalog tracking flag changed later.
      const wasTracked = original.itemType === 'product' && !!await tx.getFirstAsync("SELECT id FROM stock_movements WHERE business_id=? AND catalog_item_id=? AND source_type='invoice' AND source_id=? AND movement_type='sale'", input.businessId, original.itemId, input.invoiceId);
      const restock = item.restock && wasTracked;
      const cost = restock ? roundRatio(BigInt(original.cost) * BigInt(previous + item.quantityMilli), BigInt(original.quantity)) - roundRatio(BigInt(original.cost) * BigInt(previous), BigInt(original.quantity)) : 0;
      lines.push({ ...item, ...amounts, cost, restock, itemId: original.itemId });
      totalMinor += amounts.totalMinor;
      costMinor += cost;
      if (!Number.isSafeInteger(totalMinor) || !Number.isSafeInteger(costMinor)) throw new Error('Return exceeds the safe integer range.');
    }
    if (totalMinor <= 0) throw new Error('A credit note total must be greater than zero.');
    const id = newUuid();
    const number = await nextDocumentNumber(tx, input.businessId, 'sales_return');
    const paid = (await tx.getFirstAsync<{ amount: number }>("SELECT COALESCE(SUM(a.amount_minor),0) AS amount FROM payment_allocations a JOIN payments p ON p.business_id=a.business_id AND p.id=a.payment_id WHERE a.business_id=? AND a.invoice_id=? AND p.state='posted'", input.businessId, input.invoiceId))?.amount ?? 0;
    const credited = (await tx.getFirstAsync<{ amount: number }>('SELECT COALESCE(SUM(total_minor),0) AS amount FROM sales_returns WHERE business_id=? AND invoice_id=?', input.businessId, input.invoiceId))?.amount ?? 0;
    const receivableCredit = Math.min(totalMinor, Math.max(0, invoice.total - paid - credited));
    await tx.runAsync('INSERT INTO sales_returns (id,business_id,return_number,operation_id,invoice_id,customer_id,transaction_date,total_minor,created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, input.businessId, number, input.operationId, input.invoiceId, invoice.customerId, input.transactionDate, totalMinor, now);
    for (const line of lines) {
      await tx.runAsync('INSERT INTO sales_return_items (id,business_id,return_id,invoice_item_id,quantity_milli,subtotal_minor,tax_minor,total_minor,cost_minor,restockable) VALUES (?,?,?,?,?,?,?,?,?,?)', newUuid(), input.businessId, id, line.invoiceItemId, line.quantityMilli, line.subtotalMinor, line.taxMinor, line.totalMinor, line.cost, line.restock ? 1 : 0);
      if (line.restock) {
        await assertStockDate(tx, input, line.itemId, invoice.warehouseId);
        const current = await tx.getFirstAsync<{ quantityMilli: number; inventoryValueMinor: number }>('SELECT quantity_milli AS quantityMilli,inventory_value_minor AS inventoryValueMinor FROM stock_balances WHERE business_id=? AND catalog_item_id=? AND warehouse_id=?', input.businessId, line.itemId, invoice.warehouseId);
        const next = receiveWeightedAverage(current ?? { quantityMilli: 0, inventoryValueMinor: 0 }, { quantityMilli: line.quantityMilli, inventoryValueMinor: line.cost });
        await tx.runAsync('INSERT INTO stock_balances (business_id,catalog_item_id,warehouse_id,quantity_milli,inventory_value_minor,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(business_id,catalog_item_id,warehouse_id) DO UPDATE SET quantity_milli=excluded.quantity_milli,inventory_value_minor=excluded.inventory_value_minor,updated_at=excluded.updated_at', input.businessId, line.itemId, invoice.warehouseId, next.quantityMilli, next.inventoryValueMinor, now);
        await tx.runAsync(`INSERT INTO stock_movements (id,business_id,catalog_item_id,warehouse_id,operation_id,movement_type,quantity_delta_milli,value_delta_minor,unit_cost_snapshot_minor,source_type,source_id,transaction_date,created_at) VALUES (?,?,?,?,?,'sales_return',?,?,?,'sales_return',?,?,?)`, newUuid(), input.businessId, line.itemId, invoice.warehouseId, input.operationId, line.quantityMilli, line.cost, roundRatio(BigInt(line.cost) * 1000n, BigInt(line.quantityMilli)), id, input.transactionDate, now);
      }
    }
    const subtotal = lines.reduce((sum, line) => sum + line.subtotalMinor, 0);
    const tax = totalMinor - subtotal;
    const journalLines: JournalLine[] = [];
    if (subtotal) journalLines.push({ accountKey: 'sales_returns', debitMinor: subtotal, creditMinor: 0 });
    if (tax) journalLines.push({ accountKey: 'sales_tax_payable', debitMinor: tax, creditMinor: 0 });
    if (receivableCredit) journalLines.push({ accountKey: 'accounts_receivable', debitMinor: 0, creditMinor: receivableCredit, partyType: 'customer', partyId: invoice.customerId });
    if (totalMinor > receivableCredit) journalLines.push({ accountKey: 'customer_advances', debitMinor: 0, creditMinor: totalMinor - receivableCredit, partyType: 'customer', partyId: invoice.customerId });
    if (costMinor) journalLines.push({ accountKey: 'inventory', debitMinor: costMinor, creditMinor: 0 }, { accountKey: 'cost_of_goods_sold', debitMinor: 0, creditMinor: costMinor });
    const journal = await postJournal(tx, { ...input, description: `Credit note ${number}`, sourceType: 'sales_return', sourceId: id, lines: journalLines, now });
    const result = { id, number, totalMinor, costMinor, journalId: journal.id };
    await finishPosting(tx, input, 'sales_return.posted', 'sales_return', result, now);
    return result;
  });
}
