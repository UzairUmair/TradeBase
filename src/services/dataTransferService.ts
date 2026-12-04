import { inReadTransaction, inWriteTransaction, type DatabaseTransaction } from '@/database/client';
import { insertCatalogItem, insertParty, type CatalogInput, type PartyInput } from '@/repositories/masterDataRepository';
import { parseMinorUnits } from '@/domain/money';
import { parseCsv, writeCsv } from '@/utils/csv';
import type { Dataset } from '@/types';
import { finishPosting, startPosting, type PostingContext } from './postingSupport';

export type ImportKind = 'customers' | 'suppliers' | 'products' | 'services';
export type ExportKind = ImportKind | 'invoices' | 'purchases' | 'payments' | 'expenses';
const HEADERS: Record<ImportKind, string[]> = {
  customers: ['name', 'phone', 'email', 'address', 'city', 'contact_person', 'credit_limit', 'credit_days', 'notes'],
  suppliers: ['name', 'phone', 'email', 'address', 'city', 'contact_person', 'payment_terms_days', 'notes'],
  products: ['name', 'sku', 'unit', 'purchase_price', 'retail_price', 'tax_percent', 'low_stock', 'tracks_inventory'],
  services: ['name', 'sku', 'unit', 'retail_price', 'tax_percent'],
};
export interface ImportPreview { count: number; names: string[]; errors: string[] }
function records(kind: ImportKind, text: string): Record<string, string>[] {
  if (!HEADERS[kind]) throw new Error('Choose a supported master-record import.');
  const [headers, ...rows] = parseCsv(text);
  if (!headers || !headers.includes('name') || new Set(headers).size !== headers.length || headers.some(h => !HEADERS[kind].includes(h))) throw new Error(`Use these CSV headers: ${HEADERS[kind].join(',')}`);
  if (!rows.length) throw new Error('CSV has no records.');
  return rows.map((row, index) => {
    if (row.length !== headers.length) throw new Error(`Row ${index + 2}: column count does not match headers.`);
    return Object.fromEntries(headers.map((header, i) => [header, row[i]!.trim()]));
  });
}
function days(value: string | undefined): number {
  if (!/^\d+$/.test(value || '0') || !Number.isSafeInteger(Number(value || 0))) throw new Error('Terms must be non-negative whole days.');
  return Number(value || 0);
}
function nonnegative(value: string | undefined, digits = 2): number {
  const parsed = parseMinorUnits(value || '0', digits);
  if (parsed < 0) throw new Error('Amounts and quantities must not be negative.');
  return parsed;
}
async function validate(tx: DatabaseTransaction, businessId: string, kind: ImportKind, rows: Record<string, string>[]) {
  if (!await tx.getFirstAsync('SELECT id FROM businesses WHERE id=? AND archived_at IS NULL', businessId)) throw new Error('Business is unavailable.');
  const units = await tx.getAllAsync<{ id: string; short: string }>('SELECT id,short_name AS short FROM units WHERE business_id=?', businessId);
  const party = kind === 'customers' || kind === 'suppliers';
  const existing = await tx.getAllAsync<{ name: string; sku: string }>(party ? `SELECT name,'' AS sku FROM ${kind} WHERE business_id=? AND archived_at IS NULL` : 'SELECT name,sku FROM catalog_items WHERE business_id=? AND archived_at IS NULL', businessId);
  const names = new Set(existing.map(row => row.name.toLowerCase())); const skus = new Set(existing.filter(row => row.sku).map(row => row.sku.toLowerCase()));
  const errors: string[] = []; const normalized: (PartyInput | CatalogInput)[] = [];
  for (const [index, row] of rows.entries()) {
    try {
      if (!row.name) throw new Error('Name is required.');
      if (names.has(row.name.toLowerCase())) throw new Error('Name already exists in this business or CSV.');
      names.add(row.name.toLowerCase());
      if (party) {
        if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) throw new Error('Email is invalid.');
        normalized.push({ name: row.name, phone: row.phone, email: row.email, address: row.address, city: row.city, contactPerson: row.contact_person, notes: row.notes, creditLimitMinor: nonnegative(row.credit_limit), creditDays: days(row.credit_days), paymentTermsDays: days(row.payment_terms_days) });
      } else {
        if (row.sku && skus.has(row.sku.toLowerCase())) throw new Error('SKU already exists in this business or CSV.');
        if (row.sku) skus.add(row.sku.toLowerCase());
        const unit = row.unit ? units.find(unit => unit.short.toLowerCase() === row.unit!.toLowerCase()) : units[0];
        if (!unit) throw new Error('Unit short name does not exist in this business.');
        const taxRateBps = nonnegative(row.tax_percent);
        if (taxRateBps > 10000) throw new Error('Tax percentage exceeds 100.');
        if (row.tracks_inventory && !['true', 'false'].includes(row.tracks_inventory)) throw new Error('tracks_inventory must be true or false.');
        normalized.push({ itemType: kind === 'products' ? 'product' : 'service', name: row.name, sku: row.sku, unitId: unit.id, purchasePriceMinor: nonnegative(row.purchase_price), retailPriceMinor: nonnegative(row.retail_price), taxRateBps, lowStockMilli: nonnegative(row.low_stock, 3), tracksInventory: kind === 'products' && row.tracks_inventory !== 'false' });
      }
    } catch (cause) { errors.push(`Row ${index + 2}: ${cause instanceof Error ? cause.message : 'Invalid record.'}`); }
  }
  return { normalized, errors };
}

export async function previewImport(businessId: string, kind: ImportKind, text: string): Promise<ImportPreview> {
  const rows = records(kind, text);
  return inReadTransaction(async tx => ({ count: rows.length, names: rows.slice(0, 10).map(r => r.name ?? ''), errors: (await validate(tx, businessId, kind, rows)).errors }));
}
export async function commitImport(input: PostingContext & { kind: ImportKind; text: string }): Promise<{ id: string; number: string; totalMinor: number; count: number }> {
  return inWriteTransaction(async tx => {
    const now = new Date().toISOString();
    const started = await startPosting<{ id: string; number: string; totalMinor: number; count: number }>(tx, input, `import.${input.kind}`, now);
    if (started.saved) return started.saved;
    const checked = await validate(tx, input.businessId, input.kind, records(input.kind, input.text));
    if (checked.errors.length) throw new Error(checked.errors.slice(0, 10).join('\n'));
    for (const row of checked.normalized) {
      if (input.kind === 'customers' || input.kind === 'suppliers') await insertParty(tx, input.businessId, input.kind === 'customers' ? 'customer' : 'supplier', row as PartyInput);
      else await insertCatalogItem(tx, input.businessId, row as CatalogInput);
    }
    const result = { id: input.operationId, number: `${checked.normalized.length} ${input.kind}`, totalMinor: 0, count: checked.normalized.length };
    await finishPosting(tx, input, 'import.completed', 'import', result, now); return result;
  });
}

export function importTemplate(kind: ImportKind): string { return writeCsv([HEADERS[kind]]); }
export function exportRecords(db: Dataset, kind: ExportKind): string {
  const money = (value: number) => value.toFixed(2);
  if (kind === 'customers' || kind === 'suppliers') return writeCsv([HEADERS[kind], ...db[kind].map(row => {
    const base = [row.name, row.phone, row.email, row.address, row.city, row.contactPerson];
    return kind === 'customers' && 'creditLimit' in row ? [...base, money(row.creditLimit), row.creditDays, row.notes] : [...base, 'paymentTermsDays' in row ? row.paymentTermsDays : 0, row.notes];
  })]);
  if (kind === 'products') return writeCsv([HEADERS.products, ...db.products.map(row => [row.name, row.sku, db.units.find(unit => unit.id === row.unitId)?.short ?? '', money(row.purchasePrice), money(row.retailPrice), String(row.taxRate), String(row.lowStockThreshold), String(row.tracksInventory !== false)])]);
  if (kind === 'services') return writeCsv([HEADERS.services, ...db.services.map(row => [row.name, row.code, db.units.find(unit => unit.id === row.unitId)?.short ?? '', money(row.rate), String(row.taxRate)])]);
  if (kind === 'invoices' || kind === 'purchases') return writeCsv([['number', 'date', 'party', 'state', 'total', 'currency'], ...db[kind].map(row => [row.number, row.date, 'customerId' in row ? db.customers.find(party => party.id === row.customerId)?.name ?? 'Walk-in' : db.suppliers.find(party => party.id === row.supplierId)?.name ?? '', row.state, money((row.postedAmounts?.totalMinor ?? 0) / 100), db.business.currency])]);
  if (kind === 'payments') return writeCsv([['number', 'date', 'kind', 'direction', 'party_id', 'amount', 'currency', 'status'], ...db.payments.map(row => [row.number, row.date, row.kind ?? 'payment', row.direction, row.partyId ?? '', money(row.amount), db.business.currency, row.status])]);
  return writeCsv([['number', 'date', 'title', 'amount', 'currency'], ...db.expenses.map(row => [row.number, row.date, row.title, money(row.amount), db.business.currency])]);
}
