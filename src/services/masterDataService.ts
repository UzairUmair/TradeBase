import { newUuid } from '@/database/ids';
import { inReadTransaction, inWriteTransaction, type DatabaseTransaction } from '@/database/client';
import { DomainError } from '@/domain/errors';
import { insertCatalogItem, insertParty, updateCatalogItem, updateParty, archiveParty, restoreParty, saveCategory, saveUnit, setCatalogArchived, setCategoryArchived, insertProductVariant, type ProductVariantInput, type CatalogInput, type PartyInput, type CategoryKind } from '@/repositories/masterDataRepository';
import { appendAudit, beginOperation, completeOperation } from '@/repositories/operationRepository';
import { readDocumentPreferencesEvidence, type EvidenceRow } from '@/sync/evidence';
import { readDefaultPaymentMethod, storedPaymentMethods, type StoredPaymentMethod } from './paymentPreferences';

function normalizedParty(input: PartyInput): PartyInput {
  if (input.creditLimitMinor !== undefined && (!Number.isSafeInteger(input.creditLimitMinor) || input.creditLimitMinor < 0)) throw new DomainError('INVALID_MONEY', 'Credit limit must be a non-negative amount in minor units.');
  return {
    ...input,
  };
}

function normalizedCatalog(input: CatalogInput): CatalogInput {
  const money = [input.purchasePriceMinor ?? 0, input.retailPriceMinor ?? 0, input.wholesalePriceMinor ?? 0, input.minimumPriceMinor ?? 0];
  if (money.some((value) => !Number.isSafeInteger(value) || value < 0)) throw new DomainError('INVALID_MONEY', 'Prices must be non-negative integer minor-unit values.');
  if (!Number.isSafeInteger(input.lowStockMilli ?? 0) || (input.lowStockMilli ?? 0) < 0) throw new DomainError('INVALID_QUANTITY', 'Low-stock threshold must be a non-negative integer milli-unit value.');
  return input;
}

export async function createOrUpdateParty(businessId: string, kind: 'customer' | 'supplier', input: PartyInput, id?: string, operationId = newUuid()): Promise<string> {
  const value = normalizedParty(input);
  return inWriteTransaction(async (tx) => {
    const now = new Date().toISOString();
    const saved = await beginOperation(tx, { businessId, operationId, operationType: `${kind}.${id ? 'update' : 'create'}`, now, payload: { kind, id, input: value } });
    if (saved?.entityId) return saved.entityId;
    const table = kind === 'customer' ? 'customers' : 'suppliers';
    const masterBefore = id ? await tx.getFirstAsync<EvidenceRow>(
      `SELECT * FROM ${table} WHERE business_id=? AND id=? AND archived_at IS NULL`, businessId, id,
    ) : null;
    const entityId = id ? (await updateParty(tx, businessId, kind, id, value), id) : await insertParty(tx, businessId, kind, value);
    await appendAudit(tx, { id: newUuid(), businessId, operationId, action: `${kind}.${id ? 'updated' : 'created'}`, entityType: kind, entityId, summary: { name: value.name.trim() }, now });
    await completeOperation(tx, { businessId, operationId, entityType: kind, entityId, result: { id: entityId }, now, masterBefore: masterBefore ?? undefined });
    return entityId;
  });
}

export async function removeParty(businessId: string, kind: 'customer' | 'supplier', id: string, operationId = newUuid()): Promise<void> {
  await inWriteTransaction(async (tx) => {
    const now = new Date().toISOString();
    const saved = await beginOperation(tx, { businessId, operationId, operationType: `${kind}.archive`, now, payload: { kind, id } });
    if (saved?.state === 'completed') return;
    const table = kind === 'customer' ? 'customers' : 'suppliers';
    const masterBefore = await tx.getFirstAsync<EvidenceRow>(`SELECT * FROM ${table} WHERE business_id=? AND id=?`, businessId, id);
    await archiveParty(tx, businessId, kind, id);
    await appendAudit(tx, { id: newUuid(), businessId, operationId, action: `${kind}.archived`, entityType: kind, entityId: id, now });
    await completeOperation(tx, { businessId, operationId, entityType: kind, entityId: id, now, masterBefore: masterBefore ?? undefined });
  });
}

export async function createOrUpdateCatalogItem(businessId: string, input: CatalogInput, id?: string, operationId = newUuid()): Promise<string> {
  const value = normalizedCatalog(input);
  return inWriteTransaction(async (tx) => {
    const now = new Date().toISOString();
    const saved = await beginOperation(tx, { businessId, operationId, operationType: `catalog.${id ? 'update' : 'create'}`, now, payload: { id, input: value } });
    if (saved?.entityId) return saved.entityId;
    const masterBefore = id ? await tx.getFirstAsync<EvidenceRow>(
      'SELECT * FROM catalog_items WHERE business_id=? AND id=? AND archived_at IS NULL', businessId, id,
    ) : null;
    const entityId = id ? (await updateCatalogItem(tx, businessId, id, value), id) : await insertCatalogItem(tx, businessId, value);
    await appendAudit(tx, { id: newUuid(), businessId, operationId, action: `catalog.${id ? 'updated' : 'created'}`, entityType: value.itemType, entityId, summary: { name: value.name.trim(), sku: value.sku?.trim() ?? '' }, now });
    await completeOperation(tx, { businessId, operationId, entityType: value.itemType, entityId, result: { id: entityId }, now, masterBefore: masterBefore ?? undefined });
    return entityId;
  });
}

export interface ManagedParty { id: string; name: string; code: string; categoryId: string | null; archivedAt: string | null }
export async function listManagedParties(businessId: string, kind: 'customer' | 'supplier'): Promise<ManagedParty[]> {
  const table = kind === 'customer' ? 'customers' : 'suppliers';
  return inReadTransaction(tx => tx.getAllAsync<ManagedParty>(`SELECT id,name,code,category_id AS categoryId,archived_at AS archivedAt FROM ${table} WHERE business_id=? ORDER BY name`, businessId));
}

export async function restoreArchivedParty(businessId: string, kind: 'customer' | 'supplier', id: string, operationId = newUuid()): Promise<void> {
  await inWriteTransaction(async tx => {
    const now = new Date().toISOString();
    const saved = await beginOperation(tx, { businessId, operationId, operationType: `${kind}.restore`, now, payload: { kind, id } });
    if (saved?.state === 'completed') return;
    const table = kind === 'customer' ? 'customers' : 'suppliers';
    const masterBefore = await tx.getFirstAsync<EvidenceRow>(`SELECT * FROM ${table} WHERE business_id=? AND id=?`, businessId, id);
    await restoreParty(tx, businessId, kind, id);
    await appendAudit(tx, { id: newUuid(), businessId, operationId, action: `${kind}.restored`, entityType: kind, entityId: id, now });
    await completeOperation(tx, { businessId, operationId, entityType: kind, entityId: id, now, masterBefore: masterBefore ?? undefined });
  });
}

export async function createCatalogCategory(businessId: string, kind: CategoryKind, nameInput: string): Promise<string> {
  return createOrUpdateCategory(businessId, { name: nameInput, kind });
}

export async function createUnit(businessId: string, nameInput: string, shortInput: string): Promise<string> {
  return createOrUpdateUnit(businessId, { name: nameInput, shortName: shortInput });
}

async function masterMutation(businessId: string, entityType: string, action: string, operationId: string, payload: unknown, work: (tx: DatabaseTransaction) => Promise<string>,
  original?: { table: 'categories' | 'units' | 'catalog_items' | 'customers' | 'suppliers'; id: string }): Promise<string> {
  return inWriteTransaction(async tx => {
    const now = new Date().toISOString();
    const saved = await beginOperation(tx, { businessId, operationId, operationType: `${entityType}.${action}`, now, payload });
    if (saved?.entityId) return saved.entityId;
    if (!await tx.getFirstAsync('SELECT id FROM businesses WHERE id=? AND archived_at IS NULL', businessId)) throw new Error('The business is unavailable.');
    const masterBefore = original ? await tx.getFirstAsync<EvidenceRow>(
      `SELECT * FROM ${original.table} WHERE business_id=? AND id=?`, businessId, original.id,
    ) : null;
    const documentPreferencesBefore = entityType === 'business_preferences' ? await readDocumentPreferencesEvidence(tx, businessId) : undefined;
    const entityId = await work(tx);
    await appendAudit(tx, { id: newUuid(), businessId, operationId, action: `${entityType}.${action}`, entityType, entityId, now });
    await completeOperation(tx, { businessId, operationId, entityType, entityId, result: { id: entityId }, now,
      masterBefore: masterBefore ?? undefined, documentPreferencesBefore });
    return entityId;
  });
}

export function archiveCatalogItem(businessId: string, id: string, operationId = newUuid()): Promise<string> {
  return masterMutation(businessId, 'catalog', 'archive', operationId, { id }, async tx => {
    await setCatalogArchived(tx, businessId, id, true);
    return id;
  }, { table: 'catalog_items', id });
}
export function restoreCatalogItem(businessId: string, id: string, operationId = newUuid()): Promise<string> {
  return masterMutation(businessId, 'catalog', 'restore', operationId, { id }, async tx => {
    await setCatalogArchived(tx, businessId, id, false);
    return id;
  }, { table: 'catalog_items', id });
}
export function createOrUpdateCategory(businessId: string, input: { name: string; kind: CategoryKind }, id?: string, operationId = newUuid()): Promise<string> {
  return masterMutation(businessId, 'category', id ? 'update' : 'create', operationId, { id, input },
    tx => saveCategory(tx, businessId, input, id), id ? { table: 'categories', id } : undefined);
}
export function archiveCategory(businessId: string, id: string, operationId = newUuid()): Promise<string> {
  return masterMutation(businessId, 'category', 'archive', operationId, { id }, async tx => {
    await setCategoryArchived(tx, businessId, id, true);
    return id;
  }, { table: 'categories', id });
}
export function restoreCategory(businessId: string, id: string, operationId = newUuid()): Promise<string> {
  return masterMutation(businessId, 'category', 'restore', operationId, { id }, async tx => {
    await setCategoryArchived(tx, businessId, id, false);
    return id;
  }, { table: 'categories', id });
}
export function createOrUpdateUnit(businessId: string, input: { name: string; shortName: string }, id?: string, operationId = newUuid()): Promise<string> {
  return masterMutation(businessId, 'unit', id ? 'update' : 'create', operationId, { id, input },
    tx => saveUnit(tx, businessId, input, id), id ? { table: 'units', id } : undefined);
}

export interface ManagedCatalogItem { id: string; name: string; sku: string; itemType: 'product' | 'service'; archivedAt: string | null }
export interface ManagedCategory { id: string; name: string; kind: CategoryKind; archivedAt: string | null }
export interface ManagedUnit { id: string; name: string; shortName: string }
export async function getCatalogEditorItem(businessId: string, id: string): Promise<CatalogInput | null> {
  return inReadTransaction(async tx => {
    const row = await tx.getFirstAsync<Omit<CatalogInput, 'tracksInventory' | 'categoryId'> & { tracksInventory: number; categoryId: string | null }>(`SELECT item_type AS itemType,name,sku,barcode,category_id AS categoryId,unit_id AS unitId,description,
      purchase_price_minor AS purchasePriceMinor,retail_price_minor AS retailPriceMinor,wholesale_price_minor AS wholesalePriceMinor,
      minimum_price_minor AS minimumPriceMinor,tax_rate_bps AS taxRateBps,tracks_inventory AS tracksInventory,low_stock_milli AS lowStockMilli,image_uri AS imageUri
      FROM catalog_items WHERE business_id=? AND id=? AND archived_at IS NULL`, businessId, id);
    return row ? { ...row, categoryId: row.categoryId ?? undefined, tracksInventory: Boolean(row.tracksInventory) } : null;
  });
}

export function assignPartyCategory(businessId: string, kind: 'customer' | 'supplier', id: string, categoryId: string | null, operationId = newUuid()): Promise<string> {
  return masterMutation(businessId, kind, 'category', operationId, { id, categoryId, kind }, async tx => {
    if (categoryId && !await tx.getFirstAsync('SELECT id FROM categories WHERE business_id=? AND id=? AND kind=? AND archived_at IS NULL', businessId, categoryId, kind)) throw new Error('The selected category is unavailable for this contact type in this business.');
    const table = kind === 'customer' ? 'customers' : 'suppliers';
    const result = await tx.runAsync(`UPDATE ${table} SET category_id=?,updated_at=?,version=version+1 WHERE business_id=? AND id=? AND archived_at IS NULL`, categoryId, new Date().toISOString(), businessId, id);
    if (result.changes !== 1) throw new Error('The contact is unavailable in this business.');
    return id;
  }, { table: kind === 'customer' ? 'customers' : 'suppliers', id });
}

export function createProductVariant(businessId: string, parentId: string, input: ProductVariantInput, operationId = newUuid()): Promise<string> {
  return masterMutation(businessId, 'product_variant', 'create', operationId, { parentId, input }, tx => insertProductVariant(tx, businessId, parentId, input));
}

export interface ManagedProductVariant {
  id: string; parentId: string; label: string; name: string; sku: string; barcode: string;
  retailPriceMinor: number; purchasePriceMinor: number; quantityMilli: number; archivedAt: string | null;
}
export async function listProductVariants(businessId: string, parentId: string): Promise<{ available: boolean; variants: ManagedProductVariant[] }> {
  return inReadTransaction(async tx => {
    if (!await tx.getFirstAsync("SELECT name FROM sqlite_master WHERE type='table' AND name='catalog_variant_links'")) return { available: false, variants: [] };
    return { available: true, variants: await tx.getAllAsync<ManagedProductVariant>(`SELECT c.id,v.parent_catalog_item_id AS parentId,v.label,c.name,c.sku,c.barcode,c.retail_price_minor AS retailPriceMinor,c.purchase_price_minor AS purchasePriceMinor,c.archived_at AS archivedAt,
      COALESCE((SELECT SUM(s.quantity_milli) FROM stock_balances s WHERE s.business_id=c.business_id AND s.catalog_item_id=c.id),0) AS quantityMilli
      FROM catalog_variant_links v JOIN catalog_items c ON c.business_id=v.business_id AND c.id=v.child_catalog_item_id
      WHERE v.business_id=? AND v.parent_catalog_item_id=? ORDER BY v.label`, businessId, parentId) };
  });
}

export interface DocumentPreferenceSequence { documentType: string; prefix: string; nextNumber: number; width: number }
export interface DocumentPreferences { defaultPaymentMethod: StoredPaymentMethod; defaultTaxRateBps: number; sequences: DocumentPreferenceSequence[]; usesNumberReservations: boolean }
export async function getDocumentPreferences(businessId: string): Promise<DocumentPreferences> {
  return inReadTransaction(async tx => {
    const business = await tx.getFirstAsync<{ tax: number }>('SELECT default_tax_rate_bps AS tax FROM businesses WHERE id=? AND archived_at IS NULL', businessId);
    if (!business) throw new Error('The business is unavailable.');
    return {
      defaultPaymentMethod: await readDefaultPaymentMethod(tx, businessId), defaultTaxRateBps: business.tax,
      usesNumberReservations: !!await tx.getFirstAsync('SELECT 1 FROM sync_document_number_authority WHERE business_id=?', businessId),
      sequences: await tx.getAllAsync<DocumentPreferenceSequence>('SELECT document_type AS documentType,prefix,next_number AS nextNumber,width FROM document_sequences WHERE business_id=? ORDER BY document_type', businessId),
    };
  });
}

export function saveDocumentPreferences(businessId: string, input: { defaultPaymentMethod: StoredPaymentMethod; defaultTaxRateBps: number; prefixes: Record<string, string> }, operationId = newUuid()): Promise<string> {
  return masterMutation(businessId, 'business_preferences', 'update', operationId, input, async tx => {
    if (!storedPaymentMethods.includes(input.defaultPaymentMethod)) throw new Error('Choose a supported payment method.');
    if (!Number.isSafeInteger(input.defaultTaxRateBps) || input.defaultTaxRateBps < 0 || input.defaultTaxRateBps > 10000) throw new Error('Tax must be between 0% and 100%.');
    const prefixes = Object.entries(input.prefixes).map(([type, prefix]) => [type, prefix.trim().toUpperCase()] as const);
    if (!prefixes.some(([type]) => type === 'invoice')) throw new Error('Invoice numbering is required.');
    for (const [type, prefix] of prefixes) {
      if (!/^[A-Z0-9-]{1,12}$/.test(prefix)) throw new Error('Prefixes must contain 1–12 letters, numbers, or hyphens.');
      const result = await tx.runAsync('UPDATE document_sequences SET prefix=? WHERE business_id=? AND document_type=?', prefix, businessId, type);
      if (result.changes !== 1) throw new Error('Document numbering is unavailable. Reload preferences.');
    }
    const now = new Date().toISOString();
    await tx.runAsync('UPDATE businesses SET invoice_prefix=?,default_tax_rate_bps=?,updated_at=?,version=version+1 WHERE id=? AND archived_at IS NULL', prefixes.find(([type]) => type === 'invoice')![1], input.defaultTaxRateBps, now, businessId);
    for (const [key, value] of [['default_tax_rate_bps', input.defaultTaxRateBps], ['default_payment_method', input.defaultPaymentMethod]] as const) {
      await tx.runAsync('INSERT INTO business_settings (business_id,key,value_json,updated_at) VALUES (?,?,?,?) ON CONFLICT(business_id,key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at', businessId, key, JSON.stringify(value), now);
    }
    return businessId;
  });
}
export async function listCatalogMasters(businessId: string): Promise<{ items: ManagedCatalogItem[]; categories: ManagedCategory[]; units: ManagedUnit[] }> {
  return inReadTransaction(async tx => ({
    items: await tx.getAllAsync<ManagedCatalogItem>('SELECT id,name,sku,item_type AS itemType,archived_at AS archivedAt FROM catalog_items WHERE business_id=? ORDER BY name', businessId),
    categories: await tx.getAllAsync<ManagedCategory>('SELECT id,name,kind,archived_at AS archivedAt FROM categories WHERE business_id=? ORDER BY kind,name', businessId),
    units: await tx.getAllAsync<ManagedUnit>('SELECT id,name,short_name AS shortName FROM units WHERE business_id=? ORDER BY name', businessId),
  }));
}
