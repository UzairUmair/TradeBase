import type { DatabaseTransaction } from '@/database/client';
import { canonicalJson } from './canonical';
import { readDefaultPaymentMethod } from '@/services/paymentPreferences';

export type EvidenceRow = Record<string, string | number | null>;
export interface OperationEvidence {
  schemaVersion: 1;
  entityType: string;
  entityId: string;
  tables: Record<string, EvidenceRow[]>;
}

const entityTables: Record<string, string> = {
  business: 'businesses', customer: 'customers', supplier: 'suppliers',
  product: 'catalog_items', service: 'catalog_items', catalog: 'catalog_items', catalog_item: 'catalog_items', product_variant: 'catalog_items',
  category: 'categories', unit: 'units', warehouse: 'warehouses',
  account: 'financial_accounts', financial_account: 'financial_accounts', account_transfer: 'account_transfers',
  invoice: 'invoices', purchase: 'purchases',
  payment: 'payments', opening: 'opening_balances', expense: 'expenses', sales_return: 'sales_returns',
  purchase_return: 'purchase_returns', quotation: 'quotations', journal: 'journal_entries', transaction_correction: 'transaction_corrections',
};

export async function readDocumentPreferencesEvidence(tx: DatabaseTransaction, businessId: string): Promise<EvidenceRow> {
  const profile = await tx.getFirstAsync<EvidenceRow>(`
    SELECT b.id,i.prefix AS invoice_prefix,p.prefix AS purchase_prefix,b.default_tax_rate_bps
    FROM businesses b
    JOIN document_sequences i ON i.business_id=b.id AND i.document_type='invoice'
    JOIN document_sequences p ON p.business_id=b.id AND p.document_type='purchase'
    WHERE b.id=? AND b.archived_at IS NULL`, businessId);
  if (!profile) throw new Error('Document numbering is unavailable. Reload preferences.');
  return { ...profile, default_payment_method: await readDefaultPaymentMethod(tx, businessId) };
}

/** Frozen in the financial transaction, before later edits/returns can change projections. */
export async function capturePostingEvidence(tx: DatabaseTransaction, input: {
  businessId: string; operationId: string; entityType: string; entityId: string; now: string; masterBefore?: EvidenceRow;
  documentPreferencesBefore?: EvidenceRow;
}): Promise<void> {
  const tables: OperationEvidence['tables'] = {};
  if (input.masterBefore) tables.master_before = [input.masterBefore];
  if (input.documentPreferencesBefore) {
    tables.document_preferences_before = [input.documentPreferencesBefore];
    tables.document_preferences_after = [await readDocumentPreferencesEvidence(tx, input.businessId)];
    const sources = await tx.getFirstAsync<EvidenceRow>(`
      SELECT
        (SELECT p.operation_id FROM sync_outbox p
          WHERE p.business_id=o.business_id AND p.local_sequence<o.local_sequence
            AND p.command_type IN ('business.create','business.update','business_preferences.update')
          ORDER BY p.local_sequence DESC LIMIT 1) AS profile_op,
        (SELECT p.operation_id FROM sync_outbox p
          WHERE p.business_id=o.business_id AND p.local_sequence<o.local_sequence
            AND p.command_type IN ('business.create','business_preferences.update')
          ORDER BY p.local_sequence DESC LIMIT 1) AS preferences_op
      FROM sync_outbox o WHERE o.operation_id=? AND o.business_id=?`, input.operationId, input.businessId);
    tables.document_preferences_authority = [{
      id: input.businessId,
      invoice_preferences: sources?.profile_op ?? null,
      purchase_prefix: sources?.preferences_op ?? null,
      default_tax_rate_bps: sources?.profile_op ?? null,
      default_payment_method: sources?.preferences_op ?? null,
    }];
  }
  const read = async (table: string, where: string, ...params: string[]) => {
    tables[table] = await tx.getAllAsync<EvidenceRow>(`SELECT * FROM ${table} WHERE ${where}`, ...params);
  };
  const table = entityTables[input.entityType];
  if (table) await read(table, table === 'businesses' ? 'id=?' : 'business_id=? AND id=?', ...(table === 'businesses' ? [input.entityId] : [input.businessId, input.entityId]));
  if (input.entityType === 'invoice' || input.entityType === 'purchase') {
    await read('sync_document_number_claims', 'business_id=? AND operation_id=?', input.businessId, input.operationId);
  }
  if (input.entityType === 'product_variant') await read('catalog_variant_links', 'business_id=? AND child_catalog_item_id=?', input.businessId, input.entityId);
  await read('journal_entries', 'business_id=? AND operation_id=?', input.businessId, input.operationId);
  await read('journal_lines', 'business_id=? AND journal_entry_id IN (SELECT id FROM journal_entries WHERE business_id=? AND operation_id=?)', input.businessId, input.businessId, input.operationId);
  await read('stock_movements', 'business_id=? AND operation_id=?', input.businessId, input.operationId);
  if (input.entityType === 'stock' || (input.entityType === 'opening' && tables.stock_movements!.length)) {
    await read('stock_balances', `business_id=? AND EXISTS (SELECT 1 FROM stock_movements m
      WHERE m.business_id=stock_balances.business_id AND m.catalog_item_id=stock_balances.catalog_item_id
        AND m.warehouse_id=stock_balances.warehouse_id AND m.operation_id=?)`, input.businessId, input.operationId);
  }
  // Journal reconciliation needs the posting-time ledger keys and cash links.
  // Reading today's chart could silently reinterpret a historical posting.
  await read('chart_of_accounts', 'business_id=? AND id IN (SELECT account_id FROM journal_lines WHERE business_id=? AND journal_entry_id IN (SELECT id FROM journal_entries WHERE business_id=? AND operation_id=?))', input.businessId, input.businessId, input.businessId, input.operationId);
  if (table !== 'financial_accounts') {
    await read('financial_accounts', 'business_id=? AND ledger_account_id IN (SELECT account_id FROM journal_lines WHERE business_id=? AND journal_entry_id IN (SELECT id FROM journal_entries WHERE business_id=? AND operation_id=?))', input.businessId, input.businessId, input.businessId, input.operationId);
  }
  const children: Record<string, [string, string]> = {
    invoice: ['invoice_items', 'invoice_id'], purchase: ['purchase_items', 'purchase_id'],
    payment: ['payment_allocations', 'payment_id'], sales_return: ['sales_return_items', 'return_id'],
    purchase_return: ['purchase_return_items', 'return_id'], quotation: ['quotation_items', 'quotation_id'],
  };
  if (children[input.entityType]) {
    const [childTable, foreignKey] = children[input.entityType]!;
    await read(childTable, `business_id=? AND ${foreignKey}=?`, input.businessId, input.entityId);
  }
  if (input.entityType === 'expense') await read('chart_of_accounts', 'business_id=? AND (id IN (SELECT account_id FROM journal_lines WHERE business_id=? AND journal_entry_id IN (SELECT id FROM journal_entries WHERE business_id=? AND operation_id=?)) OR id IN (SELECT expense_account_id FROM expenses WHERE business_id=? AND id=?))', input.businessId, input.businessId, input.businessId, input.operationId, input.businessId, input.entityId);
  if (input.entityType === 'sales_return') {
    await read('invoices', 'business_id=? AND id IN (SELECT invoice_id FROM sales_returns WHERE business_id=? AND id=?)', input.businessId, input.businessId, input.entityId);
    await read('invoice_items', 'business_id=? AND id IN (SELECT invoice_item_id FROM sales_return_items WHERE business_id=? AND return_id=?)', input.businessId, input.businessId, input.entityId);
  }
  if (input.entityType === 'purchase_return') {
    await read('purchases', 'business_id=? AND id IN (SELECT purchase_id FROM purchase_returns WHERE business_id=? AND id=?)', input.businessId, input.businessId, input.entityId);
    await read('purchase_items', 'business_id=? AND id IN (SELECT purchase_item_id FROM purchase_return_items WHERE business_id=? AND return_id=?)', input.businessId, input.businessId, input.entityId);
  }
  if (input.entityType === 'business') {
    const operation = await tx.getFirstAsync<{ type: string }>('SELECT operation_type AS type FROM operations WHERE id=?', input.operationId);
    if (operation?.type === 'business.create') {
      for (const seedTable of ['chart_of_accounts', 'financial_accounts', 'warehouses', 'categories', 'units', 'document_sequences', 'business_settings']) await read(seedTable, 'business_id=?', input.businessId);
    }
  }
  const evidence: OperationEvidence = { schemaVersion: 1, entityType: input.entityType, entityId: input.entityId, tables };
  await tx.runAsync('INSERT INTO sync_operation_evidence(operation_id,business_id,schema_version,evidence_json,created_at) VALUES (?,?,1,?,?)', input.operationId, input.businessId, canonicalJson(evidence), input.now);
}
