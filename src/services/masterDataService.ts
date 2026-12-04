import { newUuid } from '@/database/ids';
import { inWriteTransaction } from '@/database/client';
import { DomainError } from '@/domain/errors';
import { insertCatalogItem, insertParty, updateCatalogItem, updateParty, archiveParty, type CatalogInput, type PartyInput } from '@/repositories/masterDataRepository';
import { appendAudit, beginOperation, completeOperation } from '@/repositories/operationRepository';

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

export async function createOrUpdateParty(businessId: string, kind: 'customer' | 'supplier', input: PartyInput, id?: string): Promise<string> {
  const value = normalizedParty(input);
  return inWriteTransaction(async (tx) => {
    const operationId = newUuid();
    const now = new Date().toISOString();
    await beginOperation(tx, { businessId, operationId, operationType: `${kind}.${id ? 'update' : 'create'}`, now });
    const entityId = id ? (await updateParty(tx, businessId, kind, id, value), id) : await insertParty(tx, businessId, kind, value);
    await appendAudit(tx, { id: newUuid(), businessId, operationId, action: `${kind}.${id ? 'updated' : 'created'}`, entityType: kind, entityId, summary: { name: value.name.trim() }, now });
    await completeOperation(tx, { businessId, operationId, entityType: kind, entityId, result: { id: entityId }, now });
    return entityId;
  });
}

export async function removeParty(businessId: string, kind: 'customer' | 'supplier', id: string): Promise<void> {
  await inWriteTransaction(async (tx) => {
    const operationId = newUuid();
    const now = new Date().toISOString();
    await beginOperation(tx, { businessId, operationId, operationType: `${kind}.archive`, now });
    await archiveParty(tx, businessId, kind, id);
    await appendAudit(tx, { id: newUuid(), businessId, operationId, action: `${kind}.archived`, entityType: kind, entityId: id, now });
    await completeOperation(tx, { businessId, operationId, entityType: kind, entityId: id, now });
  });
}

export async function createOrUpdateCatalogItem(businessId: string, input: CatalogInput, id?: string): Promise<string> {
  const value = normalizedCatalog(input);
  return inWriteTransaction(async (tx) => {
    const operationId = newUuid();
    const now = new Date().toISOString();
    await beginOperation(tx, { businessId, operationId, operationType: `catalog.${id ? 'update' : 'create'}`, now });
    const entityId = id ? (await updateCatalogItem(tx, businessId, id, value), id) : await insertCatalogItem(tx, businessId, value);
    await appendAudit(tx, { id: newUuid(), businessId, operationId, action: `catalog.${id ? 'updated' : 'created'}`, entityType: value.itemType, entityId, summary: { name: value.name.trim(), sku: value.sku?.trim() ?? '' }, now });
    await completeOperation(tx, { businessId, operationId, entityType: value.itemType, entityId, result: { id: entityId }, now });
    return entityId;
  });
}

export async function createCatalogCategory(businessId: string, kind: 'product' | 'service' | 'expense', nameInput: string): Promise<string> {
  const name = nameInput.trim();
  if (!name) throw new DomainError('INVALID_MONEY', 'Category name is required.');
  return inWriteTransaction(async (tx) => {
    const operationId = newUuid();
    const now = new Date().toISOString();
    await beginOperation(tx, { businessId, operationId, operationType: 'category.create', now });
    const id = newUuid();
    await tx.runAsync('INSERT INTO categories (id,business_id,name,kind,created_at,updated_at) VALUES (?,?,?,?,?,?)', id, businessId, name, kind, now, now);
    await appendAudit(tx, { id: newUuid(), businessId, operationId, action: 'category.created', entityType: 'category', entityId: id, summary: { name, kind }, now });
    await completeOperation(tx, { businessId, operationId, entityType: 'category', entityId: id, now });
    return id;
  });
}

export async function createUnit(businessId: string, nameInput: string, shortInput: string): Promise<string> {
  const name = nameInput.trim(); const shortName = shortInput.trim();
  if (!name || !shortName) throw new DomainError('INVALID_MONEY', 'Unit name and abbreviation are required.');
  return inWriteTransaction(async (tx) => {
    const operationId = newUuid(); const now = new Date().toISOString(); const id = newUuid();
    await beginOperation(tx, { businessId, operationId, operationType: 'unit.create', now });
    await tx.runAsync('INSERT INTO units (id,business_id,name,short_name) VALUES (?,?,?,?)', id, businessId, name, shortName);
    await appendAudit(tx, { id: newUuid(), businessId, operationId, action: 'unit.created', entityType: 'unit', entityId: id, summary: { name, shortName }, now });
    await completeOperation(tx, { businessId, operationId, entityType: 'unit', entityId: id, now });
    return id;
  });
}
