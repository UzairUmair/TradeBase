import { inWriteTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { multiplyPriceByQuantity } from '@/domain/money';
import type { JournalLine } from '@/domain/accounting/journal';
import { postJournal } from '@/repositories/journalRepository';
import { financialLedger, finishPosting, resolveWarehouse, startPosting, type PostingContext } from './postingSupport';

export interface OpeningBalanceInput extends PostingContext {
  entityType: 'customer' | 'supplier' | 'account' | 'inventory';
  entityId: string;
  /** Positive: receivable/payable/asset; negative party amounts: advances. */
  amountMinor: number;
  warehouseId?: string;
  quantityMilli?: number;
  unitCostMinor?: number;
  reason: string;
}
export interface OpeningBalanceResult { id: string; number: string; totalMinor: number; journalId: string | null }

/** A once-only setup entry, never an editable balance or a disguised sale/purchase. */
export async function postOpeningBalance(input: OpeningBalanceInput): Promise<OpeningBalanceResult> {
  if (!input.reason.trim()) throw new Error('Explain the source of the opening balance.');
  if (!Number.isSafeInteger(input.amountMinor)) throw new Error('Opening amount must be a safe integer in minor units.');
  return inWriteTransaction(async tx => {
    const now = new Date().toISOString();
    const started = await startPosting<OpeningBalanceResult>(tx, input, 'opening.post', now);
    if (started.saved) return started.saved;
    const warehouseId = input.entityType === 'inventory' ? await resolveWarehouse(tx, input.businessId, input.warehouseId) : '';
    if (await tx.getFirstAsync('SELECT id FROM opening_balances WHERE business_id=? AND entity_type=? AND entity_id=? AND warehouse_id=?', input.businessId, input.entityType, input.entityId, warehouseId)) throw new Error('This record already has an opening entry. Use a controlled correction.');
    let amount = input.amountMinor;
    let quantity = 0;
    let key: string;
    let debit = true;
    let party: Pick<JournalLine, 'partyType' | 'partyId'> = {};
    if (input.entityType === 'customer' || input.entityType === 'supplier') {
      const table = input.entityType === 'customer' ? 'customers' : 'suppliers';
      if (!await tx.getFirstAsync(`SELECT id FROM ${table} WHERE business_id=? AND id=? AND archived_at IS NULL`, input.businessId, input.entityId)) throw new Error('Party is unavailable in this business.');
      if (await tx.getFirstAsync('SELECT id FROM journal_lines WHERE business_id=? AND party_type=? AND party_id=? LIMIT 1', input.businessId, input.entityType, input.entityId)) throw new Error('This party already has accounting history. Reconcile it before adding an opening balance.');
      party = { partyType: input.entityType, partyId: input.entityId };
      key = input.entityType === 'customer' ? amount < 0 ? 'customer_advances' : 'accounts_receivable' : amount < 0 ? 'supplier_advances' : 'accounts_payable';
      debit = input.entityType === 'customer' ? amount >= 0 : amount < 0;
    } else if (input.entityType === 'account') {
      if (amount < 0) throw new Error('Negative opening cash/bank balances require a separate liability reconciliation.');
      key = await financialLedger(tx, input.businessId, input.entityId);
      if (await tx.getFirstAsync(`SELECT l.id FROM journal_lines l JOIN financial_accounts f ON f.business_id=l.business_id AND f.ledger_account_id=l.account_id WHERE f.business_id=? AND f.id=? LIMIT 1`, input.businessId, input.entityId)) throw new Error('This financial account already has accounting history.');
    } else {
      key = 'inventory';
      quantity = input.quantityMilli ?? 0;
      if (!Number.isSafeInteger(quantity) || quantity < 0 || !Number.isSafeInteger(input.unitCostMinor) || input.unitCostMinor! < 0) throw new Error('Opening stock requires a non-negative quantity and unit cost.');
      amount = multiplyPriceByQuantity(input.unitCostMinor!, quantity);
      if (amount !== input.amountMinor) throw new Error('Opening inventory value must equal quantity multiplied by unit cost.');
      if (!await tx.getFirstAsync("SELECT id FROM catalog_items WHERE business_id=? AND id=? AND item_type='product' AND tracks_inventory=1 AND archived_at IS NULL", input.businessId, input.entityId)) throw new Error('Choose an inventory product in this business.');
      if (await tx.getFirstAsync('SELECT id FROM stock_movements WHERE business_id=? AND catalog_item_id=? AND warehouse_id=? LIMIT 1', input.businessId, input.entityId, warehouseId) || await tx.getFirstAsync('SELECT catalog_item_id FROM stock_balances WHERE business_id=? AND catalog_item_id=? AND warehouse_id=? AND (quantity_milli<>0 OR inventory_value_minor<>0)', input.businessId, input.entityId, warehouseId)) throw new Error('This item and warehouse already have inventory history.');
    }
    const result: OpeningBalanceResult = { id: newUuid(), number: 'Opening balance', totalMinor: Math.abs(amount), journalId: null };
    if (amount !== 0) {
      const value = Math.abs(amount);
      const journal = await postJournal(tx, { ...input, now, sourceType: 'opening', sourceId: result.id, description: `Opening ${input.entityType}: ${input.reason.trim()}`, lines: [
        { accountKey: key, debitMinor: debit ? value : 0, creditMinor: debit ? 0 : value, ...party },
        { accountKey: 'opening_balance_equity', debitMinor: debit ? 0 : value, creditMinor: debit ? value : 0 },
      ] });
      result.journalId = journal.id; result.number = journal.entryNumber;
    }
    if (input.entityType === 'inventory' && quantity > 0) {
      await tx.runAsync('INSERT INTO stock_balances (business_id,catalog_item_id,warehouse_id,quantity_milli,inventory_value_minor,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(business_id,catalog_item_id,warehouse_id) DO UPDATE SET quantity_milli=excluded.quantity_milli,inventory_value_minor=excluded.inventory_value_minor,updated_at=excluded.updated_at', input.businessId, input.entityId, warehouseId, quantity, amount, now);
      await tx.runAsync("INSERT INTO stock_movements (id,business_id,catalog_item_id,warehouse_id,operation_id,movement_type,quantity_delta_milli,value_delta_minor,unit_cost_snapshot_minor,source_type,source_id,transaction_date,created_at,reason) VALUES (?,?,?,?,?,'opening',?,?,?,'opening',?,?,?,?)", newUuid(), input.businessId, input.entityId, warehouseId, input.operationId, quantity, amount, input.unitCostMinor!, result.id, input.transactionDate, now, input.reason.trim());
    }
    await tx.runAsync('INSERT INTO opening_balances (id,business_id,entity_type,entity_id,warehouse_id,amount_minor,quantity_milli,operation_id,journal_id,transaction_date,reason,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', result.id, input.businessId, input.entityType, input.entityId, warehouseId, amount, quantity, input.operationId, result.journalId, input.transactionDate, input.reason.trim(), now);
    await finishPosting(tx, input, 'opening.post', 'opening', result, now);
    return result;
  });
}
