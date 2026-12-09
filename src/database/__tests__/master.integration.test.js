import { afterAll, describe, expect, jest, test } from '@jest/globals';

// The production migrations, SQL and transaction queue run against real SQLite;
// only Expo's native transport is replaced. No production files are created.
jest.mock('expo-sqlite', () => {
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const native = new DatabaseSync(':memory:');
  const db = {
    execAsync: async sql => native.exec(sql),
    runAsync: async (sql, ...params) => native.prepare(sql).run(...params),
    getFirstAsync: async (sql, ...params) => native.prepare(sql).get(...params) ?? null,
    getAllAsync: async (sql, ...params) => native.prepare(sql).all(...params),
    closeAsync: async () => native.close(),
    withTransactionAsync: async work => {
      native.exec('BEGIN');
      try { await work(); native.exec('COMMIT'); }
      catch (error) { native.exec('ROLLBACK'); throw error; }
    },
  };
  return { openDatabaseAsync: async () => db, __cleanupForTest: () => native.close() };
});
jest.mock('expo-crypto', () => ({ randomUUID: () => jest.requireActual('node:crypto').randomUUID(), CryptoDigestAlgorithm: { SHA256: 'sha256' }, digestStringAsync: async (_, text) => jest.requireActual('node:crypto').createHash('sha256').update(text).digest('hex') }));

const { createBusiness, updateBusiness, listBusinesses } = require('@/services/businessService');
const { createOrUpdateCatalogItem, createOrUpdateParty, removeParty, restoreArchivedParty, listManagedParties } = require('@/services/masterDataService');
const { inReadTransaction, inWriteTransaction } = require('@/database/client');
const { nextDocumentNumber } = require('@/repositories/sequenceRepository');
const { postInvoice } = require('@/services/invoiceService');
const { postPurchase } = require('@/services/purchaseService');
const { postPayment } = require('@/services/paymentService');
const { saveQuotation } = require('@/services/quotationService');
const { loadDataset } = require('@/repositories/localDatasetRepository');
const { createWarehouse, updateWarehouse, setDefaultWarehouse, archiveWarehouse, listManagedWarehouses } = require('@/services/warehouseService');
const { archiveCatalogItem, restoreCatalogItem, createOrUpdateCategory, archiveCategory, restoreCategory, createOrUpdateUnit, listCatalogMasters } = require('@/services/masterDataService');
const { assignPartyCategory, getCatalogEditorItem, createProductVariant, listProductVariants, getDocumentPreferences, saveDocumentPreferences } = require('@/services/masterDataService');
const { createProductionAdapter } = require('@/sync/productionAdapter');
const { randomUUID } = require('node:crypto');

async function scenario(name) {
  const business = await createBusiness({ name });
  const refs = await inReadTransaction(async tx => ({
    unitId: (await tx.getFirstAsync('SELECT id FROM units WHERE business_id=? LIMIT 1', business.id)).id,
    otherUnitId: (await tx.getFirstAsync('SELECT id FROM units WHERE business_id=? LIMIT 1 OFFSET 1', business.id)).id,
    categoryId: (await tx.getFirstAsync("SELECT id FROM categories WHERE business_id=? AND kind='service'", business.id)).id,
    productCategoryId: (await tx.getFirstAsync("SELECT id FROM categories WHERE business_id=? AND kind='product'", business.id)).id,
    financialAccountId: (await tx.getFirstAsync('SELECT id FROM financial_accounts WHERE business_id=?', business.id)).id,
  }));
  const item = { itemType: 'service', name: `${name} service`, unitId: refs.unitId, categoryId: refs.categoryId, retailPriceMinor: 12345, tracksInventory: false };
  const catalogItemId = await createOrUpdateCatalogItem(business.id, item);
  const customerId = await createOrUpdateParty(business.id, 'customer', { name: `${name} customer` });
  return { business, businessId: business.id, transactionDate: '2026-12-04', ...refs, item, catalogItemId, customerId };
}

describe('master record and business setting regressions', () => {
  afterAll(() => require('expo-sqlite').__cleanupForTest());

  test('queued lookup edits keep their original before and after profiles', async () => {
    const { id: businessId } = await createBusiness({ name: 'Lookup evidence' });
    const category = await createOrUpdateCategory(businessId, { name: 'Initial category', kind: 'product' });
    const unit = await createOrUpdateUnit(businessId, { name: 'Initial unit', shortName: 'ix' });
    const categoryEdit = randomUUID(), laterEdit = randomUUID(), unitEdit = randomUUID();
    await createOrUpdateCategory(businessId, { name: 'Renamed category', kind: 'product' }, category, categoryEdit);
    await createOrUpdateCategory(businessId, { name: 'Later category', kind: 'service' }, category, laterEdit);
    await createOrUpdateUnit(businessId, { name: 'Renamed unit', shortName: 'iu' }, unit, unitEdit);
    const scope = { accountId: randomUUID(), projectUrl: 'https://lookup-fixture.invalid' };
    const categoryServerId = randomUUID(), unitServerId = randomUUID();
    const adapter = createProductionAdapter({
      scope, assertCurrent() {}, device: async () => ({ deviceId: randomUUID(), deviceGeneration: 1 }),
      evidence: row => inReadTransaction(async tx => JSON.parse((await tx.getFirstAsync(
        'SELECT evidence_json FROM sync_operation_evidence WHERE operation_id=?', row.operationId,
      )).evidence_json)),
      descendants: async () => [], resolve: async (_row, type, id) => {
        if (type === 'category' && id === category) return categoryServerId;
        if (type === 'unit' && id === unit) return unitServerId;
        throw new Error('Unexpected mapping');
      },
      loadPrepared: async () => null, savePrepared: async (_row, request) => request,
    });
    const prepare = async operationId => {
      const outbox = await inReadTransaction(tx => tx.getFirstAsync(`SELECT command_type AS commandType,
        payload_version AS payloadVersion,payload_hash AS payloadHash,payload_json AS payloadJson,local_result_json AS localResultJson
        FROM sync_outbox WHERE operation_id=?`, operationId));
      return adapter.prepare({ ...outbox, ...scope, businessId, operationId });
    };
    expect(await prepare(categoryEdit)).toMatchObject({ command: 'category_update', payload: {
      entity_id: categoryServerId, expected: { name: 'Initial category', kind: 'product', archived_at: null },
      changes: { name: 'Renamed category', kind: 'product' },
    } });
    expect(await prepare(laterEdit)).toMatchObject({ command: 'category_update', payload: {
      entity_id: categoryServerId, expected: { name: 'Renamed category', kind: 'product', archived_at: null },
      changes: { name: 'Later category', kind: 'service' },
    } });
    expect(await prepare(unitEdit)).toMatchObject({ command: 'unit_update', payload: {
      entity_id: unitServerId, expected: { name: 'Initial unit', short_name: 'ix', archived_at: null },
      changes: { name: 'Renamed unit', short_name: 'iu' },
    } });
  });

  test('persistent services are invoiceable and creation retries return one record', async () => {
    const s = await scenario('Persistent service');
    const input = { ...s.item, name: 'Retry service', sku: 'RETRY' };
    const [first, second] = await Promise.all([
      createOrUpdateCatalogItem(s.businessId, input, undefined, 'service-retry'),
      createOrUpdateCatalogItem(s.businessId, input, undefined, 'service-retry'),
    ]);
    expect(first).toBe(second);
    const dataset = await loadDataset(s.business);
    expect(dataset.services.filter(row => row.id === first)).toHaveLength(1);
    expect(dataset.services.find(row => row.id === first)).toMatchObject({ rate: 123.45 });
    const invoice = await postInvoice({ ...s, operationId: 'service-sale', items: [{ catalogItemId: first, quantityMilli: 1000, unitPriceMinor: 12345 }] });
    expect(invoice.totalMinor).toBe(12345);
  });

  test('queued catalog and category lifecycle requests keep the mapped record and original archive state', async () => {
    const s = await scenario('Queued catalog lifecycle');
    const catalogArchiveId = randomUUID(), catalogRestoreId = randomUUID();
    const categoryArchiveId = randomUUID(), categoryRestoreId = randomUUID();
    await archiveCatalogItem(s.businessId, s.catalogItemId, catalogArchiveId);
    await archiveCategory(s.businessId, s.categoryId, categoryArchiveId);
    await restoreCategory(s.businessId, s.categoryId, categoryRestoreId);
    await restoreCatalogItem(s.businessId, s.catalogItemId, catalogRestoreId);
    await archiveCatalogItem(s.businessId, s.catalogItemId, catalogArchiveId);

    const scope = { accountId: randomUUID(), projectUrl: 'https://catalog-fixture.invalid' };
    const catalogServerId = randomUUID(), categoryServerId = randomUUID(), unitServerId = randomUUID();
    const cloudIds = { catalog_item: [s.catalogItemId, catalogServerId], category: [s.categoryId, categoryServerId], unit: [s.unitId, unitServerId] };
    const adapter = createProductionAdapter({
      scope, assertCurrent() {}, device: async () => ({ deviceId: randomUUID(), deviceGeneration: 1 }),
      evidence: row => inReadTransaction(async tx => JSON.parse((await tx.getFirstAsync(
        'SELECT evidence_json FROM sync_operation_evidence WHERE operation_id=?', row.operationId,
      )).evidence_json)),
      descendants: async () => [], resolve: async (_row, type, id) => {
        const [localId, cloudId] = cloudIds[type] ?? [];
        if (localId !== id) throw new Error('Unexpected mapping');
        return cloudId;
      },
      loadPrepared: async () => null, savePrepared: async (_row, request) => request,
    });
    const prepare = async operationId => {
      const outbox = await inReadTransaction(tx => tx.getFirstAsync(`SELECT command_type AS commandType,
        payload_version AS payloadVersion,payload_hash AS payloadHash,payload_json AS payloadJson,local_result_json AS localResultJson
        FROM sync_outbox WHERE operation_id=?`, operationId));
      return adapter.prepare({ ...outbox, ...scope, businessId: s.businessId, operationId });
    };
    const archived = await prepare(catalogArchiveId);
    const restored = await prepare(catalogRestoreId);
    expect(archived).toMatchObject({ command: 'catalog_archive',
      payload: { entity_id: catalogServerId, expected: { category_id: categoryServerId, unit_id: unitServerId, retail_price_minor: 12345 } },
      expectedEffects: [{ role: 'entity', values: { archived: true } }] });
    expect(restored).toMatchObject({ command: 'catalog_restore', payload: archived.payload,
      expectedEffects: [{ role: 'entity', values: { archived: false } }] });
    const archivedCategory = await prepare(categoryArchiveId);
    expect(archivedCategory).toMatchObject({ command: 'category_archive', payload: { entity_id: categoryServerId },
      expectedEffects: [{ role: 'entity', values: { archived: true, kind: 'service' } }] });
    expect(await prepare(categoryRestoreId)).toMatchObject({ command: 'category_restore', payload: archivedCategory.payload,
      expectedEffects: [{ role: 'entity', values: { archived: false, kind: 'service' } }] });
  });

  test('catalog create/update rejects wrong category kind and changing item type', async () => {
    const s = await scenario('Catalog types');
    await expect(createOrUpdateCatalogItem(s.businessId, { ...s.item, categoryId: s.productCategoryId })).rejects.toThrow('category is unavailable');
    await expect(createOrUpdateCatalogItem(s.businessId, { ...s.item, categoryId: s.productCategoryId }, s.catalogItemId)).rejects.toThrow('category is unavailable');
    await expect(createOrUpdateCatalogItem(s.businessId, { ...s.item, itemType: 'product' }, s.catalogItemId)).rejects.toThrow('cannot change between');
    const other = await scenario('Foreign catalog');
    await expect(createOrUpdateCatalogItem(other.businessId, s.item, s.catalogItemId)).rejects.toThrow('unavailable');
  });

  test('noninventory edits preserve tracking and history prevents unit/tracking changes', async () => {
    const s = await scenario('Unit history');
    const product = { itemType: 'product', name: 'Untracked product', unitId: s.unitId, tracksInventory: false, retailPriceMinor: 200 };
    const id = await createOrUpdateCatalogItem(s.businessId, product);
    const { tracksInventory: omitted, ...withoutTracking } = product;
    expect(omitted).toBe(false);
    await createOrUpdateCatalogItem(s.businessId, { ...withoutTracking, name: 'Renamed' }, id);
    expect((await loadDataset(s.business)).products.find(row => row.id === id).tracksInventory).toBe(false);
    await postInvoice({ ...s, operationId: 'unit-history-sale', items: [{ catalogItemId: id, quantityMilli: 1000, unitPriceMinor: 200 }] });
    await expect(createOrUpdateCatalogItem(s.businessId, { ...product, unitId: s.otherUnitId }, id)).rejects.toThrow('cannot change after');
    await expect(createOrUpdateCatalogItem(s.businessId, { ...product, tracksInventory: true }, id)).rejects.toThrow('cannot change after');
    await createOrUpdateCatalogItem(s.businessId, { ...product, retailPriceMinor: 300 }, id);
  });

  test('invoice prefix changes preserve counter and roll back if sequence is missing', async () => {
    const s = await scenario('Invoice prefix');
    const invoice = await postInvoice({ ...s, operationId: 'prefix-original-invoice', items: [{ catalogItemId: s.catalogItemId, quantityMilli: 1000, unitPriceMinor: 100 }] });
    expect(invoice.number).toBe('INV-000001');
    await updateBusiness(s.businessId, { invoicePrefix: ' sale ', defaultTaxRateBps: 1750 });
    expect(await inWriteTransaction(tx => nextDocumentNumber(tx, s.businessId, 'invoice'))).toBe('SALE-000002');
    expect((await listBusinesses()).find(row => row.id === s.businessId).invoicePrefix).toBe('SALE');
    expect((await loadDataset(s.business)).invoices.find(row => row.id === invoice.id).number).toBe('INV-000001');
    expect(await inReadTransaction(tx => tx.getFirstAsync("SELECT value_json FROM business_settings WHERE business_id=? AND key='default_tax_rate_bps'", s.businessId))).toEqual({ value_json: '1750' });
    await inWriteTransaction(tx => tx.runAsync("DELETE FROM document_sequences WHERE business_id=? AND document_type='invoice'", s.businessId));
    await expect(updateBusiness(s.businessId, { name: 'Should roll back', invoicePrefix: 'NEW' })).rejects.toThrow('numbering is unavailable');
    expect((await listBusinesses()).find(row => row.id === s.businessId).name).toBe(s.business.name);
  });

  test('archive rejects debt and advances separately, then restores a settled customer with history', async () => {
    const s = await scenario('Archive balances');
    const invoice = await postInvoice({ ...s, operationId: 'archive-invoice', items: [{ catalogItemId: s.catalogItemId, quantityMilli: 1000, unitPriceMinor: 500 }] });
    await expect(removeParty(s.businessId, 'customer', s.customerId)).rejects.toThrow('balances and advances');
    const payment = await postPayment({ ...s, operationId: 'archive-advance', direction: 'in', partyId: s.customerId, amountMinor: 500 });
    expect(payment.allocatedMinor).toBe(0);
    // Net party money is zero, but receivables and advances remain unsettled.
    await expect(removeParty(s.businessId, 'customer', s.customerId)).rejects.toThrow('balances and advances');
    const { allocatePayment } = require('@/services/paymentService');
    await allocatePayment({ ...s, operationId: 'archive-allocation', paymentId: payment.id, allocations: [{ documentId: invoice.id, amountMinor: 500 }] });
    await removeParty(s.businessId, 'customer', s.customerId);
    expect((await loadDataset(s.business)).customers).toHaveLength(0);
    expect((await listManagedParties(s.businessId, 'customer'))[0].archivedAt).toBeTruthy();
    await restoreArchivedParty(s.businessId, 'customer', s.customerId);
    expect((await loadDataset(s.business)).customers).toHaveLength(1);
    expect((await loadDataset(s.business)).invoices[0].id).toBe(invoice.id);
    const other = await scenario('Archive isolation');
    await expect(restoreArchivedParty(other.businessId, 'customer', s.customerId)).rejects.toThrow('unavailable');
  });

  test('active quotations block archiving an otherwise zero-balance customer', async () => {
    const s = await scenario('Active quotation');
    await saveQuotation({ ...s, operationId: 'archive-quote', validUntil: '2026-12-31', items: [{ catalogItemId: s.catalogItemId, quantityMilli: 1000, unitPriceMinor: 100 }] });
    await expect(removeParty(s.businessId, 'customer', s.customerId)).rejects.toThrow('active quotations');
    expect((await listManagedParties(s.businessId, 'customer'))[0].archivedAt).toBeNull();
  });

  test('draft and open documents block archive independently of ledger balances', async () => {
    const s = await scenario('Open document guard');
    const now = new Date().toISOString();
    await inWriteTransaction(async tx => {
      const warehouse = await tx.getFirstAsync('SELECT id FROM warehouses WHERE business_id=?', s.businessId);
      await tx.runAsync("INSERT INTO operations (id,business_id,operation_type,state,created_at) VALUES ('draft-guard-operation',?,'invoice.draft','started',?)", s.businessId, now);
      await tx.runAsync("INSERT INTO invoices (id,business_id,customer_id,warehouse_id,operation_id,currency_code,transaction_date,state,created_at,updated_at) VALUES ('draft-guard-invoice',?,?,?,'draft-guard-operation','PKR','2026-12-04','draft',?,?)", s.businessId, s.customerId, warehouse.id, now, now);
    });
    await expect(removeParty(s.businessId, 'customer', s.customerId)).rejects.toThrow('open documents');
    await inWriteTransaction(tx => tx.runAsync("UPDATE invoices SET state='finalized',invoice_number='OPEN-1',finalized_at=?,total_minor=100 WHERE id='draft-guard-invoice'", now));
    await expect(removeParty(s.businessId, 'customer', s.customerId)).rejects.toThrow('open documents');
    await inWriteTransaction(tx => tx.runAsync("UPDATE invoices SET state='cancelled' WHERE id='draft-guard-invoice'"));
    await removeParty(s.businessId, 'customer', s.customerId);
  });

  test('party create retry persists one contact and exact prices reject fractional minor units', async () => {
    const s = await scenario('Master validation');
    const first = await createOrUpdateParty(s.businessId, 'supplier', { name: 'Retry supplier' }, undefined, 'party-retry');
    expect(await createOrUpdateParty(s.businessId, 'supplier', { name: 'Retry supplier' }, undefined, 'party-retry')).toBe(first);
    expect(await listManagedParties(s.businessId, 'supplier')).toHaveLength(1);
    await expect(createOrUpdateCatalogItem(s.businessId, { ...s.item, retailPriceMinor: 1.5 })).rejects.toThrow('integer minor-unit');
    await expect(createOrUpdateCatalogItem(s.businessId, { ...s.item, lowStockMilli: -1 })).rejects.toThrow('non-negative');
  });

  test('supplier payable blocks archive until its purchase is settled', async () => {
    const s = await scenario('Supplier archive');
    const supplierId = await createOrUpdateParty(s.businessId, 'supplier', { name: 'Supplier' });
    const productId = await createOrUpdateCatalogItem(s.businessId, { itemType: 'product', name: 'Stock', unitId: s.unitId });
    const purchase = await postPurchase({ ...s, supplierId, operationId: 'supplier-purchase', items: [{ catalogItemId: productId, quantityMilli: 1000, unitCostMinor: 100 }] });
    await expect(removeParty(s.businessId, 'supplier', supplierId)).rejects.toThrow('balances and advances');
    await postPayment({ ...s, operationId: 'supplier-settle', direction: 'out', partyId: supplierId, amountMinor: 100, allocations: [{ documentId: purchase.id, amountMinor: 100 }] });
    await removeParty(s.businessId, 'supplier', supplierId);
    await restoreArchivedParty(s.businessId, 'supplier', supplierId);
    expect((await loadDataset(s.business)).suppliers[0].id).toBe(supplierId);
  });

  test('warehouse edit is scoped, validates names and preserves identity', async () => {
    const s = await scenario('Warehouse edit');
    const original = (await listManagedWarehouses(s.businessId))[0];
    const second = await createWarehouse({ ...s, operationId: 'warehouse-create', name: 'Branch' });
    await updateWarehouse({ ...s, operationId: 'warehouse-edit', warehouseId: second.id, name: ' Branch renamed ', address: ' Road ', city: ' Lahore ' });
    expect((await listManagedWarehouses(s.businessId)).find(row => row.id === second.id)).toMatchObject({ name: 'Branch renamed', address: 'Road', city: 'Lahore' });
    await expect(updateWarehouse({ ...s, operationId: 'warehouse-duplicate', warehouseId: second.id, name: original.name.toUpperCase(), address: '', city: '' })).rejects.toThrow('already exists');
    await expect(updateWarehouse({ ...s, operationId: 'warehouse-empty', warehouseId: second.id, name: ' ', address: '', city: '' })).rejects.toThrow('name is required');
    const other = await scenario('Warehouse foreign');
    await expect(updateWarehouse({ ...other, operationId: 'warehouse-foreign-edit', warehouseId: second.id, name: 'Foreign', address: '', city: '' })).rejects.toThrow('unavailable');
    await expect(setDefaultWarehouse({ ...other, operationId: 'warehouse-foreign-default', warehouseId: second.id })).rejects.toThrow('unavailable');
    await expect(archiveWarehouse({ ...other, operationId: 'warehouse-foreign-archive', warehouseId: second.id })).rejects.toThrow('unavailable');
  });

  test('warehouse default flag and persisted setting change atomically and drive posting', async () => {
    const s = await scenario('Warehouse default');
    const original = (await listManagedWarehouses(s.businessId))[0];
    const branch = await createWarehouse({ ...s, operationId: 'default-create', name: 'Default branch' });
    const input = { ...s, operationId: 'default-switch', warehouseId: branch.id };
    await setDefaultWarehouse(input);
    await setDefaultWarehouse(input);
    expect((await listManagedWarehouses(s.businessId)).filter(row => row.isDefault).map(row => row.id)).toEqual([branch.id]);
    expect(await inReadTransaction(tx => tx.getFirstAsync("SELECT value_json FROM business_settings WHERE business_id=? AND key='default_warehouse_id'", s.businessId))).toEqual({ value_json: JSON.stringify(branch.id) });
    const invoice = await postInvoice({ ...s, operationId: 'default-invoice', items: [{ catalogItemId: s.catalogItemId, quantityMilli: 1000, unitPriceMinor: 100 }] });
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT warehouse_id FROM invoices WHERE id=?', invoice.id))).toEqual({ warehouse_id: branch.id });
    await expect(archiveWarehouse({ ...s, operationId: 'archive-default', warehouseId: branch.id })).rejects.toThrow('another default');
    await inWriteTransaction(tx => tx.execAsync("CREATE TRIGGER test_default_failure BEFORE UPDATE ON business_settings WHEN NEW.key='default_warehouse_id' BEGIN SELECT RAISE(ABORT,'test default failure'); END;"));
    try {
      await expect(setDefaultWarehouse({ ...s, operationId: 'default-rollback', warehouseId: original.id })).rejects.toThrow('test default failure');
      expect((await listManagedWarehouses(s.businessId)).filter(row => row.isDefault).map(row => row.id)).toEqual([branch.id]);
      expect(await inReadTransaction(tx => tx.getFirstAsync("SELECT value_json FROM business_settings WHERE business_id=? AND key='default_warehouse_id'", s.businessId))).toEqual({ value_json: JSON.stringify(branch.id) });
    } finally { await inWriteTransaction(tx => tx.execAsync('DROP TRIGGER test_default_failure')); }
    await inWriteTransaction(tx => tx.runAsync("DELETE FROM business_settings WHERE business_id=? AND key='default_warehouse_id'", s.businessId));
    await setDefaultWarehouse({ ...s, operationId: 'default-repair-setting', warehouseId: original.id });
    expect((await listManagedWarehouses(s.businessId)).filter(row => row.isDefault).map(row => row.id)).toEqual([original.id]);
    expect(await inReadTransaction(tx => tx.getFirstAsync("SELECT value_json FROM business_settings WHERE business_id=? AND key='default_warehouse_id'", s.businessId))).toEqual({ value_json: JSON.stringify(original.id) });
  });

  test('warehouse archive blocks stock then retains sold-out history and rejects future use', async () => {
    const s = await scenario('Warehouse history');
    const branch = await createWarehouse({ ...s, operationId: 'history-create', name: 'Historical branch' });
    const productId = await createOrUpdateCatalogItem(s.businessId, { itemType: 'product', name: 'Warehouse stock', unitId: s.unitId });
    const supplierId = await createOrUpdateParty(s.businessId, 'supplier', { name: 'Warehouse supplier' });
    const purchase = await postPurchase({ ...s, operationId: 'warehouse-purchase', warehouseId: branch.id, supplierId, items: [{ catalogItemId: productId, quantityMilli: 1000, unitCostMinor: 100 }] });
    await expect(archiveWarehouse({ ...s, operationId: 'warehouse-has-stock', warehouseId: branch.id })).rejects.toThrow('all stock');
    // A stale zero projection must not permit archiving live movement balances.
    await inWriteTransaction(tx => tx.runAsync('UPDATE stock_balances SET quantity_milli=0,inventory_value_minor=0 WHERE business_id=? AND warehouse_id=?', s.businessId, branch.id));
    await expect(archiveWarehouse({ ...s, operationId: 'warehouse-movement-guard', warehouseId: branch.id })).rejects.toThrow('all stock');
    await inWriteTransaction(tx => tx.runAsync('UPDATE stock_balances SET quantity_milli=1000,inventory_value_minor=100 WHERE business_id=? AND warehouse_id=?', s.businessId, branch.id));
    const invoice = await postInvoice({ ...s, operationId: 'warehouse-sale', warehouseId: branch.id, items: [{ catalogItemId: productId, quantityMilli: 1000, unitPriceMinor: 200 }] });
    const input = { ...s, operationId: 'warehouse-archive', warehouseId: branch.id };
    await archiveWarehouse(input);
    await archiveWarehouse(input);
    expect((await listManagedWarehouses(s.businessId)).find(row => row.id === branch.id).archivedAt).toBeTruthy();
    expect((await loadDataset(s.business)).warehouses.some(row => row.id === branch.id)).toBe(false);
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT warehouse_id FROM purchases WHERE id=?', purchase.id))).toEqual({ warehouse_id: branch.id });
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT warehouse_id FROM invoices WHERE id=?', invoice.id))).toEqual({ warehouse_id: branch.id });
    expect((await inReadTransaction(tx => tx.getFirstAsync('SELECT COUNT(*) AS count FROM stock_movements WHERE business_id=? AND warehouse_id=?', s.businessId, branch.id))).count).toBe(2);
    await expect(setDefaultWarehouse({ ...s, operationId: 'default-archived', warehouseId: branch.id })).rejects.toThrow('unavailable');
    await expect(updateWarehouse({ ...s, operationId: 'edit-archived', warehouseId: branch.id, name: 'Changed', address: '', city: '' })).rejects.toThrow('unavailable');
    await expect(postInvoice({ ...s, operationId: 'archived-sale', warehouseId: branch.id, items: [{ catalogItemId: s.catalogItemId, quantityMilli: 1000, unitPriceMinor: 100 }] })).rejects.toThrow('unavailable');
  });

  test('warehouse archive guards residual value and draft documents', async () => {
    const s = await scenario('Warehouse guard');
    const branch = await createWarehouse({ ...s, operationId: 'guard-create', name: 'Guard branch' });
    const now = new Date().toISOString();
    await inWriteTransaction(tx => tx.runAsync('INSERT INTO stock_balances (business_id,catalog_item_id,warehouse_id,quantity_milli,inventory_value_minor,updated_at) VALUES (?,?,?,0,1,?)', s.businessId, s.catalogItemId, branch.id, now));
    await expect(archiveWarehouse({ ...s, operationId: 'guard-value', warehouseId: branch.id })).rejects.toThrow('inventory value');
    await inWriteTransaction(async tx => {
      await tx.runAsync('UPDATE stock_balances SET inventory_value_minor=0 WHERE business_id=? AND warehouse_id=?', s.businessId, branch.id);
      await tx.runAsync("INSERT INTO operations (id,business_id,operation_type,state,created_at) VALUES ('warehouse-draft-operation',?,'invoice.draft','started',?)", s.businessId, now);
      await tx.runAsync("INSERT INTO invoices (id,business_id,customer_id,warehouse_id,operation_id,currency_code,transaction_date,state,created_at,updated_at) VALUES ('warehouse-draft',?,?,?,'warehouse-draft-operation','PKR','2026-12-04','draft',?,?)", s.businessId, s.customerId, branch.id, now, now);
    });
    await expect(archiveWarehouse({ ...s, operationId: 'guard-draft', warehouseId: branch.id })).rejects.toThrow('draft documents');
  });

  test('service archive/restore preserves invoice snapshots and validates category and SKU on restore', async () => {
    const s = await scenario('Service archive');
    const categoryId = await createOrUpdateCategory(s.businessId, { name: 'Archive services', kind: 'service' });
    const item = { ...s.item, categoryId, sku: 'ARCHIVE-SERVICE', barcode: 'ARCHIVE-BARCODE', imageUri: 'file:///retained-image.png' };
    const id = await createOrUpdateCatalogItem(s.businessId, item);
    const invoice = await postInvoice({ ...s, operationId: 'catalog-history-invoice', items: [{ catalogItemId: id, quantityMilli: 1000, unitPriceMinor: 120 }] });
    await archiveCatalogItem(s.businessId, id, 'catalog-archive-retry');
    expect(await archiveCatalogItem(s.businessId, id, 'catalog-archive-retry')).toBe(id);
    expect((await loadDataset(s.business)).services.some(row => row.id === id)).toBe(false);
    expect((await listCatalogMasters(s.businessId)).items.find(row => row.id === id).archivedAt).toBeTruthy();
    expect((await inReadTransaction(tx => tx.getFirstAsync('SELECT catalog_item_id,unit_price_minor FROM invoice_items WHERE invoice_id=?', invoice.id)))).toEqual({ catalog_item_id: id, unit_price_minor: 120 });
    await archiveCategory(s.businessId, categoryId);
    await expect(restoreCatalogItem(s.businessId, id)).rejects.toThrow('Restore the matching category');
    await restoreCategory(s.businessId, categoryId);
    const collision = await createOrUpdateCatalogItem(s.businessId, { ...item, name: 'Replacement service' });
    await expect(restoreCatalogItem(s.businessId, id)).rejects.toThrow('SKU or barcode');
    await archiveCatalogItem(s.businessId, collision);
    await restoreCatalogItem(s.businessId, id, 'catalog-restore-retry');
    await restoreCatalogItem(s.businessId, id, 'catalog-restore-retry');
    expect((await loadDataset(s.business)).services.some(row => row.id === id)).toBe(true);
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT image_uri FROM catalog_items WHERE business_id=? AND id=?', s.businessId, id))).toEqual({ image_uri: 'file:///retained-image.png' });
  });

  test('product archive guards balance and movement stock then preserves sold-out history', async () => {
    const s = await scenario('Product archive');
    const warehouseId = (await listManagedWarehouses(s.businessId))[0].id;
    const productId = await createOrUpdateCatalogItem(s.businessId, { itemType: 'product', name: 'Archived product', unitId: s.unitId });
    const supplierId = await createOrUpdateParty(s.businessId, 'supplier', { name: 'Archive stock supplier' });
    await postPurchase({ ...s, operationId: 'catalog-stock-receipt', supplierId, items: [{ catalogItemId: productId, quantityMilli: 1000, unitCostMinor: 100 }] });
    await expect(archiveCatalogItem(s.businessId, productId)).rejects.toThrow('all stock');
    await inWriteTransaction(tx => tx.runAsync('UPDATE stock_balances SET quantity_milli=0,inventory_value_minor=0 WHERE business_id=? AND catalog_item_id=?', s.businessId, productId));
    await expect(archiveCatalogItem(s.businessId, productId)).rejects.toThrow('all stock');
    await inWriteTransaction(tx => tx.runAsync('UPDATE stock_balances SET quantity_milli=1000,inventory_value_minor=100 WHERE business_id=? AND catalog_item_id=?', s.businessId, productId));
    await postInvoice({ ...s, operationId: 'catalog-stock-sale', items: [{ catalogItemId: productId, quantityMilli: 1000, unitPriceMinor: 200 }] });
    await archiveCatalogItem(s.businessId, productId);
    expect((await loadDataset(s.business)).products.some(row => row.id === productId)).toBe(false);
    expect((await inReadTransaction(tx => tx.getFirstAsync('SELECT COUNT(*) AS count FROM stock_movements WHERE business_id=? AND catalog_item_id=? AND warehouse_id=?', s.businessId, productId, warehouseId))).count).toBe(2);
    await restoreCatalogItem(s.businessId, productId);
    expect((await loadDataset(s.business)).products.some(row => row.id === productId)).toBe(true);
  });

  test('catalog archive blocks active quotations and residual stock value', async () => {
    const s = await scenario('Catalog archive guards');
    await saveQuotation({ ...s, operationId: 'catalog-active-quote', validUntil: '2026-12-31', items: [{ catalogItemId: s.catalogItemId, quantityMilli: 1000, unitPriceMinor: 100 }] });
    await expect(archiveCatalogItem(s.businessId, s.catalogItemId)).rejects.toThrow('active quotations');
    const id = await createOrUpdateCatalogItem(s.businessId, { itemType: 'product', name: 'Residual value', unitId: s.unitId });
    const warehouseId = (await listManagedWarehouses(s.businessId))[0].id;
    await inWriteTransaction(tx => tx.runAsync('INSERT INTO stock_balances (business_id,catalog_item_id,warehouse_id,quantity_milli,inventory_value_minor,updated_at) VALUES (?,?,?,0,1,?)', s.businessId, id, warehouseId, new Date().toISOString()));
    await expect(archiveCatalogItem(s.businessId, id)).rejects.toThrow('inventory value');
  });

  test('catalog archive blocks draft lines and stock cannot cancel between warehouses', async () => {
    const s = await scenario('Catalog per warehouse guards');
    const first = (await listManagedWarehouses(s.businessId))[0];
    const second = await createWarehouse({ ...s, operationId: 'catalog-other-warehouse', name: 'Other warehouse' });
    const itemId = await createOrUpdateCatalogItem(s.businessId, { itemType: 'product', name: 'Offset stock', unitId: s.unitId });
    const now = new Date().toISOString();
    await inWriteTransaction(async tx => {
      await tx.runAsync('INSERT INTO stock_balances (business_id,catalog_item_id,warehouse_id,quantity_milli,inventory_value_minor,updated_at) VALUES (?,?,?,1000,0,?),(?,?,?,-1000,0,?)', s.businessId, itemId, first.id, now, s.businessId, itemId, second.id, now);
    });
    await expect(archiveCatalogItem(s.businessId, itemId)).rejects.toThrow('all stock');
    await inWriteTransaction(async tx => {
      await tx.runAsync('UPDATE stock_balances SET quantity_milli=0 WHERE business_id=? AND catalog_item_id=?', s.businessId, itemId);
      await tx.runAsync("INSERT INTO operations (id,business_id,operation_type,state,created_at) VALUES ('catalog-draft-op',?,'invoice.draft','started',?)", s.businessId, now);
      await tx.runAsync("INSERT INTO invoices (id,business_id,customer_id,warehouse_id,operation_id,currency_code,transaction_date,state,created_at,updated_at) VALUES ('catalog-draft',?,?,?,'catalog-draft-op','PKR','2026-12-04','draft',?,?)", s.businessId, s.customerId, first.id, now, now);
      await tx.runAsync("INSERT INTO invoice_items (id,business_id,invoice_id,catalog_item_id,item_type,description_snapshot,quantity_milli,unit_price_minor,gross_minor,total_minor) VALUES ('catalog-draft-line',?,'catalog-draft',?,'product','Offset stock',1000,100,100,100)", s.businessId, itemId);
    });
    await expect(archiveCatalogItem(s.businessId, itemId)).rejects.toThrow('draft documents');
  });

  test('category management locks used kinds, guards archive and reserves archived names', async () => {
    const s = await scenario('Category management');
    const id = await createOrUpdateCategory(s.businessId, { name: 'New category', kind: 'product' }, undefined, 'category-create-retry');
    expect(await createOrUpdateCategory(s.businessId, { name: 'New category', kind: 'product' }, undefined, 'category-create-retry')).toBe(id);
    await createOrUpdateCategory(s.businessId, { name: 'New services', kind: 'service' }, id);
    const itemId = await createOrUpdateCatalogItem(s.businessId, { ...s.item, categoryId: id });
    await expect(createOrUpdateCategory(s.businessId, { name: 'Changed', kind: 'product' }, id)).rejects.toThrow('used category cannot change kind');
    await expect(archiveCategory(s.businessId, id)).rejects.toThrow('Reassign active records');
    await archiveCatalogItem(s.businessId, itemId);
    await archiveCategory(s.businessId, id);
    await expect(createOrUpdateCategory(s.businessId, { name: 'NEW SERVICES', kind: 'service' })).rejects.toThrow('possibly archived');
    await restoreCategory(s.businessId, id);
    await expect(createOrUpdateCategory(s.businessId, { name: 'Changed', kind: 'product' }, id)).rejects.toThrow('used category cannot change kind');
    await createOrUpdateCategory(s.businessId, { name: 'Renamed services', kind: 'service' }, id);
    expect((await listCatalogMasters(s.businessId)).categories.find(row => row.id === id)).toMatchObject({ name: 'Renamed services', kind: 'service', archivedAt: null });
    await expect(createOrUpdateCategory(s.businessId, { name: ' ', kind: 'product' })).rejects.toThrow('category name');
  });

  test('unit create/edit persists and used abbreviations are protected including archived items', async () => {
    const s = await scenario('Unit management');
    const id = await createOrUpdateUnit(s.businessId, { name: 'Consultation', shortName: 'consult' }, undefined, 'unit-create-retry');
    expect(await createOrUpdateUnit(s.businessId, { name: 'Consultation', shortName: 'consult' }, undefined, 'unit-create-retry')).toBe(id);
    await createOrUpdateUnit(s.businessId, { name: 'Consultation hour', shortName: 'c-hr' }, id);
    const itemId = await createOrUpdateCatalogItem(s.businessId, { ...s.item, unitId: id });
    await archiveCatalogItem(s.businessId, itemId);
    await expect(createOrUpdateUnit(s.businessId, { name: 'Changed', shortName: 'other' }, id)).rejects.toThrow('used unit cannot change abbreviation');
    await createOrUpdateUnit(s.businessId, { name: 'Consulting hour', shortName: 'c-hr' }, id);
    expect((await listCatalogMasters(s.businessId)).units.find(row => row.id === id)).toMatchObject({ name: 'Consulting hour', shortName: 'c-hr' });
    await expect(createOrUpdateUnit(s.businessId, { name: 'Another', shortName: 'C-HR' })).rejects.toThrow('already exists');
    await expect(createOrUpdateUnit(s.businessId, { name: '', shortName: '' })).rejects.toThrow('required');
  });

  test('catalog/category/unit management rejects foreign business targets', async () => {
    const s = await scenario('Master scope');
    const other = await scenario('Master scope other');
    await expect(archiveCatalogItem(other.businessId, s.catalogItemId)).rejects.toThrow('unavailable');
    await archiveCatalogItem(s.businessId, s.catalogItemId);
    await expect(restoreCatalogItem(other.businessId, s.catalogItemId)).rejects.toThrow('unavailable');
    await expect(archiveCategory(other.businessId, s.categoryId)).rejects.toThrow('unavailable');
    await expect(restoreCategory(other.businessId, s.categoryId)).rejects.toThrow('unavailable');
    await expect(createOrUpdateCategory(other.businessId, { name: 'Foreign', kind: 'service' }, s.categoryId)).rejects.toThrow('unavailable');
    await expect(createOrUpdateUnit(other.businessId, { name: 'Foreign', shortName: 'foreign' }, s.unitId)).rejects.toThrow('unavailable');
  });

  test('service editing retains stable identity, other catalog fields and posted snapshots', async () => {
    const s = await scenario('Service edit');
    const id = await createOrUpdateCatalogItem(s.businessId, { ...s.item, sku: 'EDIT-SERVICE', barcode: 'SERVICE-BARCODE', purchasePriceMinor: 70, wholesalePriceMinor: 110, minimumPriceMinor: 90, taxRateBps: 500, imageUri: 'file:///service-image.png', description: 'Original service' });
    const invoice = await postInvoice({ ...s, operationId: 'before-service-edit', items: [{ catalogItemId: id, quantityMilli: 1000, unitPriceMinor: 200 }] });
    const before = await getCatalogEditorItem(s.businessId, id);
    const changed = { ...before, name: 'Edited service', description: 'Revised description', retailPriceMinor: 300, taxRateBps: 1250 };
    expect(await createOrUpdateCatalogItem(s.businessId, changed, id, 'service-edit-retry')).toBe(id);
    expect(await createOrUpdateCatalogItem(s.businessId, changed, id, 'service-edit-retry')).toBe(id);
    expect(await getCatalogEditorItem(s.businessId, id)).toMatchObject({ ...changed, tracksInventory: false, barcode: 'SERVICE-BARCODE', purchasePriceMinor: 70, wholesalePriceMinor: 110, minimumPriceMinor: 90, imageUri: 'file:///service-image.png' });
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT description_snapshot,unit_price_minor,tax_rate_bps FROM invoice_items WHERE invoice_id=?', invoice.id))).toEqual({ description_snapshot: before.name, unit_price_minor: 200, tax_rate_bps: 500 });
    const other = await scenario('Foreign editor');
    expect(await getCatalogEditorItem(other.businessId, id)).toBeNull();
    await archiveCatalogItem(s.businessId, id);
    expect(await getCatalogEditorItem(s.businessId, id)).toBeNull();
    await expect(createOrUpdateCatalogItem(s.businessId, changed, id)).rejects.toThrow('unavailable');
  });

  test('customer and supplier categories persist, preserve omitted values and reject incompatible references', async () => {
    const s = await scenario('Contact categories');
    const customerCategory = await createOrUpdateCategory(s.businessId, { name: 'Trade customers', kind: 'customer' });
    const supplierCategory = await createOrUpdateCategory(s.businessId, { name: 'Local suppliers', kind: 'supplier' });
    const customerId = await createOrUpdateParty(s.businessId, 'customer', { name: 'Categorized customer', categoryId: customerCategory });
    const supplierId = await createOrUpdateParty(s.businessId, 'supplier', { name: 'Categorized supplier', categoryId: supplierCategory });
    await createOrUpdateParty(s.businessId, 'customer', { name: 'Renamed customer' }, customerId);
    expect((await listManagedParties(s.businessId, 'customer')).find(row => row.id === customerId).categoryId).toBe(customerCategory);
    expect((await listManagedParties(s.businessId, 'supplier')).find(row => row.id === supplierId).categoryId).toBe(supplierCategory);
    await expect(archiveCategory(s.businessId, customerCategory)).rejects.toThrow('Reassign active records');
    await expect(createOrUpdateCategory(s.businessId, { name: 'Wrong kind', kind: 'service' }, supplierCategory)).rejects.toThrow('used category');
    await expect(createOrUpdateParty(s.businessId, 'customer', { name: 'Invalid', categoryId: supplierCategory })).rejects.toThrow('contact type');
    await expect(assignPartyCategory(s.businessId, 'supplier', supplierId, customerCategory)).rejects.toThrow('contact type');
    const other = await scenario('Foreign category assignment');
    await expect(assignPartyCategory(other.businessId, 'customer', s.customerId, customerCategory)).rejects.toThrow('contact type');
    await assignPartyCategory(s.businessId, 'customer', customerId, null, 'clear-contact-category');
    await assignPartyCategory(s.businessId, 'customer', customerId, null, 'clear-contact-category');
    await archiveCategory(s.businessId, customerCategory);
    await expect(assignPartyCategory(s.businessId, 'customer', customerId, customerCategory)).rejects.toThrow('unavailable');
    await createOrUpdateParty(s.businessId, 'supplier', { name: 'Cleared supplier', categoryId: null }, supplierId);
    expect((await listManagedParties(s.businessId, 'supplier')).find(row => row.id === supplierId).categoryId).toBeNull();
  });

  test('expense categories use the current schema and block archive while posted expenses reference them', async () => {
    const s = await scenario('Expense categories');
    const categoryId = await createOrUpdateCategory(s.businessId, { name: 'Office running', kind: 'expense' });
    const { postExpense } = require('@/services/expenseService');
    const result = await postExpense({ ...s, operationId: 'categorized-expense', categoryId, amountMinor: 100, title: 'Office supplies' });
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT category_id FROM expenses WHERE id=?', result.id))).toEqual({ category_id: categoryId });
    await expect(archiveCategory(s.businessId, categoryId)).rejects.toThrow('Reassign active records');
    await expect(createOrUpdateCategory(s.businessId, { name: 'Changed kind', kind: 'product' }, categoryId)).rejects.toThrow('used category');
  });

  test('payment, tax and numbering preferences persist atomically and affect new payments', async () => {
    const s = await scenario('Document preferences');
    const before = await getDocumentPreferences(s.businessId);
    const prefixes = Object.fromEntries(before.sequences.map(row => [row.documentType, row.documentType === 'invoice' ? ' BILL ' : row.documentType === 'payment' ? 'RCPT' : row.prefix]));
    const input = { defaultPaymentMethod: 'jazzcash', defaultTaxRateBps: 1750, prefixes };
    await saveDocumentPreferences(s.businessId, input, 'preferences-retry');
    await saveDocumentPreferences(s.businessId, input, 'preferences-retry');
    const after = await getDocumentPreferences(s.businessId);
    expect(after).toMatchObject({ defaultPaymentMethod: 'jazzcash', defaultTaxRateBps: 1750 });
    expect(after.sequences.find(row => row.documentType === 'invoice')).toMatchObject({ prefix: 'BILL', nextNumber: 1 });
    expect((await listBusinesses()).find(row => row.id === s.businessId)).toMatchObject({ invoicePrefix: 'BILL', defaultTaxRateBps: 1750 });
    const payment = await postPayment({ ...s, operationId: 'preferred-payment', direction: 'in', partyId: s.customerId, amountMinor: 100 });
    expect(payment.number).toBe('RCPT-000001');
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT payment_method FROM payments WHERE id=?', payment.id))).toEqual({ payment_method: 'jazzcash' });
    const override = await postPayment({ ...s, operationId: 'explicit-payment-method', direction: 'in', partyId: s.customerId, amountMinor: 100, method: 'bank' });
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT payment_method FROM payments WHERE id=?', override.id))).toEqual({ payment_method: 'bank' });
    await expect(saveDocumentPreferences(s.businessId, { ...input, defaultTaxRateBps: 10001 })).rejects.toThrow('Tax');
    await expect(saveDocumentPreferences(s.businessId, { ...input, defaultPaymentMethod: 'custom' })).rejects.toThrow('supported payment');
    await expect(saveDocumentPreferences(s.businessId, { ...input, prefixes: { invoice: 'CHANGED', missing: 'FAIL' } })).rejects.toThrow('numbering is unavailable');
    expect((await getDocumentPreferences(s.businessId)).sequences.find(row => row.documentType === 'invoice').prefix).toBe('BILL');
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT payment_method,payment_number FROM payments WHERE id=?', payment.id))).toEqual({ payment_method: 'jazzcash', payment_number: 'RCPT-000001' });
  });

  test('variant migration contract creates stable catalog children with isolated stock and history', async () => {
    // Until the lead registers schema v6, exercise the exact supplied migration
    // contract here. Once registered, production initialization provides it.
    await inWriteTransaction(async tx => {
      expect(await tx.getFirstAsync("SELECT name FROM sqlite_master WHERE type='table' AND name='catalog_variant_links'")).not.toBeNull();
    });
    const s = await scenario('Variant stock');
    const parentId = await createOrUpdateCatalogItem(s.businessId, { itemType: 'product', name: 'Shirt', unitId: s.unitId, categoryId: s.productCategoryId });
    const input = { label: 'Blue / Large', sku: 'SHIRT-BL', barcode: 'BAR-BL', purchasePriceMinor: 100, retailPriceMinor: 200 };
    const childId = await createProductVariant(s.businessId, parentId, input, 'variant-retry');
    expect(await createProductVariant(s.businessId, parentId, input, 'variant-retry')).toBe(childId);
    const siblingId = await createProductVariant(s.businessId, parentId, { ...input, label: 'Red / Small', sku: 'SHIRT-RS', barcode: 'BAR-RS' });
    expect(childId).not.toBe(parentId); expect(childId).not.toBe(siblingId);
    expect((await loadDataset(s.business)).products.filter(row => [parentId, childId, siblingId].includes(row.id))).toHaveLength(3);
    const supplierId = await createOrUpdateParty(s.businessId, 'supplier', { name: 'Variant supplier' });
    await postPurchase({ ...s, operationId: 'variant-receipt', supplierId, items: [{ catalogItemId: childId, quantityMilli: 2000, unitCostMinor: 100 }] });
    await postInvoice({ ...s, operationId: 'variant-sale', items: [{ catalogItemId: childId, quantityMilli: 1000, unitPriceMinor: 200 }] });
    const variants = await listProductVariants(s.businessId, parentId);
    expect(variants.variants.find(row => row.id === childId)).toMatchObject({ parentId, label: input.label, quantityMilli: 1000 });
    expect(variants.variants.find(row => row.id === siblingId).quantityMilli).toBe(0);
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT catalog_item_id FROM stock_balances WHERE business_id=? AND catalog_item_id=?', s.businessId, parentId))).toBeNull();
    await expect(archiveCatalogItem(s.businessId, childId)).rejects.toThrow('all stock');
    await expect(createProductVariant(s.businessId, parentId, { ...input, sku: 'DUPLICATE' })).rejects.toThrow('already has a variant');
    await expect(createProductVariant(s.businessId, childId, { ...input, label: 'Nested', sku: 'NESTED' })).rejects.toThrow('own child variants');
    const parent = await getCatalogEditorItem(s.businessId, parentId);
    await expect(createOrUpdateCatalogItem(s.businessId, { ...parent, unitId: s.otherUnitId }, parentId)).rejects.toThrow('variant links');
    const other = await scenario('Foreign variant');
    await expect(createProductVariant(other.businessId, parentId, { ...input, sku: 'FOREIGN' })).rejects.toThrow('unavailable');
    expect((await listProductVariants(other.businessId, parentId)).variants).toHaveLength(0);
    await postInvoice({ ...s, operationId: 'variant-sold-out', items: [{ catalogItemId: childId, quantityMilli: 1000, unitPriceMinor: 200 }] });
    await archiveCatalogItem(s.businessId, childId);
    expect((await listProductVariants(s.businessId, parentId)).variants.find(row => row.id === childId).archivedAt).toBeTruthy();
    await restoreCatalogItem(s.businessId, childId);
    expect((await listProductVariants(s.businessId, parentId)).variants.find(row => row.id === childId)).toMatchObject({ id: childId, parentId, archivedAt: null });
  });
});
