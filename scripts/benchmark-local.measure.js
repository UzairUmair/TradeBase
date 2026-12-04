import { afterAll, expect, jest, test } from '@jest/globals';

// Only native transport/UUID/file delivery are adapted. Production migrations,
// SQL, transaction queue, services and selectors run without modifications.
jest.mock('expo-sqlite', () => {
  const { DatabaseSync, backup } = jest.requireActual('node:sqlite');
  const fs = jest.requireActual('node:fs');
  const path = jest.requireActual('node:path');
  const os = jest.requireActual('node:os');
  const parent = path.join(os.tmpdir(), 'opencode');
  if (!fs.existsSync(parent)) throw new Error('Create the approved temporary opencode directory before benchmarking.');
  const directory = fs.mkdtempSync(path.join(parent, 'tradebase-performance-'));
  let sequence = 0;
  let current;
  const adapters = [];
  function adapter(file) {
    let native = new DatabaseSync(file);
    const db = {
      get native() { return native; },
      file,
      execAsync: async sql => native.exec(sql),
      runAsync: async (sql, ...params) => native.prepare(sql).run(...params),
      getFirstAsync: async (sql, ...params) => native.prepare(sql).get(...params) ?? null,
      getAllAsync: async (sql, ...params) => native.prepare(sql).all(...params),
      closeAsync: async () => { if (native.isOpen) native.close(); },
      reopen: () => { native = new DatabaseSync(file); },
      withTransactionAsync: async work => {
        native.exec('BEGIN');
        try { await work(); native.exec('COMMIT'); }
        catch (error) { native.exec('ROLLBACK'); throw error; }
      },
      serializeAsync: async () => {
        const snapshot = path.join(directory, `serialized-${++sequence}.db`);
        await backup(native, snapshot);
        try { return new Uint8Array(fs.readFileSync(snapshot)); }
        finally { fs.unlinkSync(snapshot); }
      },
    };
    adapters.push(db);
    return db;
  }
  return {
    openDatabaseAsync: async () => { current ??= adapter(path.join(directory, 'workspace.db')); return current; },
    deserializeDatabaseAsync: async bytes => {
      const file = path.join(directory, `candidate-${++sequence}.db`);
      fs.writeFileSync(file, bytes);
      return adapter(file);
    },
    backupDatabaseAsync: async ({ sourceDatabase, destDatabase }) => {
      await destDatabase.closeAsync();
      try { await backup(sourceDatabase.native, destDatabase.file); }
      finally { destDatabase.reopen(); }
    },
    __cleanup: () => {
      for (const db of adapters) if (db.native.isOpen) db.native.close();
      fs.rmSync(directory, { recursive: true });
    },
  };
});
jest.mock('expo-crypto', () => ({ randomUUID: () => jest.requireActual('node:crypto').randomUUID() }));
jest.mock('@/services/fileTransport', () => ({ retainRecoverySnapshot: async () => { throw new Error('Restore/file delivery is outside this benchmark.'); } }));

const { performance } = require('node:perf_hooks');
const { Buffer } = require('node:buffer');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { getDatabase, inReadTransaction, CURRENT_SCHEMA_VERSION } = require('@/database/client');
const { checkDatabaseIntegrity } = require('@/database/integrity');
const { createBusiness, listBusinesses } = require('@/services/businessService');
const { createOrUpdateParty } = require('@/services/masterDataService');
const { previewImport, commitImport } = require('@/services/dataTransferService');
const { postPurchase } = require('@/services/purchaseService');
const { postInvoice } = require('@/services/invoiceService');
const { postPayment } = require('@/services/paymentService');
const { getFinancialReport } = require('@/services/reportService');
const { loadDataset, loadDatasets } = require('@/repositories/localDatasetRepository');
const { createBackup, previewBackup, MAX_BACKUP_BYTES } = require('@/services/backupService');
const { globalSearch } = require('@/mock/selectors');
const { writeCsv } = require('@/utils/csv');

afterAll(() => require('expo-sqlite').__cleanup());

// Deliberately copied from WorkspaceScreen's local search expression; this is
// a JS computation microbenchmark, not a React render or an exported service.
function workspaceSearchExpression(data, query) {
  return [
    ...data.customers.map(c => ({ id: c.id, title: c.name, kind: 'Customer', route: `/customers/${c.id}` })),
    ...data.products.map(p => ({ id: p.id, title: p.name, kind: 'Product', route: `/products/${p.id}` })),
    ...data.invoices.map(i => ({ id: i.id, title: i.number, kind: 'Invoice', route: `/invoices/${i.id}` })),
  ].filter(r => query.trim() && r.title.toLowerCase().includes(query.toLowerCase()));
}

test('explicit local SQLite performance measurement', async () => {
  const rows = Number(process.env.TRADEBASE_BENCHMARK_ROWS ?? 1000);
  if (!Number.isSafeInteger(rows) || rows < 1 || rows > 1000) throw new Error('TRADEBASE_BENCHMARK_ROWS must be between 1 and 1000.');
  const metrics = [];
  async function measure(name, samples, work) {
    const values = [];
    let result;
    for (let i = 0; i < samples; i++) {
      const started = performance.now();
      result = await work(i);
      values.push(performance.now() - started);
    }
    const sorted = [...values].sort((a, b) => a - b);
    metrics.push({ name, samples, firstMs: values[0], minMs: sorted[0], medianMs: sorted[Math.floor(sorted.length / 2)], maxMs: sorted.at(-1), valuesMs: values });
    console.log(`${name}: ${values.map(value => value.toFixed(2)).join(', ')} ms`);
    return result;
  }
  const memory = () => {
    const { rss, heapUsed, heapTotal, external, arrayBuffers } = process.memoryUsage();
    return { rss, heapUsed, heapTotal, external, arrayBuffers };
  };
  const memoryBefore = memory();
  await measure('initialize_empty_database', 1, () => getDatabase());
  const settings = await inReadTransaction(async db => ({
    sqlite: await db.getFirstAsync('SELECT sqlite_version() AS version'),
    journalMode: await db.getFirstAsync('PRAGMA journal_mode'),
    synchronous: await db.getFirstAsync('PRAGMA synchronous'),
    pageSize: await db.getFirstAsync('PRAGMA page_size'),
  }));
  const businesses = [];
  for (let b = 0; b < 2; b++) {
    const business = await measure(`business_${b + 1}_create`, 1, () => createBusiness({ name: `Synthetic performance ${b + 1}`, currencyCode: 'PKR', invoicePrefix: `B${b + 1}` }));
    businesses.push(business);
    const base = { businessId: business.id, transactionDate: '2026-01-01' };
    const customersCsv = writeCsv([['name', 'phone', 'credit_limit'], ...Array.from({ length: rows }, (_, i) => [`Customer ${String(i).padStart(4, '0')}`, `0300${String(i).padStart(7, '0')}`, '1000000.00'])]);
    const productsCsv = writeCsv([['name', 'sku', 'unit', 'purchase_price', 'retail_price', 'tracks_inventory'], ...Array.from({ length: rows }, (_, i) => [`Product ${String(i).padStart(4, '0')}`, `SKU-${String(i).padStart(4, '0')}`, 'ea', '50.00', '100.00', 'true'])]);
    for (const [kind, text] of [['customers', customersCsv], ['products', productsCsv]]) {
      const preview = await measure(`business_${b + 1}_csv_${kind}_preview`, 3, () => previewImport(business.id, kind, text));
      expect(preview).toMatchObject({ count: rows, errors: [] });
      const imported = await measure(`business_${b + 1}_csv_${kind}_commit`, 1, () => commitImport({ ...base, operationId: `benchmark-import-${b}-${kind}`, kind, text }));
      expect(imported.count).toBe(rows);
    }
    const supplierId = await createOrUpdateParty(business.id, 'supplier', { name: 'Benchmark supplier' });
    const refs = await inReadTransaction(async db => ({
      customers: await db.getAllAsync('SELECT id FROM customers WHERE business_id=? ORDER BY name', business.id),
      products: await db.getAllAsync('SELECT id FROM catalog_items WHERE business_id=? ORDER BY name', business.id),
      cash: await db.getFirstAsync('SELECT id FROM financial_accounts WHERE business_id=? AND is_default=1', business.id),
    }));
    await measure(`business_${b + 1}_purchase_stock_batches`, 1, async () => {
      for (let offset = 0; offset < rows; offset += 100) {
        await postPurchase({ ...base, supplierId, operationId: `benchmark-purchase-${b}-${offset}`, items: refs.products.slice(offset, offset + 100).map(product => ({ catalogItemId: product.id, quantityMilli: 2000, unitCostMinor: 5000 })) });
      }
    });
    const invoiceTimes = []; const paymentTimes = [];
    await measure(`business_${b + 1}_invoice_and_payment_history`, 1, async () => {
      for (let i = 0; i < rows; i++) {
        const transactionDate = `2026-02-${String(1 + Math.floor(i / Math.ceil(rows / 28))).padStart(2, '0')}`;
        const startedInvoice = performance.now();
        const invoice = await postInvoice({ ...base, transactionDate, operationId: `benchmark-invoice-${b}-${i}`, customerId: refs.customers[i].id, items: [{ catalogItemId: refs.products[i].id, quantityMilli: 1000, unitPriceMinor: 10000 }] });
        invoiceTimes.push(performance.now() - startedInvoice);
        const startedPayment = performance.now();
        await postPayment({ ...base, transactionDate, operationId: `benchmark-payment-${b}-${i}`, direction: 'in', partyId: refs.customers[i].id, financialAccountId: refs.cash.id, amountMinor: 5000, allocations: [{ documentId: invoice.id, amountMinor: 5000 }] });
        paymentTimes.push(performance.now() - startedPayment);
        if ((i + 1) % 250 === 0) console.log(`Business ${b + 1}: ${i + 1}/${rows} invoice/payment pairs posted`);
      }
    });
    for (const [name, values] of [['invoice_post', invoiceTimes], ['payment_post', paymentTimes]]) {
      const sorted = [...values].sort((a, b) => a - b);
      metrics.push({ name: `business_${b + 1}_${name}`, samples: values.length, firstMs: values[0], minMs: sorted[0], medianMs: sorted[Math.floor(sorted.length / 2)], maxMs: sorted.at(-1), totalMs: values.reduce((sum, value) => sum + value, 0) });
    }
  }
  const counts = await inReadTransaction(async db => {
    const result = {};
    for (const table of ['businesses', 'customers', 'catalog_items', 'invoices', 'invoice_items', 'payments', 'payment_allocations', 'purchases', 'purchase_items', 'journal_entries', 'journal_lines', 'stock_movements', 'stock_balances', 'operations', 'audit_logs']) {
      result[table] = (await db.getFirstAsync(`SELECT COUNT(*) AS count FROM ${table}`)).count;
    }
    return result;
  });
  expect(counts.customers).toBe(rows * 2);
  expect(counts.catalog_items).toBe(rows * 2);
  expect(counts.invoices).toBe(rows * 2);
  expect(counts.payments).toBe(rows * 2);
  const health = await measure('workspace_integrity', 3, () => inReadTransaction(checkDatabaseIntegrity));
  expect(health).toMatchObject({ ok: true, issues: [] });

  const datasets = await measure('load_all_business_datasets_first', 1, () => loadDatasets(businesses));
  await measure('load_all_business_datasets_repeat', 5, () => loadDatasets(businesses));
  const single = await measure('load_one_business_dataset_repeat', 5, () => loadDataset(businesses[0]));
  expect(Object.keys(datasets)).toHaveLength(2);
  for (const business of businesses) {
    const dataset = datasets[business.id];
    expect(dataset.customers).toHaveLength(rows);
    expect(dataset.products).toHaveLength(rows);
    expect(dataset.invoices).toHaveLength(rows);
    expect(dataset.payments).toHaveLength(rows);
    expect(dataset.invoices.every(invoice => dataset.customers.some(customer => customer.id === invoice.customerId))).toBe(true);
  }
  const financial = await measure('financial_report_first', 1, () => getFinancialReport(businesses[0].id, '2026-01-01', '2026-12-31'));
  await measure('financial_report_repeat', 5, () => getFinancialReport(businesses[0].id, '2026-01-01', '2026-12-31'));
  expect(financial.revenueMinor).toBe(rows * 10000);
  expect(financial.profitMinor).toBe(rows * 5000);
  expect(financial.closingCashMinor).toBe(rows * 5000);
  expect(financial.inventoryValueMinor).toBe(rows * 5000);
  expect(financial.debitMinor).toBe(financial.creditMinor);
  expect(financial.assetsMinor).toBe(financial.liabilitiesMinor + financial.equityMinor);
  expect(financial.stocks).toHaveLength(rows);

  // First globalSearch call on this dataset. Dataset loading already computes
  // notifications and warms some underlying selector caches.
  const firstSearch = await measure('global_search_first_broad_customer', 1, () => globalSearch(single, 'customer'));
  expect(firstSearch.find(group => group.kind === 'customers').total).toBe(rows);
  for (const [name, query] of [['broad_customer', 'customer'], ['broad_product', 'product'], ['sku', 'SKU-0000'], ['no_match', 'not-present-in-workspace']]) {
    await measure(`global_search_repeat_${name}`, 10, () => globalSearch(single, query));
    await measure(`workspace_screen_expression_${name}`, 10, () => workspaceSearchExpression(single, query));
  }
  const bytes = await measure('create_backup_including_validation', 3, () => createBackup());
  expect(bytes.length).toBeLessThanOrEqual(MAX_BACKUP_BYTES);
  const preview = await measure('backup_validation_preview', 3, () => previewBackup(bytes));
  expect(preview.businesses).toHaveLength(2);
  expect(await listBusinesses()).toHaveLength(2);
  const datasetJsonBytes = Buffer.byteLength(JSON.stringify(datasets));
  const artifact = {
    measuredAt: new Date().toISOString(),
    environment: { node: process.version, platform: os.platform(), release: os.release(), arch: os.arch(), cpu: os.cpus()[0].model.trim(), logicalCpus: os.cpus().length, totalMemoryBytes: os.totalmem(), ...settings, schemaVersion: CURRENT_SCHEMA_VERSION },
    workload: { businesses: 2, customersPerBusiness: rows, productsPerBusiness: rows, invoicesPerBusiness: rows, paymentsPerBusiness: rows, invoiceLines: 1, purchaseBatchLines: 100, quantityPurchasedMilliPerProduct: 2000, quantitySoldMilliPerProduct: 1000, unitCostMinor: 5000, unitSaleMinor: 10000, receiptMinor: 5000 },
    counts, backupBytes: bytes.length, backupLimitBytes: MAX_BACKUP_BYTES, datasetJsonBytes,
    memoryBefore, memoryAfter: memory(), metrics,
    validation: { integrityOk: health.ok, businessIsolation: true, expectedFinancialTotals: true, backupPreviewBusinesses: preview.businesses.length },
  };
  const destination = process.env.TRADEBASE_BENCHMARK_OUTPUT;
  if (destination) {
    const output = path.resolve(destination);
    fs.writeFileSync(output, `${JSON.stringify(artifact, null, 2)}\n`, { flag: 'wx' });
    console.log(`Measurement artifact written: ${output}`);
  } else console.log(JSON.stringify(artifact, null, 2));
});
