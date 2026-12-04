import type { DatabaseTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { DomainError } from '@/domain/errors';

export interface PartyInput {
  name: string;
  categoryId?: string | null;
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

async function validatePartyCategory(tx: DatabaseTransaction, businessId: string, kind: 'customer' | 'supplier', categoryId?: string | null): Promise<void> {
  if (categoryId && !await tx.getFirstAsync('SELECT id FROM categories WHERE business_id=? AND id=? AND kind=? AND archived_at IS NULL', businessId, categoryId, kind)) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The selected category is unavailable for this contact type in this business.');
}

async function nextCode(tx: DatabaseTransaction, table: 'customers' | 'suppliers', businessId: string, prefix: string): Promise<string> {
  const row = await tx.getFirstAsync<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table} WHERE business_id=?`, businessId);
  return `${prefix}-${String((row?.count ?? 0) + 1).padStart(5, '0')}`;
}

export async function insertParty(tx: DatabaseTransaction, businessId: string, kind: 'customer' | 'supplier', input: PartyInput): Promise<string> {
  const name = clean(input.name);
  const email = clean(input.email);
  await validatePartyCategory(tx, businessId, kind, input.categoryId);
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
  if (input.categoryId) await tx.runAsync(`UPDATE ${kind === 'customer' ? 'customers' : 'suppliers'} SET category_id=? WHERE business_id=? AND id=?`, input.categoryId, businessId, id);
  return id;
}

export async function updateParty(tx: DatabaseTransaction, businessId: string, kind: 'customer' | 'supplier', id: string, input: PartyInput): Promise<void> {
  await validatePartyCategory(tx, businessId, kind, input.categoryId);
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
  if (input.categoryId !== undefined) await tx.runAsync(`UPDATE ${table} SET category_id=? WHERE business_id=? AND id=?`, input.categoryId || null, businessId, id);
}

export async function archiveParty(tx: DatabaseTransaction, businessId: string, kind: 'customer' | 'supplier', id: string): Promise<void> {
  const table = kind === 'customer' ? 'customers' : 'suppliers';
  // Check each ledger account independently: a receivable and an advance must
  // not cancel one another and hide unsettled money from active-party views.
  const balance = await tx.getFirstAsync(`
    SELECT l.account_id FROM journal_lines l
    JOIN journal_entries j ON j.business_id=l.business_id AND j.id=l.journal_entry_id
    WHERE l.business_id=? AND l.party_type=? AND l.party_id=? AND j.state='posted'
    GROUP BY l.account_id HAVING SUM(l.debit_minor-l.credit_minor)<>0 LIMIT 1`, businessId, kind, id);
  if (balance) throw new DomainError('INVALID_ALLOCATION', 'Settle all balances and advances before archiving this record.');
  const documents = kind === 'customer' ? 'invoices' : 'purchases';
  const partyColumn = kind === 'customer' ? 'customer_id' : 'supplier_id';
  const allocationColumn = kind === 'customer' ? 'invoice_id' : 'purchase_id';
  const returns = kind === 'customer' ? 'sales_returns' : 'purchase_returns';
  const open = await tx.getFirstAsync(`
    SELECT d.id FROM ${documents} d WHERE d.business_id=? AND d.${partyColumn}=?
    AND (d.state='draft' OR (d.state='finalized' AND d.total_minor >
      COALESCE((SELECT SUM(a.amount_minor) FROM payment_allocations a
        JOIN payments p ON p.business_id=a.business_id AND p.id=a.payment_id
        WHERE a.business_id=d.business_id AND a.${allocationColumn}=d.id AND p.state='posted'),0)
      + COALESCE((SELECT SUM(r.total_minor-r.refund_minor) FROM ${returns} r
        WHERE r.business_id=d.business_id AND r.${allocationColumn}=d.id),0)))
    LIMIT 1`, businessId, id);
  if (open) throw new DomainError('INVALID_ALLOCATION', 'Settle open documents and resolve drafts before archiving this record.');
  if (kind === 'customer' && await tx.getFirstAsync("SELECT id FROM quotations WHERE business_id=? AND customer_id=? AND status IN ('draft','sent','accepted') LIMIT 1", businessId, id)) throw new DomainError('INVALID_ALLOCATION', 'Resolve active quotations before archiving this customer.');
  const result = await tx.runAsync(`UPDATE ${table} SET archived_at=?,updated_at=?,version=version+1 WHERE business_id=? AND id=? AND archived_at IS NULL`, new Date().toISOString(), new Date().toISOString(), businessId, id);
  if (result.changes !== 1) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The record is unavailable in this business.');
}

export async function restoreParty(tx: DatabaseTransaction, businessId: string, kind: 'customer' | 'supplier', id: string): Promise<void> {
  const table = kind === 'customer' ? 'customers' : 'suppliers';
  const result = await tx.runAsync(`UPDATE ${table} SET archived_at=NULL,updated_at=?,version=version+1 WHERE business_id=? AND id=? AND archived_at IS NOT NULL`, new Date().toISOString(), businessId, id);
  if (result.changes !== 1) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The archived record is unavailable in this business.');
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
  if (input.categoryId && !(await tx.getFirstAsync('SELECT id FROM categories WHERE business_id=? AND id=? AND kind=? AND archived_at IS NULL', businessId, input.categoryId, input.itemType))) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The selected category is unavailable for this item type in this business.');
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
  const current = await tx.getFirstAsync<{ itemType: string; unitId: string; tracksInventory: number; imageUri: string | null }>('SELECT item_type AS itemType,unit_id AS unitId,tracks_inventory AS tracksInventory,image_uri AS imageUri FROM catalog_items WHERE business_id=? AND id=? AND archived_at IS NULL', businessId, id);
  if (!current) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The item is unavailable in this business.');
  if (current.itemType !== input.itemType) throw new DomainError('INVALID_QUANTITY', 'An existing item cannot change between product and service.');
  const tracksInventory = input.itemType === 'product' && (input.tracksInventory === undefined ? current.tracksInventory === 1 : input.tracksInventory);
  if (current.unitId !== input.unitId || current.tracksInventory !== Number(tracksInventory)) {
    if (await tx.getFirstAsync("SELECT name FROM sqlite_master WHERE type='table' AND name='catalog_variant_links'")) {
      if (await tx.getFirstAsync('SELECT child_catalog_item_id FROM catalog_variant_links WHERE business_id=? AND (parent_catalog_item_id=? OR child_catalog_item_id=?) LIMIT 1', businessId, id, id)) throw new DomainError('INVALID_QUANTITY', 'Unit and inventory tracking cannot change for a product with variant links.');
    }
    const history = await tx.getFirstAsync(`SELECT id FROM stock_movements WHERE business_id=? AND catalog_item_id=? UNION ALL SELECT id FROM invoice_items WHERE business_id=? AND catalog_item_id=? UNION ALL SELECT id FROM purchase_items WHERE business_id=? AND catalog_item_id=? UNION ALL SELECT id FROM quotation_items WHERE business_id=? AND catalog_item_id=? LIMIT 1`, businessId, id, businessId, id, businessId, id, businessId, id);
    if (history) throw new DomainError('INVALID_QUANTITY', 'Unit and inventory tracking cannot change after this item has document or stock history. Create a new item instead.');
  }
  if (!clean(input.name) || !input.unitId) throw new DomainError('INVALID_MONEY', 'Item name and unit are required.');
  const moneyValues = [input.purchasePriceMinor ?? 0, input.retailPriceMinor ?? 0, input.wholesalePriceMinor ?? 0, input.minimumPriceMinor ?? 0, input.lowStockMilli ?? 0];
  if (moneyValues.some((value) => !Number.isSafeInteger(value) || value < 0) || !Number.isSafeInteger(input.taxRateBps ?? 0) || (input.taxRateBps ?? 0) < 0 || (input.taxRateBps ?? 0) > 10_000) throw new DomainError('INVALID_MONEY', 'Item prices, tax and thresholds must be valid non-negative integers.');
  if (!(await tx.getFirstAsync('SELECT id FROM units WHERE business_id=? AND id=?', businessId, input.unitId))) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The selected unit is unavailable in this business.');
  if (input.categoryId && !(await tx.getFirstAsync('SELECT id FROM categories WHERE business_id=? AND id=? AND kind=? AND archived_at IS NULL', businessId, input.categoryId, input.itemType))) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The selected category is unavailable for this item type in this business.');
  const result = await tx.runAsync(
    `UPDATE catalog_items SET name=?,sku=?,barcode=?,category_id=?,unit_id=?,description=?,purchase_price_minor=?,retail_price_minor=?,wholesale_price_minor=?,minimum_price_minor=?,tax_rate_bps=?,tracks_inventory=?,low_stock_milli=?,image_uri=?,updated_at=?,version=version+1 WHERE business_id=? AND id=? AND archived_at IS NULL`,
    clean(input.name), clean(input.sku), clean(input.barcode), input.categoryId ?? null, input.unitId, clean(input.description), input.purchasePriceMinor ?? 0, input.retailPriceMinor ?? 0, input.wholesalePriceMinor ?? 0, input.minimumPriceMinor ?? 0, input.taxRateBps ?? 0, Number(tracksInventory), input.lowStockMilli ?? 0, input.imageUri === undefined ? current.imageUri : input.imageUri, new Date().toISOString(), businessId, id,
  );
  if (result.changes !== 1) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The item is unavailable in this business.');
}

export async function setCatalogArchived(tx: DatabaseTransaction, businessId: string, id: string, archived: boolean): Promise<void> {
  const row = await tx.getFirstAsync<{ sku: string; barcode: string; categoryId: string | null; itemType: string; archivedAt: string | null }>(
    'SELECT sku,barcode,category_id AS categoryId,item_type AS itemType,archived_at AS archivedAt FROM catalog_items WHERE business_id=? AND id=?', businessId, id);
  if (!row || Boolean(row.archivedAt) === archived) throw new Error('The item is unavailable for this action in this business.');
  if (archived) {
    const stock = await tx.getFirstAsync(`SELECT warehouse_id FROM stock_balances WHERE business_id=? AND catalog_item_id=? AND (quantity_milli<>0 OR inventory_value_minor<>0)
      UNION ALL SELECT warehouse_id FROM stock_movements WHERE business_id=? AND catalog_item_id=? GROUP BY warehouse_id HAVING SUM(quantity_delta_milli)<>0 OR SUM(value_delta_minor)<>0 LIMIT 1`, businessId, id, businessId, id);
    if (stock) throw new Error('Move or reconcile all stock and inventory value before archiving this item.');
    const open = await tx.getFirstAsync(`SELECT i.id FROM invoice_items i JOIN invoices d ON d.business_id=i.business_id AND d.id=i.invoice_id WHERE i.business_id=? AND i.catalog_item_id=? AND d.state='draft'
      UNION ALL SELECT i.id FROM purchase_items i JOIN purchases d ON d.business_id=i.business_id AND d.id=i.purchase_id WHERE i.business_id=? AND i.catalog_item_id=? AND d.state='draft'
      UNION ALL SELECT i.id FROM quotation_items i JOIN quotations d ON d.business_id=i.business_id AND d.id=i.quotation_id WHERE i.business_id=? AND i.catalog_item_id=? AND d.status IN ('draft','sent','accepted') LIMIT 1`, businessId, id, businessId, id, businessId, id);
    if (open) throw new Error('Resolve draft documents and active quotations before archiving this item.');
  } else {
    if (row.categoryId && !await tx.getFirstAsync('SELECT id FROM categories WHERE business_id=? AND id=? AND kind=? AND archived_at IS NULL', businessId, row.categoryId, row.itemType)) throw new Error('Restore the matching category before restoring this item.');
    if (await tx.getFirstAsync("SELECT id FROM catalog_items WHERE business_id=? AND id<>? AND archived_at IS NULL AND ((?<>'' AND sku=? COLLATE NOCASE) OR (?<>'' AND barcode=?)) LIMIT 1", businessId, id, row.sku, row.sku, row.barcode, row.barcode)) throw new Error('An active item uses this SKU or barcode. Change that item before restoring this record.');
  }
  const now = new Date().toISOString();
  await tx.runAsync('UPDATE catalog_items SET archived_at=?,updated_at=?,version=version+1 WHERE business_id=? AND id=?', archived ? now : null, now, businessId, id);
}

export type CategoryKind = 'product' | 'service' | 'expense' | 'customer' | 'supplier';

async function categoryReferences(tx: DatabaseTransaction, businessId: string, id: string, activeOnly: boolean): Promise<boolean> {
  const active = activeOnly ? ' AND archived_at IS NULL' : '';
  return Boolean(await tx.getFirstAsync(`SELECT id FROM catalog_items WHERE business_id=? AND category_id=?${active}
    UNION ALL SELECT id FROM customers WHERE business_id=? AND category_id=?${active}
    UNION ALL SELECT id FROM suppliers WHERE business_id=? AND category_id=?${active}
    UNION ALL SELECT id FROM expenses WHERE business_id=? AND category_id=?${activeOnly ? " AND state='posted'" : ''} LIMIT 1`, businessId, id, businessId, id, businessId, id, businessId, id));
}

export async function saveCategory(tx: DatabaseTransaction, businessId: string, input: { name: string; kind: CategoryKind }, id?: string): Promise<string> {
  const name = input.name.trim();
  if (!name || !['product','service','expense','customer','supplier'].includes(input.kind)) throw new Error('Enter a category name and supported kind.');
  if (id) {
    const row = await tx.getFirstAsync<{ kind: CategoryKind }>('SELECT kind FROM categories WHERE business_id=? AND id=? AND archived_at IS NULL', businessId, id);
    if (!row) throw new Error('The category is unavailable in this business.');
    if (row.kind !== input.kind && await categoryReferences(tx, businessId, id, false)) throw new Error('A used category cannot change kind. Create a new category instead.');
  }
  if (await tx.getFirstAsync('SELECT id FROM categories WHERE business_id=? AND kind=? AND name=? COLLATE NOCASE AND id<>?', businessId, input.kind, name, id ?? '')) throw new Error('A category with this name and kind already exists, possibly archived. Restore it or use another name.');
  const now = new Date().toISOString();
  if (id) await tx.runAsync('UPDATE categories SET name=?,kind=?,updated_at=? WHERE business_id=? AND id=?', name, input.kind, now, businessId, id);
  else {
    id = newUuid();
    await tx.runAsync('INSERT INTO categories (id,business_id,name,kind,created_at,updated_at) VALUES (?,?,?,?,?,?)', id, businessId, name, input.kind, now, now);
  }
  return id;
}

export async function setCategoryArchived(tx: DatabaseTransaction, businessId: string, id: string, archived: boolean): Promise<void> {
  const row = await tx.getFirstAsync<{ archivedAt: string | null }>('SELECT archived_at AS archivedAt FROM categories WHERE business_id=? AND id=?', businessId, id);
  if (!row || Boolean(row.archivedAt) === archived) throw new Error('The category is unavailable for this action in this business.');
  if (archived && await categoryReferences(tx, businessId, id, true)) throw new Error('Reassign active records before archiving this category.');
  const now = new Date().toISOString();
  await tx.runAsync('UPDATE categories SET archived_at=?,updated_at=? WHERE business_id=? AND id=?', archived ? now : null, now, businessId, id);
}

export async function saveUnit(tx: DatabaseTransaction, businessId: string, input: { name: string; shortName: string }, id?: string): Promise<string> {
  const name = input.name.trim(); const short = input.shortName.trim();
  if (!name || !short) throw new Error('Unit name and abbreviation are required.');
  if (id) {
    const row = await tx.getFirstAsync<{ shortName: string }>('SELECT short_name AS shortName FROM units WHERE business_id=? AND id=?', businessId, id);
    if (!row) throw new Error('The unit is unavailable in this business.');
    if (row.shortName !== short && await tx.getFirstAsync('SELECT id FROM catalog_items WHERE business_id=? AND unit_id=? LIMIT 1', businessId, id)) throw new Error('A used unit cannot change abbreviation. Create a new unit instead.');
  }
  if (await tx.getFirstAsync('SELECT id FROM units WHERE business_id=? AND id<>? AND (short_name=? COLLATE NOCASE OR name=? COLLATE NOCASE)', businessId, id ?? '', short, name)) throw new Error('A unit with this name or abbreviation already exists.');
  if (id) await tx.runAsync('UPDATE units SET name=?,short_name=? WHERE business_id=? AND id=?', name, short, businessId, id);
  else {
    id = newUuid();
    await tx.runAsync('INSERT INTO units (id,business_id,name,short_name) VALUES (?,?,?,?)', id, businessId, name, short);
  }
  return id;
}

export interface ProductVariantInput {
  label: string;
  sku: string;
  barcode?: string;
  purchasePriceMinor: number;
  retailPriceMinor: number;
  wholesalePriceMinor?: number;
  lowStockMilli?: number;
}

export async function insertProductVariant(tx: DatabaseTransaction, businessId: string, parentId: string, input: ProductVariantInput): Promise<string> {
  if (!await tx.getFirstAsync("SELECT name FROM sqlite_master WHERE type='table' AND name='catalog_variant_links'")) throw new Error('Product variants require the catalog variant database update.');
  const label = input.label.trim();
  if (!label || !input.sku.trim()) throw new Error('A variant label and separate SKU are required.');
  const parent = await tx.getFirstAsync<{ name: string; unitId: string; categoryId: string | null; tracksInventory: number; taxRateBps: number; description: string; minimumPriceMinor: number }>(`SELECT name,unit_id AS unitId,category_id AS categoryId,tracks_inventory AS tracksInventory,tax_rate_bps AS taxRateBps,description,minimum_price_minor AS minimumPriceMinor FROM catalog_items WHERE business_id=? AND id=? AND item_type='product' AND archived_at IS NULL`, businessId, parentId);
  if (!parent) throw new Error('The parent product is unavailable in this business.');
  if (await tx.getFirstAsync('SELECT child_catalog_item_id FROM catalog_variant_links WHERE business_id=? AND child_catalog_item_id=?', businessId, parentId)) throw new Error('A variant cannot have its own child variants.');
  if (await tx.getFirstAsync('SELECT child_catalog_item_id FROM catalog_variant_links WHERE business_id=? AND parent_catalog_item_id=? AND label=? COLLATE NOCASE', businessId, parentId, label)) throw new Error('This product already has a variant with that label, possibly archived.');
  const id = await insertCatalogItem(tx, businessId, {
    itemType: 'product', name: `${parent.name} · ${label}`, sku: input.sku, barcode: input.barcode,
    categoryId: parent.categoryId ?? undefined, unitId: parent.unitId, tracksInventory: Boolean(parent.tracksInventory),
    taxRateBps: parent.taxRateBps, description: parent.description, minimumPriceMinor: parent.minimumPriceMinor,
    purchasePriceMinor: input.purchasePriceMinor, retailPriceMinor: input.retailPriceMinor,
    wholesalePriceMinor: input.wholesalePriceMinor, lowStockMilli: input.lowStockMilli,
  });
  await tx.runAsync('INSERT INTO catalog_variant_links (business_id,parent_catalog_item_id,child_catalog_item_id,label,created_at) VALUES (?,?,?,?,?)', businessId, parentId, id, label, new Date().toISOString());
  return id;
}
