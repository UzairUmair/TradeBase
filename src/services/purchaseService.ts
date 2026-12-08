import { inWriteTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { DomainError } from '@/domain/errors';
import { multiplyPriceByQuantity, percentageOf } from '@/domain/money';
import { receiveWeightedAverage } from '@/domain/inventory/costing';
import { appendAudit, beginOperation, completeOperation } from '@/repositories/operationRepository';
import { nextDocumentNumber } from '@/repositories/sequenceRepository';
import { postJournal } from '@/repositories/journalRepository';
import { assertPostingDateOpen, assertStockDate } from './postingSupport';

export interface PurchaseInput {
  businessId: string;
  operationId: string;
  supplierId: string;
  warehouseId?: string;
  transactionDate: string;
  dueDate?: string;
  supplierBillNo?: string;
  notes?: string;
  items: readonly { catalogItemId: string; quantityMilli: number; unitCostMinor: number; discountMinor?: number; taxRateBps?: number }[];
}

export interface PostedPurchase { id: string; number: string; totalMinor: number; journalId: string }

function parseSaved<T>(json: string | null): T {
  if (!json) throw new Error('Completed operation is missing its result.');
  return JSON.parse(json) as T;
}

function validDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

export async function postPurchase(input: PurchaseInput): Promise<PostedPurchase> {
  if (!input.items.length) throw new DomainError('INVALID_ALLOCATION', 'A purchase needs at least one item.');
  if (new Set(input.items.map((line) => line.catalogItemId)).size !== input.items.length) throw new Error('Combine duplicate catalog items before posting.');
  if (!validDate(input.transactionDate) || (input.dueDate && !validDate(input.dueDate))) throw new DomainError('INVALID_MONEY', 'Enter valid purchase and due dates.');
  if (input.dueDate && input.dueDate < input.transactionDate) throw new Error('Due date cannot precede the purchase date.');
  return inWriteTransaction(async (tx) => {
    const now = new Date().toISOString();
    const completed = await beginOperation(tx, { businessId: input.businessId, operationId: input.operationId, operationType: 'purchase.post', now, payload: input });
    if (completed?.state === 'completed') return parseSaved<PostedPurchase>(completed.resultJson);
    await assertPostingDateOpen(tx, input);
    const business = await tx.getFirstAsync<{ currencyCode: string }>('SELECT currency_code AS currencyCode FROM businesses WHERE id=? AND archived_at IS NULL', input.businessId);
    if (!business) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The business is unavailable on this device.');
    const supplier = await tx.getFirstAsync<{ id: string }>('SELECT id FROM suppliers WHERE business_id=? AND id=? AND archived_at IS NULL', input.businessId, input.supplierId);
    if (!supplier) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'Supplier is unavailable in this business.');
    const warehouseId = input.warehouseId ?? JSON.parse((await tx.getFirstAsync<{ value: string }>("SELECT value_json AS value FROM business_settings WHERE business_id=? AND key='default_warehouse_id'", input.businessId))?.value ?? 'null') as string;
    if (!warehouseId || !(await tx.getFirstAsync('SELECT id FROM warehouses WHERE business_id=? AND id=? AND archived_at IS NULL', input.businessId, warehouseId))) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'Receiving warehouse is unavailable in this business.');

    const lines = [] as { id: string; itemId: string; name: string; qty: number; unitCost: number; gross: number; discount: number; taxRate: number; tax: number; total: number }[];
    for (const item of input.items) {
      if (!Number.isSafeInteger(item.quantityMilli) || item.quantityMilli <= 0 || !Number.isSafeInteger(item.unitCostMinor) || item.unitCostMinor < 0) throw new DomainError('INVALID_QUANTITY', 'Purchase quantities and unit costs must be valid non-negative integers.');
      const catalog = await tx.getFirstAsync<{ name: string; itemType: string; tracksInventory: number }>('SELECT name,item_type AS itemType,tracks_inventory AS tracksInventory FROM catalog_items WHERE business_id=? AND id=? AND archived_at IS NULL', input.businessId, item.catalogItemId);
      if (!catalog || catalog.itemType !== 'product' || catalog.tracksInventory !== 1) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'A purchased stock item is unavailable in this business.');
      const gross = multiplyPriceByQuantity(item.unitCostMinor, item.quantityMilli);
      const discount = item.discountMinor ?? 0;
      if (!Number.isSafeInteger(discount) || discount < 0 || discount > gross) throw new DomainError('DISCOUNT_TOO_LARGE', 'Purchase discount cannot exceed its line amount.');
      const rate = item.taxRateBps ?? 0;
      const tax = percentageOf(gross - discount, rate);
      lines.push({ id: newUuid(), itemId: item.catalogItemId, name: catalog.name, qty: item.quantityMilli, unitCost: item.unitCostMinor, gross, discount, taxRate: rate, tax, total: gross - discount + tax });
    }
    const totalMinor = lines.reduce((sum, line) => sum + line.total, 0);
    if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0) throw new DomainError('INVALID_MONEY', 'Purchase total must be greater than zero.');
    const id = newUuid();
    const number = await nextDocumentNumber(tx, input.businessId, 'purchase');
    await tx.runAsync(
      `INSERT INTO purchases (id,business_id,purchase_number,supplier_id,warehouse_id,operation_id,currency_code,transaction_date,due_date,supplier_bill_no,state,subtotal_minor,discount_minor,tax_minor,shipping_minor,charges_minor,total_minor,finalized_at,notes,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,'finalized',?,?,?,?,?, ?,?,?,?,?)`,
      id, input.businessId, number, input.supplierId, warehouseId, input.operationId, business.currencyCode, input.transactionDate, input.dueDate ?? null, input.supplierBillNo?.trim() ?? '',
      lines.reduce((sum, line) => sum + line.gross, 0), lines.reduce((sum, line) => sum + line.discount, 0), lines.reduce((sum, line) => sum + line.tax, 0), 0, 0, totalMinor, now, input.notes?.trim() ?? '', now, now,
    );
    for (const line of lines) {
      await assertStockDate(tx, input, line.itemId, warehouseId);
      await tx.runAsync(
        `INSERT INTO purchase_items (id,business_id,purchase_id,catalog_item_id,description_snapshot,quantity_milli,unit_cost_minor,gross_minor,discount_minor,tax_rate_bps,tax_minor,total_minor)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        line.id, input.businessId, id, line.itemId, line.name, line.qty, line.unitCost, line.gross, line.discount, line.taxRate, line.tax, line.total,
      );
      const current = await tx.getFirstAsync<{ quantityMilli: number; inventoryValueMinor: number }>('SELECT quantity_milli AS quantityMilli,inventory_value_minor AS inventoryValueMinor FROM stock_balances WHERE business_id=? AND catalog_item_id=? AND warehouse_id=?', input.businessId, line.itemId, warehouseId);
      const next = receiveWeightedAverage(current ?? { quantityMilli: 0, inventoryValueMinor: 0 }, { quantityMilli: line.qty, inventoryValueMinor: line.total });
      await tx.runAsync(
        `INSERT INTO stock_balances (business_id,catalog_item_id,warehouse_id,quantity_milli,inventory_value_minor,updated_at) VALUES (?,?,?,?,?,?)
         ON CONFLICT(business_id,catalog_item_id,warehouse_id) DO UPDATE SET quantity_milli=excluded.quantity_milli,inventory_value_minor=excluded.inventory_value_minor,updated_at=excluded.updated_at`,
        input.businessId, line.itemId, warehouseId, next.quantityMilli, next.inventoryValueMinor, now,
      );
      await tx.runAsync(
        `INSERT INTO stock_movements (id,business_id,catalog_item_id,warehouse_id,operation_id,movement_type,quantity_delta_milli,value_delta_minor,unit_cost_snapshot_minor,source_type,source_id,transaction_date,created_at,reason)
         VALUES (?,?,?,?,?,'purchase',?,?,?,?,?,?,?,?)`,
        newUuid(), input.businessId, line.itemId, warehouseId, input.operationId, line.qty, line.total, line.unitCost, 'purchase', id, input.transactionDate, now, input.supplierBillNo?.trim() ?? '',
      );
      await tx.runAsync('UPDATE catalog_items SET purchase_price_minor=?,updated_at=?,version=version+1 WHERE business_id=? AND id=?', line.unitCost, now, input.businessId, line.itemId);
    }
    const journal = await postJournal(tx, {
      businessId: input.businessId, operationId: input.operationId, transactionDate: input.transactionDate,
      description: `Purchase ${number}`, sourceType: 'purchase', sourceId: id,
      lines: [
        { accountKey: 'inventory', debitMinor: totalMinor, creditMinor: 0, memo: `Inventory received on ${number}` },
        { accountKey: 'accounts_payable', debitMinor: 0, creditMinor: totalMinor, partyType: 'supplier', partyId: input.supplierId, memo: `Amount due to ${input.supplierId}` },
      ], now,
    });
    await appendAudit(tx, { id: newUuid(), businessId: input.businessId, operationId: input.operationId, action: 'purchase.posted', entityType: 'purchase', entityId: id, summary: { number, totalMinor, supplierId: input.supplierId }, now });
    await tx.runAsync('INSERT INTO activity_events (id,business_id,operation_id,event_type,title,description,entity_type,entity_id,created_at) VALUES (?,?,?,?,?,?,?,?,?)', newUuid(), input.businessId, input.operationId, 'purchase.posted', `Purchase ${number}`, `Inventory purchase recorded for ${totalMinor} minor units.`, 'purchase', id, now);
    const result = { id, number, totalMinor, journalId: journal.id };
    await completeOperation(tx, { businessId: input.businessId, operationId: input.operationId, entityType: 'purchase', entityId: id, result, now });
    return result;
  });
}
