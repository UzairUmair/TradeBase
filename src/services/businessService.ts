import { newUuid } from '@/database/ids';
import { inReadTransaction, inWriteTransaction } from '@/database/client';
import { DomainError } from '@/domain/errors';
import { appendAudit, assertBusinessWritable, beginOperation, completeOperation } from '@/repositories/operationRepository';
import type { EvidenceRow } from '@/sync/evidence';
import { writeBusinessLogo } from './businessLogo';
import { BUSINESS_LOGO_SETTING } from './businessLogoPolicy';

export interface CreateBusinessInput {
  /** Internal canonical initialization: use only for an explicitly created, confirmed business. */
  id?: string;
  operationId?: string;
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
  fiscalYearStart?: string;
  invoiceNotes?: string;
  terms?: string;
  logoUri?: string | null;
  logoBytes?: Uint8Array;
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
  fiscalYearStart: string;
  invoiceNotes: string;
  terms: string;
  logoUri: string | null;
  logoAttachmentId?: string | null;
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

  if ((input.id === undefined) !== (input.operationId === undefined)) throw new Error('Canonical initialization requires both the business and operation IDs.');
  if (input.id !== undefined && (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.id) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.operationId!))) throw new Error('Canonical initialization requires valid UUIDs.');
  const id = input.id ?? newUuid();
  const now = new Date().toISOString();
  const ownerName = input.ownerName?.trim() ?? '';
  const stored: StoredBusiness = {
    id, name, ownerName, phone: input.phone?.trim() ?? '', email: input.email?.trim() ?? '',
    address: input.address?.trim() ?? '', city: input.city?.trim() ?? '', country: input.country?.trim() || 'Pakistan',
    currencyCode, timezone: input.timezone?.trim() || 'Asia/Karachi', invoicePrefix: prefix,
    defaultTaxRateBps: taxRateBps, fiscalYearStart: input.fiscalYearStart?.trim() || '01-01',
    invoiceNotes: input.invoiceNotes?.trim() ?? '', terms: input.terms?.trim() ?? '',
    logoUri: input.logoUri ?? null, createdAt: now,
  };
  const operationId = input.operationId ?? newUuid();
  const { createdAt: _createdAt, ...payload } = stored;
  const initialization = JSON.stringify({ version: 1, operationId, payload });

  return inWriteTransaction(async (tx) => {
    if (input.id) {
      const existing = await tx.getFirstAsync<{ id: string }>('SELECT id FROM businesses WHERE id=?', id);
      if (existing) {
        const marker = await tx.getFirstAsync<{ value_json: string }>('SELECT value_json FROM business_settings WHERE business_id=? AND key=?', id, 'canonical_initialization.v1');
        const operation = await tx.getFirstAsync<{ result_json: string }>("SELECT result_json FROM operations WHERE id=? AND business_id=? AND operation_type='business.create' AND state='completed' AND entity_id=?", operationId, id, id);
        if (!marker || marker.value_json !== initialization || !operation) throw new DomainError('DUPLICATE_OPERATION', 'This business ID does not match a completed initialization with the same payload.');
        return JSON.parse(operation.result_json) as StoredBusiness;
      }
    }
    await tx.runAsync(
      `INSERT INTO businesses (id,name,owner_name,phone,email,address,city,country,currency_code,timezone,invoice_prefix,default_tax_rate_bps,fiscal_year_start,invoice_notes,terms,logo_uri,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, stored.name, stored.ownerName, stored.phone, stored.email, stored.address, stored.city, stored.country,
      stored.currencyCode, stored.timezone, stored.invoicePrefix, stored.defaultTaxRateBps, stored.fiscalYearStart,
      stored.invoiceNotes, stored.terms, stored.logoUri, now, now,
    );
    await beginOperation(tx, { businessId: id, operationId, operationType: 'business.create', now, payload });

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
    if (input.id) await tx.runAsync('INSERT INTO business_settings(business_id,key,value_json,updated_at) VALUES (?,?,?,?)', id, 'canonical_initialization.v1', initialization, now);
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
    if (input.logoBytes) return { ...stored, logoAttachmentId: await writeBusinessLogo(tx, id, input.logoBytes) };
    return stored;
  });
}

export async function listBusinesses(): Promise<StoredBusiness[]> {
  return inReadTransaction(async (db) => {
  const rows = await db.getAllAsync<StoredBusiness>(
    `SELECT id,name,owner_name AS ownerName,phone,email,address,city,country,
            currency_code AS currencyCode,timezone,invoice_prefix AS invoicePrefix,
            default_tax_rate_bps AS defaultTaxRateBps,fiscal_year_start AS fiscalYearStart,
            invoice_notes AS invoiceNotes,terms,
            CASE WHEN logo.business_id IS NULL THEN b.logo_uri END AS logoUri,
            json_extract(logo.value_json, '$') AS logoAttachmentId,created_at AS createdAt
       FROM businesses b LEFT JOIN business_settings logo ON logo.business_id=b.id AND logo.key=?
       WHERE b.archived_at IS NULL ORDER BY b.created_at ASC`, BUSINESS_LOGO_SETTING,
  );
  return rows;
  });
}

export type BusinessPatch = Partial<Pick<StoredBusiness, 'name' | 'ownerName' | 'phone' | 'email' | 'address' | 'city' | 'country' | 'timezone' | 'invoicePrefix' | 'defaultTaxRateBps' | 'fiscalYearStart' | 'invoiceNotes' | 'terms' | 'logoUri'>>;

export async function updateBusiness(businessId: string, patch: BusinessPatch, operationId = newUuid(), logo?: Uint8Array | null): Promise<void> {
  const allowed: Record<keyof BusinessPatch, string> = {
    name: 'name', ownerName: 'owner_name', phone: 'phone', email: 'email', address: 'address', city: 'city',
    country: 'country', timezone: 'timezone', invoicePrefix: 'invoice_prefix', defaultTaxRateBps: 'default_tax_rate_bps',
    fiscalYearStart: 'fiscal_year_start', invoiceNotes: 'invoice_notes', terms: 'terms', logoUri: 'logo_uri',
  };
  const entries = (Object.keys(patch) as (keyof BusinessPatch)[]).filter((key) => patch[key] !== undefined);
  if (!entries.length && logo === undefined) return;
  if (patch.name !== undefined && !patch.name.trim()) throw new DomainError('INVALID_MONEY', 'Business name is required.');
  if (patch.invoicePrefix !== undefined && !/^[A-Z0-9-]{1,12}$/i.test(patch.invoicePrefix.trim())) throw new DomainError('INVALID_MONEY', 'Invoice prefix must be 1–12 letters, numbers, or hyphens.');
  if (patch.defaultTaxRateBps !== undefined && (!Number.isSafeInteger(patch.defaultTaxRateBps) || patch.defaultTaxRateBps < 0 || patch.defaultTaxRateBps > 10_000)) throw new DomainError('INVALID_PERCENTAGE', 'Tax rate must be between 0% and 100%.');
  await inWriteTransaction(async (tx) => {
    const now = new Date().toISOString();
    const current = await tx.getFirstAsync<EvidenceRow>('SELECT * FROM businesses WHERE id=? AND archived_at IS NULL', businessId);
    if (!current) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The business is unavailable on this device.');
    if (!entries.length) {
      if (logo !== undefined) await writeBusinessLogo(tx, businessId, logo);
      return;
    }
    const saved = await beginOperation(tx, { businessId, operationId, operationType: 'business.update', now, payload: patch });
    if (saved?.state === 'completed') return;
    const normalized: BusinessPatch = { ...patch };
    if (normalized.name !== undefined) normalized.name = normalized.name.trim();
    if (normalized.ownerName !== undefined) normalized.ownerName = normalized.ownerName.trim();
    if (normalized.invoicePrefix !== undefined) normalized.invoicePrefix = normalized.invoicePrefix.trim().toUpperCase();
    if (normalized.email !== undefined && normalized.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized.email.trim())) throw new DomainError('INVALID_MONEY', 'Enter a valid email address or leave it blank.');
    const set = entries.map((key) => `${allowed[key]}=?`).join(', ');
    await tx.runAsync(`UPDATE businesses SET ${set},updated_at=?,version=version+1 WHERE id=?`, ...entries.map((key) => normalized[key] ?? null), now, businessId);
    if (normalized.invoicePrefix !== undefined) {
      const sequence = await tx.runAsync("UPDATE document_sequences SET prefix=? WHERE business_id=? AND document_type='invoice'", normalized.invoicePrefix, businessId);
      if (sequence.changes !== 1) throw new Error('Invoice numbering is unavailable. Business changes were not saved.');
    }
    if (normalized.defaultTaxRateBps !== undefined) await tx.runAsync("UPDATE business_settings SET value_json=?,updated_at=? WHERE business_id=? AND key='default_tax_rate_bps'", JSON.stringify(normalized.defaultTaxRateBps), now, businessId);
    await appendAudit(tx, { id: newUuid(), businessId, operationId, action: 'business.updated', entityType: 'business', entityId: businessId, summary: Object.fromEntries(entries.map((key) => [key, normalized[key] ?? null])), now });
    await completeOperation(tx, { businessId, operationId, entityType: 'business', entityId: businessId, result: normalized, now, masterBefore: current });
    if (logo !== undefined) await writeBusinessLogo(tx, businessId, logo);
  });
}

export async function archiveBusiness(businessId: string): Promise<void> {
  await inWriteTransaction(async (tx) => {
    await assertBusinessWritable(tx, businessId);
    const count = await tx.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM businesses b WHERE archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM sync_business_state s WHERE s.business_id=b.id)');
    if ((count?.count ?? 0) <= 1) throw new DomainError('INVALID_ALLOCATION', 'The last local business cannot be archived.');
    const now = new Date().toISOString();
    const result = await tx.runAsync('UPDATE businesses SET archived_at=?,updated_at=?,version=version+1 WHERE id=? AND archived_at IS NULL', now, now, businessId);
    if (result.changes !== 1) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The business is unavailable on this device.');
    await tx.runAsync('UPDATE local_profiles SET active_business_id=(SELECT id FROM businesses b WHERE archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM sync_business_state s WHERE s.business_id=b.id) ORDER BY created_at LIMIT 1),updated_at=?', now);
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
    const published = await tx.getFirstAsync(`SELECT 1 FROM sync_recovery_state r
      JOIN sync_business_state b USING(project_url,account_id,business_id)
      WHERE r.business_id=? AND r.state='verifying' AND b.state='gated'
        AND r.snapshot_cursor=b.download_cursor
        AND json_extract(r.manifest_json,'$.projection.status')='projected'
        AND json_extract(r.manifest_json,'$.publishedSnapshotId')=r.snapshot_id`, businessId);
    if (!published) await assertBusinessWritable(tx, businessId);
    const profile = await tx.getFirstAsync<{ id: string }>('SELECT id FROM local_profiles LIMIT 1');
    if (profile) await tx.runAsync('UPDATE local_profiles SET active_business_id=?,updated_at=? WHERE id=?', businessId, now, profile.id);
    else await tx.runAsync('INSERT INTO local_profiles (id,active_business_id,created_at,updated_at) VALUES (?,?,?,?)', newUuid(), businessId, now, now);
  });
}
