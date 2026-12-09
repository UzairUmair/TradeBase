import { inWriteTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { issueAtMovingAverage } from '@/domain/inventory/costing';
import type { JournalLine } from '@/domain/accounting/journal';
import { calculateReturnAllocation, roundRatio } from '@/domain/money';
import { postJournal } from '@/repositories/journalRepository';
import { nextDocumentNumber } from '@/repositories/sequenceRepository';
import { assertStockDate, finishPosting, startPosting, type PostingContext } from './postingSupport';

export interface PurchaseReturnInput extends PostingContext {
  purchaseId: string;
  items: readonly { purchaseItemId: string; quantityMilli: number }[];
}
export interface PostedPurchaseReturn { id: string; number: string; totalMinor: number; costMinor: number; journalId: string }

/** Supplier credit is independent of cash settlement; stock leaves at current carrying cost. */
export async function postPurchaseReturn(input: PurchaseReturnInput): Promise<PostedPurchaseReturn> {
  return inWriteTransaction(async tx => {
    const now = new Date().toISOString();
    const started = await startPosting<PostedPurchaseReturn>(tx, input, 'purchase_return.post', now);
    if (started.saved) return started.saved;
    if (!input.items.length || new Set(input.items.map(i => i.purchaseItemId)).size !== input.items.length) throw new Error('Select unique purchase lines to return.');
    const purchase = await tx.getFirstAsync<{ supplierId: string; warehouseId: string; total: number; date: string }>("SELECT supplier_id AS supplierId,warehouse_id AS warehouseId,total_minor AS total,transaction_date AS date FROM purchases WHERE business_id=? AND id=? AND state='finalized'", input.businessId, input.purchaseId);
    if (!purchase) throw new Error('Choose a finalized purchase in this business.');
    if (input.transactionDate < purchase.date) throw new Error('Return date cannot precede the purchase.');
    const id = newUuid();
    const number = await nextDocumentNumber(tx, input.businessId, 'purchase_return');
    const lines = [];
    const simulatedStock = new Map<string, { quantityMilli: number; inventoryValueMinor: number }>();
    let totalMinor = 0; let costMinor = 0;
    // Cloud lines retain this local ID as client_line_id; generated cloud IDs
    // cannot define a shared moving-average rounding order.
    const postingOrder = [...input.items].sort((a, b) => a.purchaseItemId < b.purchaseItemId ? -1 : a.purchaseItemId > b.purchaseItemId ? 1 : 0);
    for (const item of postingOrder) {
      const original = await tx.getFirstAsync<{ itemId: string; quantity: number; total: number }>('SELECT catalog_item_id AS itemId,quantity_milli AS quantity,total_minor AS total FROM purchase_items WHERE business_id=? AND purchase_id=? AND id=?', input.businessId, input.purchaseId, item.purchaseItemId);
      if (!original) throw new Error('Return line does not belong to the selected purchase.');
      const previous = (await tx.getFirstAsync<{ quantity: number }>('SELECT COALESCE(SUM(quantity_milli),0) AS quantity FROM purchase_return_items WHERE business_id=? AND purchase_item_id=?', input.businessId, item.purchaseItemId))?.quantity ?? 0;
      const allocation = calculateReturnAllocation({ originalQuantityMilli: original.quantity, previouslyReturnedMilli: previous, requestedQuantityMilli: item.quantityMilli, originalSubtotalMinor: original.total, originalTaxMinor: 0 });
      await assertStockDate(tx, input, original.itemId, purchase.warehouseId);
      const key = original.itemId;
      let current = simulatedStock.get(key);
      if (!current) {
        current = await tx.getFirstAsync<{ quantityMilli: number; inventoryValueMinor: number }>('SELECT quantity_milli AS quantityMilli,inventory_value_minor AS inventoryValueMinor FROM stock_balances WHERE business_id=? AND catalog_item_id=? AND warehouse_id=?', input.businessId, original.itemId, purchase.warehouseId) ?? { quantityMilli: 0, inventoryValueMinor: 0 };
      }
      const issue = issueAtMovingAverage(current, item.quantityMilli);
      simulatedStock.set(key, issue.remaining);
      lines.push({ ...item, itemId: original.itemId, total: allocation.totalMinor, cost: issue.costMinor, remaining: issue.remaining });
      totalMinor += allocation.totalMinor; costMinor += issue.costMinor;
      if (!Number.isSafeInteger(totalMinor) || !Number.isSafeInteger(costMinor)) throw new Error('Return exceeds the safe integer range.');
    }
    if (totalMinor <= 0) throw new Error('Supplier credit must be greater than zero.');
    const paid = (await tx.getFirstAsync<{ amount: number }>("SELECT COALESCE(SUM(a.amount_minor),0) AS amount FROM payment_allocations a JOIN payments p ON p.business_id=a.business_id AND p.id=a.payment_id WHERE a.business_id=? AND a.purchase_id=? AND p.state='posted'", input.businessId, input.purchaseId))?.amount ?? 0;
    const returned = (await tx.getFirstAsync<{ amount: number }>('SELECT COALESCE(SUM(total_minor),0) AS amount FROM purchase_returns WHERE business_id=? AND purchase_id=?', input.businessId, input.purchaseId))?.amount ?? 0;
    const payableDebit = Math.min(totalMinor, Math.max(0, purchase.total - paid - returned));
    await tx.runAsync('INSERT INTO purchase_returns (id,business_id,return_number,operation_id,purchase_id,supplier_id,transaction_date,total_minor,created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, input.businessId, number, input.operationId, input.purchaseId, purchase.supplierId, input.transactionDate, totalMinor, now);
    for (const line of lines) {
      await tx.runAsync('INSERT INTO purchase_return_items (id,business_id,return_id,purchase_item_id,quantity_milli,total_minor,cost_minor) VALUES (?,?,?,?,?,?,?)', newUuid(), input.businessId, id, line.purchaseItemId, line.quantityMilli, line.total, line.cost);
      await tx.runAsync(`INSERT INTO stock_movements (id,business_id,catalog_item_id,warehouse_id,operation_id,movement_type,quantity_delta_milli,value_delta_minor,unit_cost_snapshot_minor,source_type,source_id,transaction_date,created_at) VALUES (?,?,?,?,?,'purchase_return',?,?,?,'purchase_return',?,?,?)`, newUuid(), input.businessId, line.itemId, purchase.warehouseId, input.operationId, -line.quantityMilli, -line.cost, roundRatio(BigInt(line.cost) * 1000n, BigInt(line.quantityMilli)), id, input.transactionDate, now);
    }
    for (const [itemId, remaining] of simulatedStock) {
      await tx.runAsync('UPDATE stock_balances SET quantity_milli=?,inventory_value_minor=?,updated_at=? WHERE business_id=? AND catalog_item_id=? AND warehouse_id=?', remaining.quantityMilli, remaining.inventoryValueMinor, now, input.businessId, itemId, purchase.warehouseId);
    }
    const journalLines: JournalLine[] = [];
    const party = { partyType: 'supplier' as const, partyId: purchase.supplierId };
    if (payableDebit) journalLines.push({ accountKey: 'accounts_payable', debitMinor: payableDebit, creditMinor: 0, ...party });
    if (totalMinor > payableDebit) journalLines.push({ accountKey: 'supplier_advances', debitMinor: totalMinor - payableDebit, creditMinor: 0, ...party });
    if (costMinor) journalLines.push({ accountKey: 'inventory', debitMinor: 0, creditMinor: costMinor });
    if (costMinor > totalMinor) journalLines.push({ accountKey: 'inventory_losses', debitMinor: costMinor - totalMinor, creditMinor: 0 });
    if (totalMinor > costMinor) journalLines.push({ accountKey: 'other_income', debitMinor: 0, creditMinor: totalMinor - costMinor });
    const journal = await postJournal(tx, { ...input, description: `Supplier credit ${number}`, sourceType: 'purchase_return', sourceId: id, lines: journalLines, now });
    const result = { id, number, totalMinor, costMinor, journalId: journal.id };
    await finishPosting(tx, input, 'purchase_return.posted', 'purchase_return', result, now);
    return result;
  });
}
