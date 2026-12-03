import { newUuid } from '@/database/ids';
import { inReadTransaction, inWriteTransaction } from '@/database/client';
import { DomainError } from '@/domain/errors';
import { appendAudit, completeOperation } from '@/repositories/operationRepository';

export interface CreateBusinessInput {
  name: string;
  ownerName?: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  country?: string;
  currencyCode?: string;
  timezone?: string;
  invoicePrefix?: string;
  defaultTaxRateBps?: number;
}

export interface StoredBusiness {
  id: string;
  name: string;
  ownerName: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  country: string;
  currencyCode: string;
  timezone: string;
  invoicePrefix: string;
  defaultTaxRateBps: number;
  createdAt: string;
}

const ACCOUNT_SEEDS = [
  ['1000', 'Cash', 'asset', 'debit', 'cash'],
  ['1010', 'Bank', 'asset', 'debit', 'bank'],
  ['1020', 'Mobile wallet', 'asset', 'debit', 'wallet'],
  ['1100', 'Accounts receivable', 'asset', 'debit', 'accounts_receivable'],
  ['1200', 'Inventory', 'asset', 'debit', 'inventory'],
  ['1250', 'Supplier advances', 'asset', 'debit', 'supplier_advances'],
  ['2000', 'Accounts payable', 'liability', 'credit', 'accounts_payable'],
  ['2050', 'Customer advances', 'liability', 'credit', 'customer_advances'],
  ['2100', 'Sales tax payable', 'liability', 'credit', 'sales_tax_payable'],
  ['2200', 'Other liabilities', 'liability', 'credit', 'other_liabilities'],
  ['3000', 'Owner capital', 'equity', 'credit', 'owner_capital'],
  ['3100', 'Owner drawings', 'equity', 'debit', 'owner_drawings'],
  ['3200', 'Opening balance equity', 'equity', 'credit', 'opening_balance_equity'],
  ['3300', 'Retained earnings', 'equity', 'credit', 'retained_earnings'],
  ['4000', 'Sales revenue', 'income', 'credit', 'sales_revenue'],
  ['4100', 'Service revenue', 'income', 'credit', 'service_revenue'],
  ['4200', 'Sales returns and allowances', 'income', 'debit', 'sales_returns'],
  ['4300', 'Other income', 'income', 'credit', 'other_income'],
  ['5000', 'Cost of goods sold', 'expense', 'debit', 'cost_of_goods_sold'],
  ['6000', 'Rent', 'expense', 'debit', 'rent'],
  ['6100', 'Utilities', 'expense', 'debit', 'utilities'],
  ['6200', 'Salaries', 'expense', 'debit', 'salaries'],
  ['6300', 'Transportation', 'expense', 'debit', 'transportation'],
  ['6400', 'Marketing', 'expense', 'debit', 'marketing'],
  ['6500', 'Maintenance', 'expense', 'debit', 'maintenance'],
  ['6600', 'Inventory losses', 'expense', 'debit', 'inventory_losses'],
  ['6900', 'Other operating expense', 'expense', 'debit', 'other_expense'],
] as const;

const DEFAULT_CATEGORIES = [
  ['General products', 'product'], ['Services', 'service'], ['Rent', 'expense'],
  ['Utilities', 'expense'], ['Salaries', 'expense'], ['Transportation', 'expense'],
  ['Marketing', 'expense'], ['Maintenance', 'expense'], ['Other expenses', 'expense'],
] as const;

const UNIT_SEEDS = [['Each', 'ea'], ['Kilogram', 'kg'], ['Litre', 'L'], ['Metre', 'm'], ['Box', 'box']] as const;

export async function createBusiness(input: CreateBusinessInput): Promise<StoredBusiness> {
  const name = input.name.trim();
  const prefix = (input.invoicePrefix ?? 'INV').trim().toUpperCase();
  const currencyCode = (input.currencyCode ?? 'PKR').trim().toUpperCase();
  const taxRateBps = input.defaultTaxRateBps ?? 0;
  if (!name) throw new DomainError('INVALID_MONEY', 'Business name is required.');
  if (!/^[A-Z0-9-]{1,12}$/.test(prefix)) throw new DomainError('INVALID_MONEY', 'Invoice prefix must be 1–12 letters, numbers, or hyphens.');
  if (!/^[A-Z]{3}$/.test(currencyCode)) throw new DomainError('INVALID_MONEY', 'Currency must be an ISO three-letter code.');
  if (!Number.isSafeInteger(taxRateBps) || taxRateBps < 0 || taxRateBps > 10_000) throw new DomainError('INVALID_PERCENTAGE', 'Tax rate must be between 0% and 100%.');

  const id = newUuid();
  const now = new Date().toISOString();
  const ownerName = input.ownerName?.trim() ?? '';
  const stored: StoredBusiness = {
    id, name, ownerName, phone: input.phone?.trim() ?? '', email: input.email?.trim() ?? '',
    address: input.address?.trim() ?? '', city: input.city?.trim() ?? '', country: input.country?.trim() || 'Pakistan',
    currencyCode, timezone: input.timezone?.trim() || 'Asia/Karachi', invoicePrefix: prefix,
    defaultTaxRateBps: taxRateBps, createdAt: now,
  };
  const operationId = newUuid();

  await inWriteTransaction(async (tx) => {
    await tx.runAsync(
      `INSERT INTO businesses (id,name,owner_name,phone,email,address,city,country,currency_code,timezone,invoice_prefix,default_tax_rate_bps,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, stored.name, stored.ownerName, stored.phone, stored.email, stored.address, stored.city, stored.country,
      stored.currencyCode, stored.timezone, stored.invoicePrefix, stored.defaultTaxRateBps, now, now,
    );
    await tx.runAsync(
      `INSERT INTO operations (id,business_id,operation_type,state,created_at) VALUES (?,?,?,'started',?)`,
      operationId, id, 'business.create', now,
    );

    const accountIds = new Map<string, string>();
    for (const [code, accountName, type, normalSide, systemKey] of ACCOUNT_SEEDS) {
      const accountId = newUuid();
      accountIds.set(systemKey, accountId);
      await tx.runAsync(
        `INSERT INTO chart_of_accounts (id,business_id,code,name,account_type,normal_side,system_key) VALUES (?,?,?,?,?,?,?)`,
        accountId, id, code, accountName, type, normalSide, systemKey,
      );
    }
    const cashAccountId = newUuid();
    const cashLedgerAccountId = accountIds.get('cash');
    if (!cashLedgerAccountId) throw new Error('Default cash ledger account was not initialized.');
    await tx.runAsync(
      `INSERT INTO financial_accounts (id,business_id,name,account_type,currency_code,ledger_account_id,is_default,created_at,updated_at)
       VALUES (?,?,?,'cash',?,?,1,?,?)`,
      cashAccountId, id, 'Cash in hand', currencyCode, cashLedgerAccountId, now, now,
    );
    const warehouseId = newUuid();
    await tx.runAsync(
      `INSERT INTO warehouses (id,business_id,name,address,city,is_default,created_at) VALUES (?,?,?,?,?,1,?)`,
      warehouseId, id, 'Main warehouse', stored.address, stored.city, now,
    );
    for (const [unitName, shortName] of UNIT_SEEDS) {
      await tx.runAsync('INSERT INTO units (id,business_id,name,short_name) VALUES (?,?,?,?)', newUuid(), id, unitName, shortName);
    }
    for (const [categoryName, kind] of DEFAULT_CATEGORIES) {
      await tx.runAsync(
        'INSERT INTO categories (id,business_id,name,kind,created_at,updated_at) VALUES (?,?,?,?,?,?)',
        newUuid(), id, categoryName, kind, now, now,
      );
    }
    const sequences: readonly [string, string, number][] = [
      ['invoice', prefix, 1], ['purchase', 'PUR', 1], ['quotation', 'QUO', 1], ['payment', 'PAY', 1],
      ['expense', 'EXP', 1], ['journal', 'JE', 1], ['sales_return', 'CN', 1], ['purchase_return', 'PR', 1],
    ];
    for (const [type, documentPrefix, next] of sequences) {
      await tx.runAsync(
        'INSERT INTO document_sequences (business_id,document_type,prefix,next_number,width) VALUES (?,?,?,?,6)',
        id, type, documentPrefix, next,
      );
    }
    const settings = [
      ['default_warehouse_id', warehouseId], ['default_financial_account_id', cashAccountId],
      ['default_tax_rate_bps', taxRateBps], ['negative_stock_allowed', false],
      ['default_payment_method', 'cash'],
    ] as const;
    for (const [key, value] of settings) {
      await tx.runAsync(
        'INSERT INTO business_settings (business_id,key,value_json,updated_at) VALUES (?,?,?,?)',
        id, key, JSON.stringify(value), now,
      );
    }
    const localProfile = await tx.getFirstAsync<{ id: string }>('SELECT id FROM local_profiles LIMIT 1');
    if (localProfile) {
      await tx.runAsync('UPDATE local_profiles SET active_business_id=?,updated_at=? WHERE id=?', id, now, localProfile.id);
    } else {
      await tx.runAsync('INSERT INTO local_profiles (id,active_business_id,created_at,updated_at) VALUES (?,?,?,?)', newUuid(), id, now, now);
    }
    await appendAudit(tx, {
      id: newUuid(), businessId: id, operationId, action: 'business.created', entityType: 'business', entityId: id,
      summary: { name: stored.name, currencyCode }, now,
    });
    await completeOperation(tx, { businessId: id, operationId, entityType: 'business', entityId: id, result: stored, now });
  });
  return stored;
}

export async function listBusinesses(): Promise<StoredBusiness[]> {
  return inReadTransaction(async (db) => {
  const rows = await db.getAllAsync<StoredBusiness>(
    `SELECT id,name,owner_name AS ownerName,phone,email,address,city,country,
            currency_code AS currencyCode,timezone,invoice_prefix AS invoicePrefix,
            default_tax_rate_bps AS defaultTaxRateBps,created_at AS createdAt
       FROM businesses WHERE archived_at IS NULL ORDER BY created_at ASC`,
  );
  return rows;
  });
}

export async function getActiveBusinessId(): Promise<string | null> {
  return inReadTransaction(async (db) => {
  const row = await db.getFirstAsync<{ activeBusinessId: string | null }>(
    'SELECT active_business_id AS activeBusinessId FROM local_profiles ORDER BY created_at LIMIT 1',
  );
  return row?.activeBusinessId ?? null;
  });
}

export async function switchBusiness(businessId: string): Promise<void> {
  const now = new Date().toISOString();
  await inWriteTransaction(async (tx) => {
    const business = await tx.getFirstAsync<{ id: string }>(
      'SELECT id FROM businesses WHERE id=? AND archived_at IS NULL', businessId,
    );
    if (!business) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The selected business is not available on this device.');
    const profile = await tx.getFirstAsync<{ id: string }>('SELECT id FROM local_profiles LIMIT 1');
    if (profile) await tx.runAsync('UPDATE local_profiles SET active_business_id=?,updated_at=? WHERE id=?', businessId, now, profile.id);
    else await tx.runAsync('INSERT INTO local_profiles (id,active_business_id,created_at,updated_at) VALUES (?,?,?,?)', newUuid(), businessId, now, now);
  });
}
