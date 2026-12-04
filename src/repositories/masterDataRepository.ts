import type { DatabaseTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { DomainError } from '@/domain/errors';

export interface PartyInput {
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  contactPerson?: string;
  notes?: string;
  creditLimitMinor?: number;
  creditDays?: number;
  paymentTermsDays?: number;
}

function clean(value: string | undefined): string { return value?.trim() ?? ''; }
function validEmail(email: string): boolean { return !email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email); }

async function nextCode(tx: DatabaseTransaction, table: 'customers' | 'suppliers', businessId: string, prefix: string): Promise<string> {
  const row = await tx.getFirstAsync<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table} WHERE business_id=?`, businessId);
  return `${prefix}-${String((row?.count ?? 0) + 1).padStart(5, '0')}`;
}

export async function insertParty(tx: DatabaseTransaction, businessId: string, kind: 'customer' | 'supplier', input: PartyInput): Promise<string> {
  const name = clean(input.name);
  const email = clean(input.email);
  if (!name) throw new DomainError('INVALID_MONEY', `${kind === 'customer' ? 'Customer' : 'Supplier'} name is required.`);
  if (!validEmail(email)) throw new DomainError('INVALID_MONEY', 'Enter a valid email address or leave it blank.');
  const creditLimit = input.creditLimitMinor ?? 0;
  const days = kind === 'customer' ? input.creditDays ?? 0 : input.paymentTermsDays ?? 0;
  if (!Number.isSafeInteger(creditLimit) || creditLimit < 0 || !Number.isSafeInteger(days) || days < 0) throw new DomainError('INVALID_MONEY', 'Credit values must be non-negative safe integers.');
  const id = newUuid();
  const now = new Date().toISOString();
  const code = await nextCode(tx, kind === 'customer' ? 'customers' : 'suppliers', businessId, kind === 'customer' ? 'CUS' : 'SUP');
  if (kind === 'customer') {
    await tx.runAsync(
      `INSERT INTO customers (id,business_id,code,name,contact_person,phone,email,address,city,credit_limit_minor,credit_days,notes,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, businessId, code, name, clean(input.contactPerson), clean(input.phone), email, clean(input.address), clean(input.city), creditLimit, days, clean(input.notes), now, now,
    );
  } else {
    await tx.runAsync(
      `INSERT INTO suppliers (id,business_id,code,name,contact_person,phone,email,address,city,payment_terms_days,notes,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, businessId, code, name, clean(input.contactPerson), clean(input.phone), email, clean(input.address), clean(input.city), days, clean(input.notes), now, now,
    );
  }
  return id;
}

export async function updateParty(tx: DatabaseTransaction, businessId: string, kind: 'customer' | 'supplier', id: string, input: PartyInput): Promise<void> {
  const name = clean(input.name);
  const email = clean(input.email);
  if (!name || !validEmail(email)) throw new DomainError('INVALID_MONEY', 'Party name and email must be valid.');
  const creditLimit = input.creditLimitMinor ?? 0;
  const termsDays = kind === 'customer' ? input.creditDays ?? 0 : input.paymentTermsDays ?? 0;
  if (!Number.isSafeInteger(creditLimit) || creditLimit < 0 || !Number.isSafeInteger(termsDays) || termsDays < 0) throw new DomainError('INVALID_MONEY', 'Credit values must be non-negative safe integers.');
  const table = kind === 'customer' ? 'customers' : 'suppliers';
  const fields = kind === 'customer'
    ? ['name=?', 'contact_person=?', 'phone=?', 'email=?', 'address=?', 'city=?', 'credit_limit_minor=?', 'credit_days=?', 'notes=?']
    : ['name=?', 'contact_person=?', 'phone=?', 'email=?', 'address=?', 'city=?', 'payment_terms_days=?', 'notes=?'];
  const values = kind === 'customer'
    ? [name, clean(input.contactPerson), clean(input.phone), email, clean(input.address), clean(input.city), input.creditLimitMinor ?? 0, input.creditDays ?? 0, clean(input.notes)]
    : [name, clean(input.contactPerson), clean(input.phone), email, clean(input.address), clean(input.city), input.paymentTermsDays ?? 0, clean(input.notes)];
  const result = await tx.runAsync(`UPDATE ${table} SET ${fields.join(',')},updated_at=?,version=version+1 WHERE business_id=? AND id=? AND archived_at IS NULL`, ...values, new Date().toISOString(), businessId, id);
  if (result.changes !== 1) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The record is unavailable in this business.');
}

export async function archiveParty(tx: DatabaseTransaction, businessId: string, kind: 'customer' | 'supplier', id: string): Promise<void> {
  const table = kind === 'customer' ? 'customers' : 'suppliers';
  const result = await tx.runAsync(`UPDATE ${table} SET archived_at=?,updated_at=?,version=version+1 WHERE business_id=? AND id=? AND archived_at IS NULL`, new Date().toISOString(), new Date().toISOString(), businessId, id);
  if (result.changes !== 1) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The record is unavailable in this business.');
}

export interface CatalogInput {
  itemType: 'product' | 'service';
  name: string;
  sku?: string;
  barcode?: string;
  categoryId?: string;
  unitId: string;
  description?: string;
  purchasePriceMinor?: number;
  retailPriceMinor?: number;
  wholesalePriceMinor?: number;
  minimumPriceMinor?: number;
  taxRateBps?: number;
  tracksInventory?: boolean;
  lowStockMilli?: number;
  imageUri?: string | null;
}

export async function insertCatalogItem(tx: DatabaseTransaction, businessId: string, input: CatalogInput): Promise<string> {
  const name = clean(input.name);
  const sku = clean(input.sku);
  const barcode = clean(input.barcode);
  if (!name || !input.unitId) throw new DomainError('INVALID_MONEY', 'Item name and unit are required.');
  const values = [input.purchasePriceMinor ?? 0, input.retailPriceMinor ?? 0, input.wholesalePriceMinor ?? 0, input.minimumPriceMinor ?? 0, input.taxRateBps ?? 0];
  if (values.some((value) => !Number.isSafeInteger(value) || value < 0) || values[4]! > 10_000 || !Number.isSafeInteger(input.lowStockMilli ?? 0) || (input.lowStockMilli ?? 0) < 0) throw new DomainError('INVALID_MONEY', 'Item prices, tax and thresholds must be valid non-negative integers.');
  const unit = await tx.getFirstAsync<{ id: string }>('SELECT id FROM units WHERE business_id=? AND id=?', businessId, input.unitId);
  if (!unit) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The selected unit is unavailable in this business.');
  if (input.categoryId && !(await tx.getFirstAsync('SELECT id FROM categories WHERE business_id=? AND id=? AND archived_at IS NULL', businessId, input.categoryId))) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The selected category is unavailable in this business.');
  const id = newUuid();
  const now = new Date().toISOString();
  await tx.runAsync(
    `INSERT INTO catalog_items (id,business_id,item_type,name,sku,barcode,category_id,unit_id,description,purchase_price_minor,retail_price_minor,wholesale_price_minor,minimum_price_minor,tax_rate_bps,tracks_inventory,low_stock_milli,image_uri,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
     id, businessId, input.itemType, name, sku, barcode, input.categoryId ?? null, input.unitId, clean(input.description), ...values, input.itemType === 'product' && input.tracksInventory !== false ? 1 : 0, input.lowStockMilli ?? 0, input.imageUri ?? null, now, now,
  );
  return id;
}

export async function updateCatalogItem(tx: DatabaseTransaction, businessId: string, id: string, input: CatalogInput): Promise<void> {
  if (!clean(input.name) || !input.unitId) throw new DomainError('INVALID_MONEY', 'Item name and unit are required.');
  const moneyValues = [input.purchasePriceMinor ?? 0, input.retailPriceMinor ?? 0, input.wholesalePriceMinor ?? 0, input.minimumPriceMinor ?? 0, input.lowStockMilli ?? 0];
  if (moneyValues.some((value) => !Number.isSafeInteger(value) || value < 0) || !Number.isSafeInteger(input.taxRateBps ?? 0) || (input.taxRateBps ?? 0) < 0 || (input.taxRateBps ?? 0) > 10_000) throw new DomainError('INVALID_MONEY', 'Item prices, tax and thresholds must be valid non-negative integers.');
  if (!(await tx.getFirstAsync('SELECT id FROM units WHERE business_id=? AND id=?', businessId, input.unitId))) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The selected unit is unavailable in this business.');
  if (input.categoryId && !(await tx.getFirstAsync('SELECT id FROM categories WHERE business_id=? AND id=? AND archived_at IS NULL', businessId, input.categoryId))) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The selected category is unavailable in this business.');
  const result = await tx.runAsync(
    `UPDATE catalog_items SET name=?,sku=?,barcode=?,category_id=?,unit_id=?,description=?,purchase_price_minor=?,retail_price_minor=?,wholesale_price_minor=?,minimum_price_minor=?,tax_rate_bps=?,tracks_inventory=?,low_stock_milli=?,image_uri=?,updated_at=?,version=version+1 WHERE business_id=? AND id=? AND archived_at IS NULL`,
    clean(input.name), clean(input.sku), clean(input.barcode), input.categoryId ?? null, input.unitId, clean(input.description), input.purchasePriceMinor ?? 0, input.retailPriceMinor ?? 0, input.wholesalePriceMinor ?? 0, input.minimumPriceMinor ?? 0, input.taxRateBps ?? 0, input.itemType === 'product' && input.tracksInventory !== false ? 1 : 0, input.lowStockMilli ?? 0, input.imageUri ?? null, new Date().toISOString(), businessId, id,
  );
  if (result.changes !== 1) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The item is unavailable in this business.');
}
