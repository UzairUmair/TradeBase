import { inWriteTransaction, type DatabaseTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { issueAtMovingAverage, receiveWeightedAverage, type StockPosition } from '@/domain/inventory/costing';
import { multiplyPriceByQuantity, roundRatio } from '@/domain/money';
import { postJournal } from '@/repositories/journalRepository';
import { nextDocumentNumber } from '@/repositories/sequenceRepository';
import { assertStockDate, finishPosting, resolveWarehouse, startPosting, type PostingContext } from './postingSupport';

interface StockInput extends PostingContext {
  catalogItemId: string;
  warehouseId: string;
  quantityMilli: number;
  note: string;
}
interface StockResult { id: string; number: string; totalMinor: number }

async function position(tx: DatabaseTransaction, input: StockInput, warehouseId: string): Promise<StockPosition> {
  return await tx.getFirstAsync<StockPosition>('SELECT quantity_milli AS quantityMilli,inventory_value_minor AS inventoryValueMinor FROM stock_balances WHERE business_id=? AND catalog_item_id=? AND warehouse_id=?', input.businessId, input.catalogItemId, warehouseId) ?? { quantityMilli: 0, inventoryValueMinor: 0 };
}

async function writeMovement(tx: DatabaseTransaction, input: StockInput, result: StockResult, warehouseId: string, next: StockPosition, quantity: number, value: number, type: string, now: string): Promise<void> {
  await tx.runAsync(`INSERT INTO stock_balances (business_id,catalog_item_id,warehouse_id,quantity_milli,inventory_value_minor,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(business_id,catalog_item_id,warehouse_id) DO UPDATE SET quantity_milli=excluded.quantity_milli,inventory_value_minor=excluded.inventory_value_minor,updated_at=excluded.updated_at`, input.businessId, input.catalogItemId, warehouseId, next.quantityMilli, next.inventoryValueMinor, now);
  const unitCost = roundRatio(BigInt(Math.abs(value)) * 1000n, BigInt(Math.abs(quantity)));
  await tx.runAsync(`INSERT INTO stock_movements (id,business_id,catalog_item_id,warehouse_id,operation_id,movement_type,quantity_delta_milli,value_delta_minor,unit_cost_snapshot_minor,source_type,source_id,transaction_date,created_at,reason) VALUES (?,?,?,?,?,?,?,?,?,'stock',?,?,?,?)`, newUuid(), input.businessId, input.catalogItemId, warehouseId, input.operationId, type, quantity, value, unitCost, result.id, input.transactionDate, now, input.note.trim());
}

/** Reconciliation quantities are absolute counts, read atomically with the adjustment. */
export async function postStockChange(input: StockInput & { mode: 'adjust' | 'reconcile' | 'transfer'; destinationWarehouseId?: string; unitCostMinor?: number; reason?: 'count_correction' | 'damaged' | 'found' }): Promise<StockResult> {
  if (!input.note.trim()) throw new Error('Explain the stock change.');
  if (!Number.isSafeInteger(input.quantityMilli) || (input.mode !== 'adjust' && input.quantityMilli < 0)) throw new Error('Enter a valid quantity with at most three decimal places.');
  if (input.unitCostMinor !== undefined && (!Number.isSafeInteger(input.unitCostMinor) || input.unitCostMinor < 0)) throw new Error('Unit cost must be a non-negative amount in minor units.');
  return inWriteTransaction(async (tx) => {
    const now = new Date().toISOString();
    const started = await startPosting<StockResult>(tx, input, `stock.${input.mode}`, now);
    if (started.saved) return started.saved;
    const warehouseId = await resolveWarehouse(tx, input.businessId, input.warehouseId);
    const item = await tx.getFirstAsync<{ cost: number }>(`SELECT purchase_price_minor AS cost FROM catalog_items WHERE business_id=? AND id=? AND item_type='product' AND tracks_inventory=1 AND archived_at IS NULL`, input.businessId, input.catalogItemId);
    if (!item) throw new Error('Select an inventory product in this business.');
    await assertStockDate(tx, input, input.catalogItemId, warehouseId);
    const current = await position(tx, input, warehouseId);
    const delta = input.mode === 'reconcile' ? input.quantityMilli - current.quantityMilli : input.quantityMilli;
    if (!Number.isSafeInteger(delta) || delta === 0) throw new Error('The stock change must be non-zero.');
    if (input.mode === 'adjust' && ((input.reason === 'damaged' && delta > 0) || (input.reason === 'found' && delta < 0))) throw new Error('Damaged stock removes units; found stock adds units.');
    await tx.runAsync(`INSERT OR IGNORE INTO document_sequences (business_id,document_type,prefix,next_number,width) VALUES (?,'stock','STK',1,6)`, input.businessId);
    const result: StockResult = { id: newUuid(), number: await nextDocumentNumber(tx, input.businessId, 'stock'), totalMinor: 0 };
    if (input.mode === 'transfer') {
      if (delta <= 0) throw new Error('Transfer quantity must be positive.');
      const destination = await resolveWarehouse(tx, input.businessId, input.destinationWarehouseId);
      if (destination === warehouseId) throw new Error('Choose a different destination warehouse.');
      await assertStockDate(tx, input, input.catalogItemId, destination);
      const issued = issueAtMovingAverage(current, delta);
      const received = receiveWeightedAverage(await position(tx, input, destination), { quantityMilli: delta, inventoryValueMinor: issued.costMinor });
      result.totalMinor = issued.costMinor;
      await writeMovement(tx, input, result, warehouseId, issued.remaining, -delta, -issued.costMinor, 'transfer_out', now);
      await writeMovement(tx, input, result, destination, received, delta, issued.costMinor, 'transfer_in', now);
    } else {
      let next: StockPosition;
      let value: number;
      if (delta < 0) {
        const issued = issueAtMovingAverage(current, -delta);
        next = issued.remaining;
        value = 0 - issued.costMinor;
      } else {
        value = multiplyPriceByQuantity(input.unitCostMinor ?? item.cost, delta);
        next = receiveWeightedAverage(current, { quantityMilli: delta, inventoryValueMinor: value });
      }
      result.totalMinor = Math.abs(value);
      await writeMovement(tx, input, result, warehouseId, next, delta, value, input.mode === 'reconcile' ? 'reconciliation' : delta > 0 ? 'adjustment_in' : 'adjustment_out', now);
      if (value !== 0) await postJournal(tx, { ...input, description: `Stock ${result.number}: ${input.note.trim()}`, sourceType: 'stock', sourceId: result.id, now, lines: value > 0 ? [
        { accountKey: 'inventory', debitMinor: value, creditMinor: 0 },
        { accountKey: 'other_income', debitMinor: 0, creditMinor: value },
      ] : [
        { accountKey: 'inventory_losses', debitMinor: -value, creditMinor: 0 },
        { accountKey: 'inventory', debitMinor: 0, creditMinor: -value },
      ] });
    }
    await finishPosting(tx, input, `stock.${input.mode}`, 'stock', result, now);
    return result;
  });
}
