import { inWriteTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { calculateInvoice } from '@/domain/money';
import { nextDocumentNumber } from '@/repositories/sequenceRepository';
import { postInvoiceInTransaction, type InvoiceInput, type PostedInvoice } from './invoiceService';
import { assertDate, finishPosting, resolveWarehouse, startPosting, type PostingContext } from './postingSupport';

export interface QuotationInput extends PostingContext {
  customerId: string;
  warehouseId?: string;
  validUntil: string;
  notes?: string;
  terms?: string;
  invoiceDiscountMinor?: number;
  items: InvoiceInput['items'];
}
export interface SavedQuotation { id: string; number: string; totalMinor: number }

/** Quotes persist price snapshots, without creating inventory or accounting entries. */
export async function saveQuotation(input: QuotationInput): Promise<SavedQuotation> {
  return inWriteTransaction(async (tx) => {
    const now = new Date().toISOString();
    const started = await startPosting<SavedQuotation>(tx, input, 'quotation.create', now);
    if (started.saved) return started.saved;
    assertDate(input.validUntil);
    if (input.validUntil < input.transactionDate) throw new Error('Quotation expiry cannot precede its date.');
    if (!input.items.length || new Set(input.items.map((line) => line.catalogItemId)).size !== input.items.length) throw new Error('Select unique quotation items.');
    if (!await tx.getFirstAsync('SELECT id FROM customers WHERE business_id=? AND id=? AND archived_at IS NULL', input.businessId, input.customerId)) throw new Error('Customer is unavailable in this business.');
    const warehouseId = await resolveWarehouse(tx, input.businessId, input.warehouseId);
    const items = [];
    for (const item of input.items) {
      if (item.taxInclusive) throw new Error('Quotation entry currently supports tax-exclusive prices.');
      const catalog = await tx.getFirstAsync<{ name: string; itemType: 'product' | 'service'; taxRateBps: number }>('SELECT name,item_type AS itemType,tax_rate_bps AS taxRateBps FROM catalog_items WHERE business_id=? AND id=? AND archived_at IS NULL', input.businessId, item.catalogItemId);
      if (!catalog) throw new Error('Quotation item is unavailable in this business.');
      items.push({ ...item, ...catalog, id: item.catalogItemId, taxRateBps: item.taxRateBps ?? catalog.taxRateBps });
    }
    const totals = calculateInvoice({ lines: items, invoiceDiscountMinor: input.invoiceDiscountMinor });
    if (totals.totalMinor <= 0) throw new Error('Quotation total must be greater than zero.');
    const id = newUuid();
    const number = await nextDocumentNumber(tx, input.businessId, 'quotation');
    await tx.runAsync(`INSERT INTO quotations (id,business_id,quotation_number,customer_id,warehouse_id,currency_code,transaction_date,valid_until,status,operation_id,subtotal_minor,discount_minor,tax_minor,total_minor,notes,terms,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,'draft',?,?,?,?,?,?,?,?,?)`, id, input.businessId, number, input.customerId, warehouseId, started.currencyCode, input.transactionDate, input.validUntil, input.operationId, totals.grossMinor, totals.itemDiscountMinor + totals.invoiceDiscountMinor, totals.taxMinor, totals.totalMinor, input.notes?.trim() ?? '', input.terms?.trim() ?? '', now, now);
    for (let index = 0; index < items.length; index++) {
      const item = items[index]!;
      const line = totals.lines[index]!;
      await tx.runAsync('INSERT INTO quotation_items (id,business_id,quotation_id,catalog_item_id,item_type,description_snapshot,quantity_milli,unit_price_minor,discount_minor,tax_rate_bps,tax_minor,total_minor) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', newUuid(), input.businessId, id, item.catalogItemId, item.itemType, item.name, item.quantityMilli, item.unitPriceMinor, line.itemDiscountMinor + line.invoiceDiscountMinor, item.taxRateBps, line.taxMinor, line.totalMinor);
    }
    const result = { id, number, totalMinor: totals.totalMinor };
    await finishPosting(tx, input, 'quotation.created', 'quotation', result, now);
    return result;
  });
}

/** Conversion links the quote and stock/accounting posting in one transaction. */
export async function convertQuotation(input: PostingContext & { quotationId: string; dueDate?: string }): Promise<PostedInvoice> {
  return inWriteTransaction(async (tx) => {
    const now = new Date().toISOString();
    const started = await startPosting<PostedInvoice>(tx, input, `quotation.convert:${input.quotationId}`, now);
    if (started.saved) return started.saved;
    const quote = await tx.getFirstAsync<{ customerId: string; warehouseId: string; validUntil: string; date: string; status: string; convertedId: string | null; notes: string; terms: string; total: number }>('SELECT customer_id AS customerId,warehouse_id AS warehouseId,valid_until AS validUntil,transaction_date AS date,status,converted_invoice_id AS convertedId,notes,terms,total_minor AS total FROM quotations WHERE business_id=? AND id=?', input.businessId, input.quotationId);
    if (!quote || quote.convertedId || ['converted', 'expired', 'rejected'].includes(quote.status)) throw new Error('Choose an unconverted, active quotation.');
    if (input.transactionDate < quote.date || input.transactionDate > quote.validUntil) throw new Error('Conversion date must fall within the quotation validity period.');
    const items = await tx.getAllAsync<{ catalogItemId: string; quantityMilli: number; unitPriceMinor: number; discountMinor: number; taxRateBps: number }>('SELECT catalog_item_id AS catalogItemId,quantity_milli AS quantityMilli,unit_price_minor AS unitPriceMinor,discount_minor AS discountMinor,tax_rate_bps AS taxRateBps FROM quotation_items WHERE business_id=? AND quotation_id=? ORDER BY rowid', input.businessId, input.quotationId);
    const result = await postInvoiceInTransaction(tx, { ...input, operationId: newUuid(), parentOperationId: input.operationId, customerId: quote.customerId, warehouseId: quote.warehouseId, notes: quote.notes, terms: quote.terms, items: items.map((item) => ({ ...item, discount: { kind: 'fixed', value: item.discountMinor } })) });
    if (result.totalMinor !== quote.total) throw new Error('The quotation snapshot no longer matches its converted invoice.');
    await tx.runAsync("UPDATE quotations SET status='converted',converted_invoice_id=?,updated_at=? WHERE business_id=? AND id=?", result.id, now, input.businessId, input.quotationId);
    await finishPosting(tx, input, 'quotation.converted', 'quotation', result, now, input.quotationId);
    return result;
  });
}
