import { afterAll, beforeAll, describe, expect, jest, test } from '@jest/globals';

// Exercise production services and migrations against real SQLite. Only the
// Expo transport is adapted; SQL, rollback, constraints and posting code are real.
jest.mock('expo-sqlite', () => {
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const fs = jest.requireActual('node:fs');
  const path = jest.requireActual('node:path');
  const temp = jest.requireActual('node:os').tmpdir();
  const parent = fs.existsSync(path.join(temp, 'opencode')) ? path.join(temp, 'opencode') : temp;
  const directory = fs.mkdtempSync(path.join(parent, 'tradebase-posting-'));
  const file = path.join(directory, 'test.db');
  let native = new DatabaseSync(file);
  const db = {
    execAsync: async (sql) => { native.exec(sql); },
    runAsync: async (sql, ...params) => native.prepare(sql).run(...params),
    getFirstAsync: async (sql, ...params) => native.prepare(sql).get(...params) ?? null,
    getAllAsync: async (sql, ...params) => native.prepare(sql).all(...params),
    closeAsync: async () => native.close(),
    withTransactionAsync: async (work) => {
      native.exec('BEGIN');
      try {
        await work();
        native.exec('COMMIT');
      } catch (error) {
        native.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return {
    openDatabaseAsync: async () => db,
    __reopenForTest: () => {
      native.close(); native = new DatabaseSync(file);
      native.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
    },
    __cleanupForTest: () => { native.close(); fs.rmSync(directory, { recursive: true }); },
  };
});
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => jest.requireActual('node:crypto').randomUUID()), CryptoDigestAlgorithm: { SHA256: 'sha256' }, digestStringAsync: async (_, text) => jest.requireActual('node:crypto').createHash('sha256').update(text).digest('hex') }));

const { createBusiness, getActiveBusinessId, listBusinesses, switchBusiness, updateBusiness } = require('@/services/businessService');
const { recordOwnerContribution } = require('@/services/capitalService');
const { reverseJournal } = require('@/services/journalService');
const { getDatabase, inReadTransaction, inWriteTransaction } = require('@/database/client');
const { checkDatabaseIntegrity } = require('@/database/integrity');
const { createOrUpdateCatalogItem, createOrUpdateParty } = require('@/services/masterDataService');
const { loadDataset } = require('@/repositories/localDatasetRepository');
const { postPurchase } = require('@/services/purchaseService');
const { postInvoice } = require('@/services/invoiceService');
const { allocatePayment, postPayment } = require('@/services/paymentService');
const { postExpense } = require('@/services/expenseService');
const { postSalesReturn } = require('@/services/salesReturnService');
const { postPurchaseReturn } = require('@/services/purchaseReturnService');
const { purchaseReturnLineCostMigration } = require('@/database/purchaseReturnLineCostMigration');
const { postRefund } = require('@/services/refundService');
const { getFinancialReport } = require('@/services/reportService');
const { stockOf, purchaseTotals, customerSummary, customerLedger, supplierLedger, accountBalance, invoiceTotals } = require('@/mock/selectors');
const { saveQuotation, convertQuotation } = require('@/services/quotationService');
const { createFinancialAccount, postAccountTransfer, postOwnerAdjustment } = require('@/services/accountService');
const { priceDocumentEntry } = require('@/domain/money/documentEntry');
const { mergeCatalogSelection } = require('@/domain/money/catalogSelection');
const { postStockChange } = require('@/services/stockService');
const { createWarehouse } = require('@/services/warehouseService');
const { markNotificationsRead } = require('@/services/notificationService');
const { loadPreferences, savePreferences } = require('@/services/preferenceService');
const { dashboardSnapshot, periodMetrics, timeSeries } = require('@/mock/selectors');
const { commitImport, previewImport, exportRecords } = require('@/services/dataTransferService');
const { parseCsv, writeCsv } = require('@/utils/csv');
const { businessDocument, tableDocument } = require('@/services/documentBuilder');
const { localInvoicePrintModel, readInvoiceTemplates, saveInvoiceTemplate } = require('@/services/invoiceExportData');
const { postOpeningBalance } = require('@/services/openingBalanceService');

async function scenario(name) {
  const business = await createBusiness({ name });
  const customerId = await createOrUpdateParty(business.id, 'customer', { name: `${name} customer` });
  const supplierId = await createOrUpdateParty(business.id, 'supplier', { name: `${name} supplier` });
  const refs = await inReadTransaction(async (db) => ({
    unitId: (await db.getFirstAsync('SELECT id FROM units WHERE business_id=? LIMIT 1', business.id)).id,
    cashId: (await db.getFirstAsync('SELECT id FROM financial_accounts WHERE business_id=? AND is_default=1', business.id)).id,
  }));
  const productId = await createOrUpdateCatalogItem(business.id, { itemType: 'product', name: `${name} product`, unitId: refs.unitId, tracksInventory: true });
  return { business, customerId, supplierId, productId, ...refs, businessId: business.id, transactionDate: '2026-12-03' };
}

describe('persistent accounting service integration', () => {
  let first;
  let second;
  let cashId;
  beforeAll(async () => {
    first = await createBusiness({ name: 'First business' });
    second = await createBusiness({ name: 'Second business' });
    cashId = await inReadTransaction(async (db) => (await db.getFirstAsync(
      'SELECT id FROM financial_accounts WHERE business_id=?', first.id,
    )).id);
  });
  afterAll(() => require('expo-sqlite').__cleanupForTest());

  test('initial release consolidates entry lines and retains sales-return credit without refunds', async () => {
    const s = await scenario('Initial release essential scope');
    const base = { businessId: s.businessId, transactionDate: s.transactionDate };
    const buy = { catalogItemId: s.productId, quantityMilli: 10_000, unitPriceMinor: 8_000 };
    const purchaseItems = mergeCatalogSelection([buy], { ...buy, quantityMilli: 5_000 });
    const purchase = await postPurchase({ ...base, operationId: 'essential-purchase', supplierId: s.supplierId, items: purchaseItems.map(item => ({ ...item, unitCostMinor: item.unitPriceMinor })) });
    const sell = { catalogItemId: s.productId, quantityMilli: 2_000, unitPriceMinor: 12_000 };
    const saleItems = mergeCatalogSelection([sell], { ...sell, quantityMilli: 3_000 });
    const invoice = await postInvoice({ ...base, operationId: 'essential-invoice', customerId: s.customerId, items: saleItems });
    const rows = await inReadTransaction(async db => ({
      purchase: await db.getAllAsync('SELECT id,quantity_milli AS quantity FROM purchase_items WHERE business_id=? AND purchase_id=?', s.businessId, purchase.id),
      invoice: await db.getAllAsync('SELECT id,quantity_milli AS quantity FROM invoice_items WHERE business_id=? AND invoice_id=?', s.businessId, invoice.id),
    }));
    expect(rows.purchase).toHaveLength(1); expect(rows.purchase[0].quantity).toBe(15_000);
    expect(rows.invoice).toHaveLength(1); expect(rows.invoice[0].quantity).toBe(5_000);
    // The first return reduces the unpaid amount; the second creates customer credit.
    await postSalesReturn({ ...base, operationId: 'essential-unpaid-return', invoiceId: invoice.id, items: [{ invoiceItemId: rows.invoice[0].id, quantityMilli: 1_000, restock: true }] });
    await postPayment({ ...base, operationId: 'essential-receipt', direction: 'in', partyId: s.customerId, financialAccountId: s.cashId, amountMinor: 48_000, allocations: [{ documentId: invoice.id, amountMinor: 48_000 }] });
    await postSalesReturn({ ...base, operationId: 'essential-paid-return', invoiceId: invoice.id, items: [{ invoiceItemId: rows.invoice[0].id, quantityMilli: 1_000, restock: true }] });
    const verify = async () => {
      const report = await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31');
      const balance = key => report.trialBalance.find(row => row.key === key).balanceMinor;
      expect(balance('cash')).toBe(48_000); expect(balance('accounts_receivable')).toBe(0);
      expect(balance('customer_advances')).toBe(-12_000); expect(balance('accounts_payable')).toBe(-120_000);
      expect(report).toMatchObject({ revenueMinor: 36_000, profitMinor: 12_000, inventoryValueMinor: 96_000 });
      expect(report.stocks[0].quantityMilli).toBe(12_000);
      expect(report.debitMinor).toBe(report.creditMinor);
      expect(report.assetsMinor).toBe(report.liabilitiesMinor + report.equityMinor);
      const dataset = await loadDataset(s.business);
      expect(dataset.payments.some(payment => payment.kind === 'refund')).toBe(false);
      expect(dataset.returns.every(row => row.type === 'sale')).toBe(true);
      return report;
    };
    const before = await verify(); require('expo-sqlite').__reopenForTest(); expect(await verify()).toEqual(before);
  });

  test('required Phase 2C financial acceptance survives close and reopen', async () => {
    const s = await scenario('Phase 2C exact acceptance');
    const base = { businessId: s.businessId, transactionDate: s.transactionDate };
    await recordOwnerContribution({ ...base, operationId: '2c-capital', financialAccountId: s.cashId, amountMinor: 10_000_000 });
    const purchase = await postPurchase({ ...base, operationId: '2c-purchase', supplierId: s.supplierId, items: [{ catalogItemId: s.productId, quantityMilli: 100_000, unitCostMinor: 80_000 }] });
    const invoice = await postInvoice({ ...base, operationId: '2c-invoice', customerId: s.customerId, items: [{ catalogItemId: s.productId, quantityMilli: 10_000, unitPriceMinor: 120_000 }] });
    for (const [index, amountMinor] of [500_000, 700_000].entries()) await postPayment({ ...base, operationId: `2c-receipt-${index}`, direction: 'in', partyId: s.customerId, financialAccountId: s.cashId, amountMinor, allocations: [{ documentId: invoice.id, amountMinor }] });
    await postPayment({ ...base, operationId: '2c-supplier-payment', direction: 'out', partyId: s.supplierId, financialAccountId: s.cashId, amountMinor: 2_000_000, allocations: [{ documentId: purchase.id, amountMinor: 2_000_000 }] });
    await postExpense({ ...base, operationId: '2c-expense', title: 'Operating rent', expenseAccountKey: 'rent', financialAccountId: s.cashId, amountMinor: 150_000 });
    const firstReport = await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31');
    expect(firstReport).toMatchObject({
      revenueMinor: 1_200_000, expenseMinor: 950_000, profitMinor: 250_000,
      closingCashMinor: 9_050_000, inventoryValueMinor: 7_200_000,
      assetsMinor: 16_250_000, liabilitiesMinor: 6_000_000, equityMinor: 10_250_000,
    });
    expect(firstReport.debitMinor).toBe(firstReport.creditMinor);
    const beforeReturn = await loadDataset(s.business);
    const period = { from: '2026-12-01', to: '2026-12-31' };
    const dashboard = dashboardSnapshot(beforeReturn, 'custom', period);
    expect(dashboard.metrics.current).toMatchObject({
      sales: 12_000, cogs: 8_000, grossProfit: 4_000, expenses: 1_500, netProfit: 2_500, cashReceived: 12_000,
    });
    expect(dashboard).toMatchObject({ receivables: 0, payables: 60_000 });
    expect(stockOf(beforeReturn, s.productId)).toBe(90);
    expect(customerLedger(beforeReturn, s.customerId).at(-1)?.balance).toBe(0);
    expect(supplierLedger(beforeReturn, s.supplierId).at(-1)?.balance).toBe(60_000);
    const line = await inReadTransaction(db => db.getFirstAsync('SELECT id FROM invoice_items WHERE business_id=? AND invoice_id=?', s.businessId, invoice.id));
    await postSalesReturn({ ...base, operationId: '2c-return', invoiceId: invoice.id, items: [{ invoiceItemId: line.id, quantityMilli: 2_000, restock: true }] });
    await postRefund({ ...base, operationId: '2c-refund', partyType: 'customer', partyId: s.customerId, financialAccountId: s.cashId, amountMinor: 240_000 });
    const verify = async () => {
      const r = await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31');
      const balance = key => r.trialBalance.find(a => a.key === key).balanceMinor;
      expect(balance('cash')).toBe(8_810_000);
      expect(balance('accounts_receivable')).toBe(0);
      expect(balance('customer_advances')).toBe(0);
      expect(balance('accounts_payable')).toBe(-6_000_000);
      expect(balance('inventory')).toBe(7_360_000);
      expect(balance('cost_of_goods_sold')).toBe(640_000);
      expect(r).toMatchObject({ revenueMinor: 960_000, expenseMinor: 790_000, profitMinor: 170_000, assetsMinor: 16_170_000, liabilitiesMinor: 6_000_000, equityMinor: 10_170_000, inventoryValueMinor: 7_360_000, closingCashMinor: 8_810_000 });
      expect(r.stocks[0].quantityMilli).toBe(92_000);
      expect(r.debitMinor).toBe(r.creditMinor);
      expect(r.assetsMinor).toBe(r.liabilitiesMinor + r.equityMinor);
      const d = await loadDataset(s.business);
      expect(stockOf(d, s.productId)).toBe(92);
      expect(accountBalance(d, s.cashId)).toBe(88_100);
      expect(customerSummary(d, s.customerId).outstanding).toBe(0);
      expect(await inReadTransaction(db => checkDatabaseIntegrity(db))).toMatchObject({ ok: true, issues: [] });
      return r;
    };
    const before = await verify();
    require('expo-sqlite').__reopenForTest();
    expect(await verify()).toEqual(before);
  });

  test('opening setup classifies party advances and stock without revenue; retries do not duplicate', async () => {
    const s = await scenario('Opening setup');
    const base = { businessId: s.businessId, transactionDate: '2026-01-01', reason: 'Verified prior books' };
    const receivable = { ...base, operationId: 'opening-customer', entityType: 'customer', entityId: s.customerId, amountMinor: 50_000 };
    expect(await postOpeningBalance(receivable)).toEqual(await postOpeningBalance(receivable));
    await expect(postOpeningBalance({ ...receivable, operationId: 'opening-duplicate' })).rejects.toThrow('already has an opening');
    const advanceCustomer = await createOrUpdateParty(s.businessId, 'customer', { name: 'Advance customer' });
    const advanceSupplier = await createOrUpdateParty(s.businessId, 'supplier', { name: 'Advance supplier' });
    await postOpeningBalance({ ...base, operationId: 'opening-customer-advance', entityType: 'customer', entityId: advanceCustomer, amountMinor: -2_000 });
    await postOpeningBalance({ ...base, operationId: 'opening-supplier', entityType: 'supplier', entityId: s.supplierId, amountMinor: 40_000 });
    await postOpeningBalance({ ...base, operationId: 'opening-supplier-advance', entityType: 'supplier', entityId: advanceSupplier, amountMinor: -3_000 });
    await postOpeningBalance({ ...base, operationId: 'opening-cash', entityType: 'account', entityId: s.cashId, amountMinor: 100_000 });
    await postOpeningBalance({ ...base, operationId: 'opening-stock', entityType: 'inventory', entityId: s.productId, quantityMilli: 5_000, unitCostMinor: 1_000, amountMinor: 5_000 });
    const report = await getFinancialReport(s.businessId, '2026-01-01', '2026-12-31');
    const balance = key => report.trialBalance.find(a => a.key === key).balanceMinor;
    expect(balance('accounts_receivable')).toBe(50_000);
    expect(balance('accounts_payable')).toBe(-40_000);
    expect(balance('customer_advances')).toBe(-2_000);
    expect(balance('supplier_advances')).toBe(3_000);
    expect(balance('inventory')).toBe(5_000);
    expect(report.profitMinor).toBe(0);
    expect(report.assetsMinor).toBe(report.liabilitiesMinor + report.equityMinor);
    await expect(postOpeningBalance({ ...base, operationId: 'opening-cross', entityType: 'customer', entityId: s.customerId, businessId: second.id, amountMinor: 100 })).rejects.toThrow('unavailable');
    expect(await inReadTransaction(db => db.getFirstAsync('SELECT id FROM operations WHERE id=?', 'opening-cross'))).toBeNull();
    require('expo-sqlite').__reopenForTest();
    expect(await getFinancialReport(s.businessId, '2026-01-01', '2026-12-31')).toEqual(report);
  });

  test('opening setup handles zero and rejects ambiguous history without partial entries', async () => {
    const s = await scenario('Opening history safeguards');
    const base = { businessId: s.businessId, transactionDate: '2026-01-01', reason: 'Opening records checked' };
    const zero = await postOpeningBalance({ ...base, operationId: 'opening-zero', entityType: 'supplier', entityId: s.supplierId, amountMinor: 0 });
    expect(zero.journalId).toBeNull();
    await recordOwnerContribution({ ...base, operationId: 'opening-existing-capital', financialAccountId: s.cashId, amountMinor: 500 });
    await expect(postOpeningBalance({ ...base, operationId: 'opening-existing-cash', entityType: 'account', entityId: s.cashId, amountMinor: 500 })).rejects.toThrow('already has accounting history');
    await expect(postOpeningBalance({ ...base, operationId: 'opening-bad-value', entityType: 'inventory', entityId: s.productId, quantityMilli: 1000, unitCostMinor: 100, amountMinor: 101 })).rejects.toThrow('must equal');
    const db = await getDatabase();
    await db.execAsync("CREATE TRIGGER fail_opening BEFORE INSERT ON opening_balances WHEN NEW.operation_id='opening-rollback' BEGIN SELECT RAISE(ABORT,'forced opening failure'); END");
    await expect(postOpeningBalance({ ...base, operationId: 'opening-rollback', entityType: 'customer', entityId: s.customerId, amountMinor: 100 })).rejects.toThrow('forced opening failure');
    await db.execAsync('DROP TRIGGER fail_opening');
    await inReadTransaction(async tx => {
      expect(await tx.getFirstAsync("SELECT id FROM operations WHERE id IN ('opening-existing-cash','opening-bad-value','opening-rollback')")).toBeNull();
      expect(await tx.getFirstAsync("SELECT id FROM journal_entries WHERE operation_id='opening-rollback'")).toBeNull();
    });
    expect(await postOpeningBalance({ ...base, operationId: 'opening-rollback', entityType: 'customer', entityId: s.customerId, amountMinor: 100 })).toMatchObject({ totalMinor: 100 });
  });

  test('business bootstrap persists defaults and operation/audit atomically', async () => {
    await inReadTransaction(async (db) => {
      expect((await db.getFirstAsync('SELECT COUNT(*) AS n FROM chart_of_accounts WHERE business_id=?', first.id)).n).toBe(27);
      expect((await db.getFirstAsync('SELECT COUNT(*) AS n FROM warehouses WHERE business_id=?', first.id)).n).toBe(1);
      expect((await db.getFirstAsync('SELECT state FROM operations WHERE business_id=?', first.id)).state).toBe('completed');
      expect((await db.getFirstAsync('SELECT COUNT(*) AS n FROM audit_logs WHERE business_id=?', first.id)).n).toBe(1);
    });
  });

  test('posts capital once under concurrent retries and reverses it exactly once', async () => {
    const input = { businessId: first.id, operationId: 'capital-one', financialAccountId: cashId, amountMinor: 100_000, transactionDate: '2026-12-01' };
    const [a, b] = await Promise.all([recordOwnerContribution(input), recordOwnerContribution(input)]);
    expect(a).toEqual(b);
    expect(a.entryNumber).toBe('JE-000001');
    const reversalInput = { businessId: first.id, operationId: 'reverse-one', journalId: a.id, transactionDate: '2026-12-02', reason: 'Correct mistaken contribution' };
    const reversed = await reverseJournal(reversalInput);
    expect(await reverseJournal(reversalInput)).toEqual(reversed);
    await expect(reverseJournal({ ...reversalInput, operationId: 'reverse-again' })).rejects.toThrow('already been reversed');
    await inReadTransaction(async (db) => {
      expect((await db.getFirstAsync('SELECT COUNT(*) AS n FROM journal_entries WHERE business_id=?', first.id)).n).toBe(2);
      const balances = await db.getAllAsync(
        `SELECT account_id,SUM(debit_minor-credit_minor) AS balance FROM journal_lines WHERE business_id=? GROUP BY account_id`, first.id,
      );
      expect(balances.every((row) => row.balance === 0)).toBe(true);
      expect((await db.getFirstAsync('SELECT next_number AS n FROM document_sequences WHERE business_id=? AND document_type=?', first.id, 'journal')).n).toBe(3);
      expect((await db.getFirstAsync('SELECT COUNT(*) AS n FROM operations WHERE id=?', 'reverse-again')).n).toBe(0);
      expect((await checkDatabaseIntegrity(db)).ok).toBe(true);
    });
  });

  test('cross-business account and invalid date roll back operation and sequence', async () => {
    await expect(recordOwnerContribution({ businessId: second.id, operationId: 'cross-party', financialAccountId: cashId, amountMinor: 100, transactionDate: '2026-12-01' })).rejects.toThrow('unavailable');
    await expect(recordOwnerContribution({ businessId: first.id, operationId: 'bad-date', financialAccountId: cashId, amountMinor: 100, transactionDate: '2026-02-30' })).rejects.toThrow('valid transaction date');
    await inReadTransaction(async (db) => {
      expect((await db.getFirstAsync('SELECT COUNT(*) AS n FROM operations WHERE id IN (?,?)', 'cross-party', 'bad-date')).n).toBe(0);
      expect((await db.getFirstAsync('SELECT next_number AS n FROM document_sequences WHERE business_id=? AND document_type=?', second.id, 'journal')).n).toBe(1);
    });
  });

  test('customer, supplier and catalog master records persist and stay business-scoped', async () => {
    const customerId = await createOrUpdateParty(first.id, 'customer', {
      name: 'Ayesha Traders', phone: '+92-300-1234567', email: 'ayesha@example.test', creditLimitMinor: 250_000, creditDays: 21,
    });
    const supplierId = await createOrUpdateParty(first.id, 'supplier', {
      name: 'North Star Supply', paymentTermsDays: 30, email: '',
    });
    const refs = await inReadTransaction(async (db) => ({
      unitId: (await db.getFirstAsync('SELECT id FROM units WHERE business_id=? LIMIT 1', first.id)).id,
      categoryId: (await db.getFirstAsync("SELECT id FROM categories WHERE business_id=? AND kind='product' LIMIT 1", first.id)).id,
    }));
    const productId = await createOrUpdateCatalogItem(first.id, {
      itemType: 'product', name: 'Desk Lamp', sku: 'LAMP-01', unitId: refs.unitId, categoryId: refs.categoryId,
      purchasePriceMinor: 12_500, retailPriceMinor: 19_900, wholesalePriceMinor: 17_500,
      lowStockMilli: 2_000, tracksInventory: true,
    });

    const firstDataset = await loadDataset(first);
    const secondDataset = await loadDataset(second);
    expect(firstDataset.customers.find((row) => row.id === customerId)).toMatchObject({ name: 'Ayesha Traders', creditLimit: 2500, creditDays: 21 });
    expect(firstDataset.suppliers.find((row) => row.id === supplierId)).toMatchObject({ name: 'North Star Supply', paymentTermsDays: 30 });
    expect(firstDataset.products.find((row) => row.id === productId)).toMatchObject({ name: 'Desk Lamp', purchasePrice: 125, retailPrice: 199, lowStockThreshold: 2 });
    expect(secondDataset.customers).toHaveLength(0);
    expect(secondDataset.products).toHaveLength(0);
    await expect(createOrUpdateCatalogItem(second.id, {
      itemType: 'product', name: 'Foreign unit', unitId: refs.unitId,
    })).rejects.toThrow('unit is unavailable');

    await createOrUpdateParty(first.id, 'customer', { name: 'Ayesha Traders', phone: '03000000000', creditLimitMinor: 250_000, creditDays: 21 }, customerId);
    expect((await loadDataset(first)).customers.find((row) => row.id === customerId)?.phone).toBe('03000000000');

    await updateBusiness(first.id, { name: 'First business updated', invoicePrefix: 'sale', phone: '03001234567' });
    expect((await listBusinesses()).find((row) => row.id === first.id)).toMatchObject({ name: 'First business updated', invoicePrefix: 'SALE' });
    await switchBusiness(first.id);
    expect(await getActiveBusinessId()).toBe(first.id);
  });

  test('purchase receipt persists stock, payable, journal and idempotent result', async () => {
    const supplierId = await createOrUpdateParty(first.id, 'supplier', { name: 'Purchase integration supplier' });
    const { unitId, categoryId, warehouseId } = await inReadTransaction(async (db) => ({
      unitId: (await db.getFirstAsync('SELECT id FROM units WHERE business_id=? LIMIT 1', first.id)).id,
      categoryId: (await db.getFirstAsync("SELECT id FROM categories WHERE business_id=? AND kind='product' LIMIT 1", first.id)).id,
      warehouseId: (await db.getFirstAsync('SELECT id FROM warehouses WHERE business_id=? AND is_default=1', first.id)).id,
    }));
    const productId = await createOrUpdateCatalogItem(first.id, {
      itemType: 'product', name: 'Receipt test product', sku: 'RECEIPT-1', unitId, categoryId, tracksInventory: true,
    });
    const input = {
      businessId: first.id, operationId: 'purchase-receipt-one', supplierId, warehouseId,
      transactionDate: '2026-12-01', dueDate: '2026-12-31', supplierBillNo: 'BILL-7',
      items: [{ catalogItemId: productId, quantityMilli: 2_500, unitCostMinor: 10_000 }],
    };
    const posted = await postPurchase(input);
    expect(await postPurchase(input)).toEqual(posted);
    expect(posted).toMatchObject({ number: 'PUR-000001', totalMinor: 25_000 });
    await inReadTransaction(async (db) => {
      expect(await db.getFirstAsync('SELECT state,total_minor AS total FROM purchases WHERE business_id=? AND id=?', first.id, posted.id)).toEqual({ state: 'finalized', total: 25_000 });
      expect(await db.getFirstAsync('SELECT quantity_milli AS quantity,inventory_value_minor AS value FROM stock_balances WHERE business_id=? AND catalog_item_id=? AND warehouse_id=?', first.id, productId, warehouseId)).toEqual({ quantity: 2_500, value: 25_000 });
      expect((await db.getFirstAsync('SELECT COUNT(*) AS count FROM stock_movements WHERE business_id=? AND source_id=?', first.id, posted.id)).count).toBe(1);
      expect((await db.getFirstAsync('SELECT COUNT(*) AS count FROM journal_entries WHERE business_id=? AND source_id=? AND state=\'posted\'', first.id, posted.id)).count).toBe(1);
      expect((await db.getFirstAsync('SELECT SUM(debit_minor) AS debit,SUM(credit_minor) AS credit FROM journal_lines WHERE business_id=? AND journal_entry_id=?', first.id, posted.journalId))).toEqual({ debit: 25_000, credit: 25_000 });
      expect((await db.getFirstAsync('SELECT state FROM operations WHERE business_id=? AND id=?', first.id, input.operationId)).state).toBe('completed');
      expect((await db.getFirstAsync('SELECT next_number AS next FROM document_sequences WHERE business_id=? AND document_type=\'purchase\'', first.id)).next).toBe(2);
    });
    const loaded = await loadDataset(first);
    expect(loaded.purchases.find((row) => row.id === posted.id)).toMatchObject({ number: 'PUR-000001', state: 'final' });
    expect(loaded.products.find((row) => row.id === productId)?.openingStock).toBe(2.5);
    expect(stockOf(loaded, productId)).toBe(2.5);
    expect(purchaseTotals(loaded.purchases.find((row) => row.id === posted.id)).total).toBe(250);
    await expect(postPurchase({ ...input, businessId: second.id, operationId: 'purchase-cross-business' })).rejects.toThrow('Supplier is unavailable');
  });

  test('six posted transactions reconcile journals, stock, cash, receivables and profit', async () => {
    // Representative scenario: capital, stock purchase, credit sale, receipt,
    // paid expense, partial sales return. Exact original acceptance values were
    // not recorded in the repository, so this fixture names every assumption.
    const business = await createBusiness({ name: 'Six transaction integration' });
    const customerId = await createOrUpdateParty(business.id, 'customer', { name: 'Scenario customer' });
    const supplierId = await createOrUpdateParty(business.id, 'supplier', { name: 'Scenario supplier' });
    const refs = await inReadTransaction(async (db) => ({
      unitId: (await db.getFirstAsync('SELECT id FROM units WHERE business_id=? LIMIT 1', business.id)).id,
      warehouseId: (await db.getFirstAsync('SELECT id FROM warehouses WHERE business_id=? AND is_default=1', business.id)).id,
      cashId: (await db.getFirstAsync('SELECT id FROM financial_accounts WHERE business_id=? AND is_default=1', business.id)).id,
    }));
    const productId = await createOrUpdateCatalogItem(business.id, { itemType: 'product', name: 'Scenario product', unitId: refs.unitId, sku: 'SCENARIO', tracksInventory: true });
    const base = { businessId: business.id, transactionDate: '2026-12-03' };
    await recordOwnerContribution({ ...base, operationId: 'scenario-capital', financialAccountId: refs.cashId, amountMinor: 100_000 });
    await postPurchase({ ...base, operationId: 'scenario-purchase', supplierId, items: [{ catalogItemId: productId, quantityMilli: 10_000, unitCostMinor: 5_000 }] });
    const invoice = await postInvoice({ ...base, operationId: 'scenario-invoice', customerId, items: [{ catalogItemId: productId, quantityMilli: 4_000, unitPriceMinor: 10_000 }] });
    expect(invoice).toMatchObject({ number: 'INV-000001', totalMinor: 40_000, costMinor: 20_000 });
    const receipt = { ...base, operationId: 'scenario-receipt', direction: 'in', partyId: customerId, financialAccountId: refs.cashId, amountMinor: 25_000, allocations: [{ documentId: invoice.id, amountMinor: 25_000 }] };
    expect(await postPayment(receipt)).toEqual(await postPayment(receipt));
    await postExpense({ ...base, operationId: 'scenario-expense', title: 'Scenario rent', expenseAccountKey: 'rent', financialAccountId: refs.cashId, amountMinor: 5_000 });
    const invoiceItem = await inReadTransaction((db) => db.getFirstAsync('SELECT id FROM invoice_items WHERE business_id=? AND invoice_id=?', business.id, invoice.id));
    const returnInput = { ...base, operationId: 'scenario-return', invoiceId: invoice.id, items: [{ invoiceItemId: invoiceItem.id, quantityMilli: 1_000, restock: true }] };
    expect(await postSalesReturn(returnInput)).toEqual(await postSalesReturn(returnInput));
    const report = await getFinancialReport(business.id, '2026-12-01', '2026-12-31');
    const balance = (key) => report.trialBalance.find((row) => row.key === key).balanceMinor;
    expect(report.debitMinor).toBe(report.creditMinor);
    expect(balance('cash')).toBe(120_000);
    expect(balance('accounts_receivable')).toBe(5_000);
    expect(balance('accounts_payable')).toBe(-50_000);
    expect(balance('inventory')).toBe(35_000);
    expect(report.inventoryValueMinor).toBe(35_000);
    expect(report.stocks).toEqual([{ productId, warehouseId: refs.warehouseId, quantityMilli: 7_000, valueMinor: 35_000 }]);
    expect(report.revenueMinor).toBe(30_000);
    expect(report.expenseMinor).toBe(20_000);
    expect(report.profitMinor).toBe(10_000);
    expect(report.assetsMinor).toBe(160_000);
    expect(report.liabilitiesMinor).toBe(50_000);
    expect(report.equityMinor).toBe(110_000);
    expect(report.assetsMinor).toBe(report.liabilitiesMinor + report.equityMinor);
    const exportedDataset = await loadDataset(business);
    const exportedInvoice = businessDocument(exportedDataset, 'invoice', invoice.id);
    expect(exportedInvoice.name).toBe('INV-000001.pdf');
    expect(exportedInvoice.html).toContain('PKR 400.00');
    expect(exportedInvoice.html).toContain('PKR 50.00');
    const invoiceForExport = exportedDataset.invoices.find(row => row.id === invoice.id);
    const operationCount = () => inReadTransaction(db => db.getFirstAsync('SELECT COUNT(*) AS count FROM operations WHERE business_id=?', business.id));
    const beforeExport = await operationCount();
    const presentation = await localInvoicePrintModel(exportedDataset, invoiceForExport, 'en', value => value);
    expect(presentation).toMatchObject({
      number: 'INV-000001', currency: 'PKR', total: 400, paid: 250, balance: 50,
      lines: [{ name: 'Scenario product', quantity: 4, price: 100, amount: 400 }],
    });
    const other = await createBusiness({ name: 'Separate design settings' });
    await saveInvoiceTemplate(business.id, null, 'corporate_blue');
    await saveInvoiceTemplate(business.id, invoice.id, 'urdu_english');
    await saveInvoiceTemplate(other.id, null, 'olive_compact');
    expect(await readInvoiceTemplates(business.id, invoice.id)).toMatchObject({ businessDefault: 'corporate_blue', override: 'urdu_english' });
    expect(await readInvoiceTemplates(other.id, invoice.id)).toMatchObject({ businessDefault: 'olive_compact', override: null });
    await saveInvoiceTemplate(business.id, invoice.id, null);
    expect(await readInvoiceTemplates(business.id, invoice.id)).toMatchObject({ businessDefault: 'corporate_blue', override: null });
    expect(await operationCount()).toEqual(beforeExport);
    await inReadTransaction(async (db) => {
      expect((await db.getFirstAsync("SELECT COUNT(*) AS n FROM journal_entries WHERE business_id=? AND state='posted'", business.id)).n).toBe(6);
      expect((await db.getFirstAsync('SELECT SUM(quantity_delta_milli) AS qty,SUM(value_delta_minor) AS value FROM stock_movements WHERE business_id=? AND catalog_item_id=?', business.id, productId))).toEqual({ qty: 7_000, value: 35_000 });
      expect((await checkDatabaseIntegrity(db)).ok).toBe(true);
    });
    await expect(postInvoice({ ...base, operationId: 'scenario-oversell', customerId, items: [{ catalogItemId: productId, quantityMilli: 8_000, unitPriceMinor: 10_000 }] })).rejects.toThrow('exceeds available stock');
    await expect(postPayment({ ...receipt, operationId: 'scenario-overpayment', amountMinor: 6_000, allocations: [{ documentId: invoice.id, amountMinor: 6_000 }] })).rejects.toThrow('outstanding document balance');
    await expect(postSalesReturn({ ...returnInput, operationId: 'scenario-overreturn', items: [{ invoiceItemId: invoiceItem.id, quantityMilli: 4_000, restock: true }] })).rejects.toThrow('unreturned quantity');
    expect(await getFinancialReport(business.id, '2026-12-01', '2026-12-31')).toEqual(report);
    const before = await getFinancialReport(business.id, '2026-12-01', '2026-12-02');
    expect(before.assetsMinor).toBe(0);
    expect(before.inventoryValueMinor).toBe(0);
  });

  test('queued reads wait for a failed write and never expose its unfinished row', async () => {
    let entered;
    let release;
    const started = new Promise((resolve) => { entered = resolve; });
    const held = new Promise((resolve) => { release = resolve; });
    const write = inWriteTransaction(async (db) => {
      await db.runAsync("INSERT INTO app_settings (key,value_json,updated_at) VALUES ('unfinished','true','now')");
      entered();
      await held;
      throw new Error('Forced failure');
    });
    await started;
    const read = inReadTransaction((db) => db.getFirstAsync("SELECT key FROM app_settings WHERE key='unfinished'"));
    release();
    await expect(write).rejects.toThrow('Forced failure');
    expect(await read).toBeNull();
    expect(await getDatabase()).toBeTruthy();
  });

  test('fractional quote snapshots convert once and match the posting preview', async () => {
    const s = await scenario('Quotation');
    await postPurchase({ ...s, operationId: 'quote-stock', items: [{ catalogItemId: s.productId, quantityMilli: 3_000, unitCostMinor: 101 }] });
    const serviceId = await createOrUpdateCatalogItem(s.businessId, { itemType: 'service', name: 'Consultation', unitId: s.unitId, tracksInventory: false });
    const priced = priceDocumentEntry({ items: [{ refId: s.productId, qty: 1.25, unitPrice: 2.99, discountPct: 3.33 }, { refId: serviceId, qty: 0.333, unitPrice: 9.99, discountPct: 0 }], discount: '12.34', tax: '7.50' });
    const quoteInput = { ...s, operationId: 'quote-save', validUntil: '2026-12-31', items: priced.items, invoiceDiscountMinor: priced.invoiceDiscountMinor };
    const quote = await saveQuotation(quoteInput);
    expect(await saveQuotation(quoteInput)).toEqual(quote);
    expect(quote.totalMinor).toBe(priced.totals.totalMinor);
    const before = await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31');
    expect(before.revenueMinor).toBe(0);
    expect(invoiceTotals((await loadDataset(s.business)).quotations[0]).total).toBe(quote.totalMinor / 100);
    const conversion = { ...s, operationId: 'quote-conversion', quotationId: quote.id };
    const invoice = await convertQuotation(conversion);
    expect(await convertQuotation(conversion)).toEqual(invoice);
    expect(invoice.totalMinor).toBe(quote.totalMinor);
    await expect(convertQuotation({ ...conversion, operationId: 'quote-conversion-again' })).rejects.toThrow('unconverted');
    const dataset = await loadDataset(s.business);
    expect(dataset.quotations[0]).toMatchObject({ status: 'converted', convertedInvoiceId: invoice.id });
    expect(dataset.invoices).toHaveLength(1);
    expect(invoiceTotals(dataset.invoices[0]).total).toBe(priced.totals.totalMinor / 100);
    expect(stockOf(dataset, s.productId)).toBe(1.75);
    expect((await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31')).debitMinor).toBeGreaterThan(before.debitMinor);
  });

  test('POS settlement failure rolls back the sale, stock issue and both numbering sequences', async () => {
    const s = await scenario('POS');
    await postPurchase({ ...s, operationId: 'pos-stock', items: [{ catalogItemId: s.productId, quantityMilli: 3_000, unitCostMinor: 101 }] });
    const before = await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31');
    const input = { ...s, operationId: 'pos-sale', customerId: null, cashAccountId: cashId, items: [{ catalogItemId: s.productId, quantityMilli: 1_000, unitPriceMinor: 299 }] };
    await expect(postInvoice(input)).rejects.toThrow('unavailable');
    expect(await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31')).toEqual(before);
    const fixed = { ...input, cashAccountId: s.cashId };
    const [a, b] = await Promise.all([postInvoice(fixed), postInvoice(fixed)]);
    expect(a).toEqual(b);
    expect(a.number).toBe('INV-000001');
    const dataset = await loadDataset(s.business);
    expect(dataset.payments).toHaveLength(1);
    expect(dataset.payments[0]).toMatchObject({ id: a.paymentId, number: 'PAY-000001', partyId: null, amount: 2.99 });
    expect(stockOf(dataset, s.productId)).toBe(2);
    expect(accountBalance(dataset, s.cashId)).toBe(2.99);
    const after = await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31');
    expect(after.trialBalance.find(row => row.key === 'accounts_receivable').balanceMinor).toBe(0);
    expect(after.profitMinor).toBe(198);
  });

  test('later allocations reclassify advances without moving cash again', async () => {
    const s = await scenario('Advance');
    const receipt = await postPayment({ ...s, operationId: 'advance-receipt', direction: 'in', partyId: s.customerId, financialAccountId: s.cashId, amountMinor: 2000 });
    await postPurchase({ ...s, operationId: 'advance-stock', items: [{ catalogItemId: s.productId, quantityMilli: 2_000, unitCostMinor: 500 }] });
    const invoice = await postInvoice({ ...s, operationId: 'advance-invoice', items: [{ catalogItemId: s.productId, quantityMilli: 1_000, unitPriceMinor: 1500 }] });
    const allocation = { ...s, operationId: 'advance-allocate', paymentId: receipt.id, allocations: [{ documentId: invoice.id, amountMinor: 1500 }] };
    expect(await allocatePayment(allocation)).toEqual(await allocatePayment(allocation));
    const dataset = await loadDataset(s.business);
    expect(accountBalance(dataset, s.cashId)).toBe(20);
    expect(customerSummary(dataset, s.customerId)).toMatchObject({ outstanding: 0, advanceCredit: 5 });
    expect(dataset.payments[0].allocations).toEqual([{ docId: invoice.id, amount: 15 }]);
    await expect(allocatePayment({ ...allocation, operationId: 'advance-too-much', allocations: [{ documentId: invoice.id, amountMinor: 501 }] })).rejects.toThrow('unallocated');
    await expect(allocatePayment({ ...allocation, operationId: 'advance-wrong-business', businessId: second.id })).rejects.toThrow('posted party payment');
    const line = dataset.invoices[0].items[0];
    await postSalesReturn({ ...s, operationId: 'advance-paid-return', invoiceId: invoice.id, items: [{ invoiceItemId: line.id, quantityMilli: 1_000, restock: true }] });
    expect(customerSummary(await loadDataset(s.business), s.customerId)).toMatchObject({ outstanding: 0, advanceCredit: 20 });
  });

  test('account creation, transfers and drawings preserve capital and reject dated overdrafts', async () => {
    const s = await scenario('Accounts');
    const input = { ...s, operationId: 'account-create', name: 'Business bank', type: 'bank' };
    const bank = await createFinancialAccount(input);
    expect(await createFinancialAccount(input)).toEqual(bank);
    await postOwnerAdjustment({ ...s, operationId: 'account-capital', financialAccountId: s.cashId, kind: 'deposit', amountMinor: 10_000 });
    const transfer = { ...s, operationId: 'account-transfer', fromAccountId: s.cashId, toAccountId: bank.id, amountMinor: 4000 };
    expect(await postAccountTransfer(transfer)).toEqual(await postAccountTransfer(transfer));
    await postOwnerAdjustment({ ...s, operationId: 'account-drawing', financialAccountId: bank.id, kind: 'withdrawal', amountMinor: 1000, transactionDate: '2026-12-05' });
    await expect(postOwnerAdjustment({ ...s, operationId: 'account-overdraw', financialAccountId: bank.id, kind: 'withdrawal', amountMinor: 3500, transactionDate: '2026-12-04' })).rejects.toThrow('later account balance');
    await expect(postAccountTransfer({ ...transfer, operationId: 'account-foreign', toAccountId: cashId })).rejects.toThrow('unavailable');
    const dataset = await loadDataset(s.business);
    expect(accountBalance(dataset, s.cashId)).toBe(60);
    expect(accountBalance(dataset, bank.id)).toBe(30);
    const report = await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31');
    expect(report.profitMinor).toBe(0);
    expect(report.equityMinor).toBe(9000);
    expect(report.closingCashMinor).toBe(9000);
  });

  test('returns do not restock untracked products and split tax/cost snapshots exactly', async () => {
    const s = await scenario('Returns');
    const untracked = await createOrUpdateCatalogItem(s.businessId, { itemType: 'product', name: 'Untracked', unitId: s.unitId, tracksInventory: false });
    const loose = await postInvoice({ ...s, operationId: 'untracked-sale', items: [{ catalogItemId: untracked, quantityMilli: 1000, unitPriceMinor: 100 }] });
    const looseLine = (await loadDataset(s.business)).invoices.find(row => row.id === loose.id).items[0];
    await postSalesReturn({ ...s, operationId: 'untracked-return', invoiceId: loose.id, items: [{ invoiceItemId: looseLine.id, quantityMilli: 1000, restock: true }] });
    expect((await loadDataset(s.business)).persistedInventory.balances.some(row => row.productId === untracked)).toBe(false);
    await postPurchase({ ...s, operationId: 'return-stock', items: [{ catalogItemId: s.productId, quantityMilli: 3_000, unitCostMinor: 101 }] });
    const invoice = await postInvoice({ ...s, operationId: 'return-tax-sale', invoiceDiscountMinor: 1, items: [{ catalogItemId: s.productId, quantityMilli: 3_000, unitPriceMinor: 199, taxRateBps: 750 }] });
    const line = (await loadDataset(s.business)).invoices.find(row => row.id === invoice.id).items[0];
    const returns = [];
    for (let index = 0; index < 3; index++) returns.push(await postSalesReturn({ ...s, operationId: `return-split-${index}`, invoiceId: invoice.id, items: [{ invoiceItemId: line.id, quantityMilli: 1000, restock: true }] }));
    expect(returns.reduce((sum, row) => sum + row.totalMinor, 0)).toBe(invoice.totalMinor);
    expect(returns.reduce((sum, row) => sum + row.costMinor, 0)).toBe(invoice.costMinor);
    const report = await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31');
    expect(report.profitMinor).toBe(0);
    expect(report.inventoryValueMinor).toBe(303);
    expect(report.trialBalance.find(row => row.key === 'sales_tax_payable').balanceMinor).toBe(0);
  });

  test('stock adjustments and reconciliation persist exact cost and reject invalid or backdated reductions', async () => {
    const s = await scenario('Stock counts');
    const warehouseId = (await loadDataset(s.business)).warehouses[0].id;
    const input = { ...s, warehouseId, catalogItemId: s.productId, mode: 'adjust', quantityMilli: 3000, unitCostMinor: 101, note: 'Found during count', operationId: 'count-found', reason: 'found' };
    const [a, b] = await Promise.all([postStockChange(input), postStockChange(input)]);
    expect(a).toEqual(b);
    await postStockChange({ ...input, operationId: 'count-damage', quantityMilli: -1000, reason: 'damaged', unitCostMinor: 9999, note: 'Damaged one unit' });
    let report = await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31');
    expect(report.inventoryValueMinor).toBe(202);
    expect(report.profitMinor).toBe(202);
    expect(stockOf(await loadDataset(s.business), s.productId)).toBe(2);
    await expect(postStockChange({ ...input, operationId: 'count-negative', quantityMilli: -3000, reason: 'damaged' })).rejects.toThrow();
    await expect(postStockChange({ ...input, operationId: 'count-old', transactionDate: '2026-12-02' })).rejects.toThrow('predate');
    await expect(postStockChange({ ...input, operationId: 'count-wrong-business', businessId: second.id })).rejects.toThrow('unavailable');
    await postStockChange({ ...input, operationId: 'count-zero', mode: 'reconcile', quantityMilli: 0 });
    report = await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31');
    expect(report.inventoryValueMinor).toBe(0);
    expect(report.profitMinor).toBe(0);
    expect(stockOf(await loadDataset(s.business), s.productId)).toBe(0);
    expect((await inReadTransaction(checkDatabaseIntegrity)).ok).toBe(true);
  });

  test('warehouse transfer conserves value, rolls back invalid destinations and retries once', async () => {
    const s = await scenario('Warehouse transfer');
    const warehouseId = (await loadDataset(s.business)).warehouses[0].id;
    const warehouseInput = { ...s, operationId: 'new-warehouse', name: 'Second warehouse', city: 'Karachi' };
    const destinationWarehouseId = (await createWarehouse(warehouseInput)).id;
    expect((await createWarehouse(warehouseInput)).id).toBe(destinationWarehouseId);
    await expect(createWarehouse({ ...warehouseInput, operationId: 'duplicate-warehouse' })).rejects.toThrow('already exists');
    await postPurchase({ ...s, operationId: 'transfer-receive', items: [{ catalogItemId: s.productId, quantityMilli: 3000, unitCostMinor: 101 }] });
    const input = { ...s, warehouseId, destinationWarehouseId, catalogItemId: s.productId, mode: 'transfer', quantityMilli: 1000, note: 'Move to branch', operationId: 'transfer-stock' };
    await expect(postStockChange({ ...input, destinationWarehouseId: 'missing' })).rejects.toThrow('unavailable');
    const before = await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31');
    expect(await postStockChange(input)).toEqual(await postStockChange(input));
    const dataset = await loadDataset(s.business);
    expect(dataset.persistedInventory.balances.find(row => row.warehouseId === warehouseId)).toMatchObject({ quantityMilli: 2000, valueMinor: 202 });
    expect(dataset.persistedInventory.balances.find(row => row.warehouseId === destinationWarehouseId)).toMatchObject({ quantityMilli: 1000, valueMinor: 101 });
    expect(stockOf(dataset, s.productId)).toBe(3);
    const after = await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31');
    expect(after.inventoryValueMinor).toBe(before.inventoryValueMinor);
    expect(after.debitMinor).toBe(before.debitMinor);
    expect(after.profitMinor).toBe(before.profitMinor);
    expect((await inReadTransaction(checkDatabaseIntegrity)).ok).toBe(true);
  });

  test('display preferences and in-app read status survive reload while audits come from stored operations', async () => {
    const preferences = { language: 'ur', dateFormat: 'YYYY-MM-DD', decimals: 2, hideAmounts: true };
    await Promise.all([savePreferences(preferences), savePreferences(preferences)]);
    expect(await loadPreferences()).toEqual(preferences);
    await expect(savePreferences({ ...preferences, decimals: 3 })).rejects.toThrow('Invalid');
    const s = await scenario('Local reminders');
    const dataset = await loadDataset(s.business);
    expect(dataset.notifications).toHaveLength(1);
    expect(dataset.notifications[0]).toMatchObject({ type: 'out_of_stock', read: false });
    expect(dataset.audit.some(row => row.action === 'catalog.created')).toBe(true);
    await markNotificationsRead(s.businessId, [dataset.notifications[0].id]);
    expect((await loadDataset(s.business)).notifications[0].read).toBe(true);
    expect((await loadDataset(first)).notifications.some(row => row.id === dataset.notifications[0].id)).toBe(false);
    require('expo-sqlite').__reopenForTest();
    expect(await loadPreferences()).toEqual(preferences);
    expect((await loadDataset(s.business)).notifications[0].read).toBe(true);
  });

  test('dashboard and custom periods use journal cost snapshots after later purchase-price changes', async () => {
    const s = await scenario('Dashboard snapshots');
    await postPurchase({ ...s, operationId: 'dashboard-stock', items: [{ catalogItemId: s.productId, quantityMilli: 2000, unitCostMinor: 101 }] });
    await postInvoice({ ...s, operationId: 'dashboard-sale', items: [{ catalogItemId: s.productId, quantityMilli: 1000, unitPriceMinor: 299 }] });
    await postPurchase({ ...s, operationId: 'dashboard-cost-change', transactionDate: '2026-12-04', items: [{ catalogItemId: s.productId, quantityMilli: 1000, unitCostMinor: 999 }] });
    const dataset = await loadDataset(s.business);
    const range = { from: '2026-12-03', to: '2026-12-03' };
    expect(periodMetrics(dataset, range)).toMatchObject({ sales: 2.99, cogs: 1.01 });
    expect(periodMetrics(dataset, range).netProfit).toBeCloseTo(1.98);
    expect(dashboardSnapshot(dataset, 'custom', range).range).toEqual(range);
    expect(timeSeries(dataset, range, 'day')[0].profit).toBeCloseTo(1.98);
    const report = await getFinancialReport(s.businessId, range.from, range.to);
    expect(report.profitMinor).toBe(198);
    const warehouseId = dataset.warehouses[0].id;
    await postStockChange({ ...s, operationId: 'dashboard-gain', transactionDate: '2026-12-04', catalogItemId: s.productId, warehouseId, mode: 'adjust', quantityMilli: 1000, unitCostMinor: 100, note: 'Stock count gain' });
    const updated = await loadDataset(s.business);
    const full = { from: '2026-12-01', to: '2026-12-31' };
    expect(periodMetrics(updated, full).netProfit).toBeCloseTo((await getFinancialReport(s.businessId, full.from, full.to)).profitMinor / 100);
  });

  test('duplicate invoice lines allocate fractional moving-average costs by client line ID', async () => {
    const s = await scenario('Invoice cost line identity');
    await postPurchase({ ...s, operationId: 'line-cost-stock', items: [{ catalogItemId: s.productId, quantityMilli: 4, unitCostMinor: 750 }] });
    const crypto = require('expo-crypto');
    crypto.randomUUID
      .mockImplementationOnce(() => '00000000-0000-4000-8000-000000000003')
      .mockImplementationOnce(() => '00000000-0000-4000-8000-000000000001');
    const invoice = await postInvoice({ ...s, operationId: 'line-cost-invoice', customerId: s.customerId, items: [
      { catalogItemId: s.productId, quantityMilli: 2, unitPriceMinor: 1000 },
      { catalogItemId: s.productId, quantityMilli: 1, unitPriceMinor: 1000 },
    ] });
    const lines = await inReadTransaction(tx => tx.getAllAsync(
      'SELECT id,quantity_milli AS quantityMilli,cost_minor AS costMinor FROM invoice_items WHERE invoice_id=? ORDER BY id', invoice.id,
    ));
    expect(lines).toEqual([
      { id: '00000000-0000-4000-8000-000000000001', quantityMilli: 1, costMinor: 1 },
      { id: '00000000-0000-4000-8000-000000000003', quantityMilli: 2, costMinor: 1 },
    ]);
    expect(invoice.costMinor).toBe(2);
  });

  test('supplier returns use current carrying cost, issue exact credit and conserve split rounding', async () => {
    const s = await scenario('Supplier return');
    const original = await postPurchase({ ...s, operationId: 'pr-original', items: [{ catalogItemId: s.productId, quantityMilli: 3000, unitCostMinor: 101, taxRateBps: 500 }] });
    await postPurchase({ ...s, operationId: 'pr-reprice', items: [{ catalogItemId: s.productId, quantityMilli: 1000, unitCostMinor: 300 }] });
    const line = (await loadDataset(s.business)).purchases.find(p => p.id === original.id).items[0];
    const input = { ...s, operationId: 'pr-first', purchaseId: original.id, items: [{ purchaseItemId: line.id, quantityMilli: 1000 }] };
    const [a, retry] = await Promise.all([postPurchaseReturn(input), postPurchaseReturn(input)]);
    expect(a).toEqual(retry);
    expect(a).toMatchObject({ totalMinor: 106, costMinor: 155 });
    const b = await postPurchaseReturn({ ...input, operationId: 'pr-rest', items: [{ purchaseItemId: line.id, quantityMilli: 2000 }] });
    expect(a.totalMinor + b.totalMinor).toBe(original.totalMinor);
    const dataset = await loadDataset(s.business);
    expect(dataset.returns.filter(r => r.type === 'purchase')).toHaveLength(2);
    expect(stockOf(dataset, s.productId)).toBe(1);
    const report = await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31');
    expect(report.inventoryValueMinor).toBe(154);
    expect(report.debitMinor).toBe(report.creditMinor);
    expect(report.partyBalances.find(r => r.accountKey === 'accounts_payable').balanceMinor).toBe(-300);
    expect(report.period.find(r => r.key === 'inventory_losses').balanceMinor).toBe(146);
    await expect(postPurchaseReturn({ ...input, operationId: 'pr-over' })).rejects.toThrow();
    await expect(postPurchaseReturn({ ...input, businessId: second.id, operationId: 'pr-foreign' })).rejects.toThrow('finalized purchase');
    await inReadTransaction(async db => expect((await db.getFirstAsync("SELECT COUNT(*) AS n FROM operations WHERE id IN ('pr-over','pr-foreign')")).n).toBe(0));
  });

  test('historical purchase-return costs backfill only unambiguous stock movements', async () => {
    const s = await scenario('Historical return cost migration');
    const singlePurchase = await postPurchase({ ...s, operationId: 'migration-single-purchase', items: [
      { catalogItemId: s.productId, quantityMilli: 3000, unitCostMinor: 101 },
    ] });
    const singleLine = (await inReadTransaction(tx => tx.getFirstAsync(
      'SELECT id FROM purchase_items WHERE purchase_id=?', singlePurchase.id,
    ))).id;
    const singleReturn = await postPurchaseReturn({ ...s, operationId: 'migration-single-return', purchaseId: singlePurchase.id, items: [
      { purchaseItemId: singleLine, quantityMilli: 1000 },
    ] });
    const singleMovementCost = await inReadTransaction(tx => tx.getFirstAsync(
      "SELECT -value_delta_minor AS costMinor FROM stock_movements WHERE source_type='purchase_return' AND source_id=?", singleReturn.id,
    ));

    const repeatedPurchase = await postPurchase({ ...s, operationId: 'migration-repeated-purchase', items: [
      { catalogItemId: s.productId, quantityMilli: 1000, unitCostMinor: 200 },
      { catalogItemId: s.productId, quantityMilli: 1000, unitCostMinor: 200 },
    ] });
    const repeatedLines = await inReadTransaction(tx => tx.getAllAsync(
      'SELECT id FROM purchase_items WHERE purchase_id=? ORDER BY id', repeatedPurchase.id,
    ));
    const repeatedReturn = await postPurchaseReturn({ ...s, operationId: 'migration-repeated-return', purchaseId: repeatedPurchase.id, items: repeatedLines.map(line => ({ purchaseItemId: line.id, quantityMilli: 500 })) });

    await inWriteTransaction(async tx => {
      await tx.execAsync('ALTER TABLE purchase_return_items DROP COLUMN cost_minor');
      await tx.execAsync(purchaseReturnLineCostMigration.sql);
    });
    const backfilled = await inReadTransaction(tx => tx.getAllAsync(
      'SELECT return_id AS returnId,cost_minor AS costMinor FROM purchase_return_items WHERE return_id IN (?,?) ORDER BY return_id,cost_minor', singleReturn.id, repeatedReturn.id,
    ));
    expect(backfilled.find(line => line.returnId === singleReturn.id).costMinor).toBe(singleMovementCost.costMinor);
    expect(backfilled.filter(line => line.returnId === repeatedReturn.id).map(line => line.costMinor)).toEqual([null, null]);
  });

  test('paid supplier return creates refundable credit without reopening the bill after refund', async () => {
    const s = await scenario('Supplier refund');
    await recordOwnerContribution({ ...s, operationId: 'sr-capital', financialAccountId: s.cashId, amountMinor: 1000 });
    const purchase = await postPurchase({ ...s, operationId: 'sr-purchase', items: [{ catalogItemId: s.productId, quantityMilli: 2000, unitCostMinor: 100 }] });
    await postPayment({ ...s, operationId: 'sr-paid', direction: 'out', partyId: s.supplierId, financialAccountId: s.cashId, amountMinor: 200, allocations: [{ documentId: purchase.id, amountMinor: 200 }] });
    const itemId = (await loadDataset(s.business)).purchases[0].items[0].id;
    await postPurchaseReturn({ ...s, operationId: 'sr-return', purchaseId: purchase.id, items: [{ purchaseItemId: itemId, quantityMilli: 2000 }] });
    const input = { ...s, operationId: 'sr-refund', partyType: 'supplier', partyId: s.supplierId, financialAccountId: s.cashId, amountMinor: 200 };
    const refund = await postRefund(input);
    expect(await postRefund(input)).toEqual(refund);
    const dataset = await loadDataset(s.business);
    expect(dataset.payments.find(p => p.id === refund.id)).toMatchObject({ kind: 'refund', partyType: 'supplier', direction: 'in', allocations: [] });
    expect(accountBalance(dataset, s.cashId)).toBe(10);
    expect(require('@/mock/selectors').purchaseBalance(dataset, dataset.purchases[0])).toBe(0);
    expect(dataset.persistedPartyBalances.filter(r => r.partyType === 'supplier').every(r => r.balanceMinor === 0)).toBe(true);
    await expect(postRefund({ ...input, operationId: 'sr-over', amountMinor: 1 })).rejects.toThrow('credit');
    await expect(allocatePayment({ ...s, operationId: 'sr-allocate-refund', paymentId: refund.id, allocations: [{ documentId: purchase.id, amountMinor: 1 }] })).rejects.toThrow('posted party payment');
  });

  test('customer refunds cannot double-spend credit, overdraw cash or consume later allocations', async () => {
    const s = await scenario('Customer refund');
    const serviceId = await createOrUpdateCatalogItem(s.businessId, { itemType: 'service', name: 'Refund test work', unitId: s.unitId, tracksInventory: false });
    const receipt = await postPayment({ ...s, operationId: 'cr-receipt', direction: 'in', partyId: s.customerId, financialAccountId: s.cashId, amountMinor: 500 });
    const invoice = await postInvoice({ ...s, operationId: 'cr-invoice', transactionDate: '2026-12-04', items: [{ catalogItemId: serviceId, quantityMilli: 1000, unitPriceMinor: 300 }] });
    await allocatePayment({ ...s, operationId: 'cr-allocation', transactionDate: '2026-12-04', paymentId: receipt.id, allocations: [{ documentId: invoice.id, amountMinor: 300 }] });
    const refundInput = { ...s, operationId: 'cr-refund', partyType: 'customer', partyId: s.customerId, financialAccountId: s.cashId, amountMinor: 201 };
    await expect(postRefund(refundInput)).rejects.toThrow('later posting');
    const refund = await postRefund({ ...refundInput, amountMinor: 200 });
    expect((await loadDataset(s.business)).payments.find(p => p.id === refund.id).kind).toBe('refund');
    await expect(postRefund({ ...refundInput, operationId: 'cr-again', transactionDate: '2026-12-04', amountMinor: 1 })).rejects.toThrow('credit');
    const laterInvoice = await postInvoice({ ...s, operationId: 'cr-later-invoice', transactionDate: '2026-12-04', items: [{ catalogItemId: serviceId, quantityMilli: 1000, unitPriceMinor: 100 }] });
    await expect(allocatePayment({ ...s, operationId: 'cr-double-spend', transactionDate: '2026-12-04', paymentId: receipt.id, allocations: [{ documentId: laterInvoice.id, amountMinor: 1 }] })).rejects.toThrow('credit');
    await postPayment({ ...s, operationId: 'cr-new-credit', direction: 'in', partyId: s.customerId, financialAccountId: s.cashId, amountMinor: 100 });
    const emptyAccount = await createFinancialAccount({ ...s, operationId: 'cr-empty-account', name: 'Empty bank', type: 'bank' });
    await expect(postRefund({ ...refundInput, operationId: 'cr-no-funds', financialAccountId: emptyAccount.id, amountMinor: 1 })).rejects.toThrow('insufficient funds');
    await expect(postRefund({ ...refundInput, operationId: 'cr-foreign', businessId: second.id, amountMinor: 1 })).rejects.toThrow('unavailable');
    require('expo-sqlite').__reopenForTest();
    expect((await loadDataset(s.business)).payments.find(p => p.id === refund.id).kind).toBe('refund');
  });

  test('CSV validates before atomic import, handles quoted text and prevents duplicate retries', async () => {
    const s = await scenario('CSV import');
    const csv = writeCsv([['name', 'phone', 'email', 'credit_limit', 'notes'], ['CSV, Customer', '03001234567', 'csv@example.test', '123.45', 'Line one\nLine "two"']]);
    expect(await previewImport(s.businessId, 'customers', csv)).toMatchObject({ count: 1, names: ['CSV, Customer'], errors: [] });
    const input = { ...s, operationId: 'csv-customer', kind: 'customers', text: csv };
    const [a, b] = await Promise.all([commitImport(input), commitImport(input)]);
    expect(a).toEqual(b);
    const dataset = await loadDataset(s.business);
    expect(dataset.customers.find(c => c.name === 'CSV, Customer')).toMatchObject({ creditLimit: 123.45, notes: 'Line one\nLine "two"' });
    expect((await loadDataset(second)).customers.some(c => c.name === 'CSV, Customer')).toBe(false);
    expect((await previewImport(s.businessId, 'customers', csv)).errors[0]).toContain('already exists');
    const invalid = 'name,email\nShould roll back,good@example.test\nInvalid,bad-email';
    await expect(commitImport({ ...input, operationId: 'csv-invalid', text: invalid })).rejects.toThrow('Row 3');
    expect((await loadDataset(s.business)).customers.some(c => c.name === 'Should roll back')).toBe(false);
    await expect(previewImport(s.businessId, 'products', 'name,retail_price\nNegative,-1')).resolves.toMatchObject({ errors: [expect.stringContaining('negative')] });
    const unit = dataset.units[0].short;
    await commitImport({ ...s, operationId: 'csv-product', kind: 'products', text: `name,sku,unit,retail_price,tracks_inventory\nCSV untracked,CSV-001,${unit},1.01,false` });
    const after = await loadDataset(s.business);
    const exported = parseCsv(exportRecords(after, 'products'));
    expect(exported[0]).toContain('tracks_inventory');
    expect(exported.find(row => row[0] === 'CSV untracked')[7]).toBe('false');
    expect(after.audit.some(row => row.action === 'import.completed')).toBe(true);
    await commitImport({ ...s, operationId: 'csv-supplier', kind: 'suppliers', text: 'name,payment_terms_days\nCSV supplier,45' });
    expect((await loadDataset(s.business)).suppliers.find(row => row.name === 'CSV supplier').paymentTermsDays).toBe(45);
  });

  test('document export escapes stored text and rejects records outside the selected business', async () => {
    const isolated = await loadDataset(second);
    expect(() => businessDocument(isolated, 'invoice', 'unavailable')).toThrow('unavailable');
    const html = tableDocument('<script>alert(1)</script>', 'A & B', ['<th>'], [['<img src=x onerror=alert(1)>']], '"quoted"');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('A &amp; B');
    expect(html).toContain('&quot;quoted&quot;');
  });

  test('CSV rejects malformed files and escapes spreadsheet formulas in text exports', () => {
    expect(() => parseCsv('name\n"unclosed')).toThrow('Unclosed');
    expect(() => parseCsv('name\n"closed"extra')).toThrow('Malformed');
    expect(() => parseCsv(`name\n${'ا'.repeat(1024 * 1024)}`)).toThrow('2 MiB');
    expect(() => parseCsv(`name\n${Array(2001).fill('record').join('\n')}`)).toThrow('2,000');
    const exported = parseCsv(writeCsv([['name', 'value'], ['=SUM(A1:A2)', -12], ['  @formula', '+1234']]));
    expect(exported[1]).toEqual(["'=SUM(A1:A2)", '-12']);
    expect(exported[2]).toEqual(["'  @formula", "'+1234"]);
  });

  test('posted data, report results and retry results survive closing and reopening a disk database', async () => {
    const s = await scenario('Reopen');
    const input = { ...s, operationId: 'reopen-contribution', financialAccountId: s.cashId, amountMinor: 12345 };
    const posted = await recordOwnerContribution(input);
    const before = await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31');
    const dataset = await loadDataset(s.business);
    require('expo-sqlite').__reopenForTest();
    expect(await recordOwnerContribution(input)).toEqual(posted);
    expect(await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31')).toEqual(before);
    expect(await loadDataset(s.business)).toEqual(dataset);
    expect((await inReadTransaction(checkDatabaseIntegrity)).ok).toBe(true);
  });
});
