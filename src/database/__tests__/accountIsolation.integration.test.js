import { afterAll, beforeEach, expect, jest, test } from '@jest/globals';

// The application client runs its PRODUCTION policy against real, durable SQLite.
jest.mock('expo-sqlite', () => {
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const fs = jest.requireActual('node:fs');
  const path = jest.requireActual('node:path');
  const directory = fs.mkdtempSync(path.join(jest.requireActual('node:os').tmpdir(), 'tradebase-account-'));
  const handles = [];
  const names = [];
  return {
    openDatabaseAsync: async name => {
      names.push(name);
      const native = new DatabaseSync(path.join(directory, name)); handles.push(native);
      return {
        execAsync: async sql => native.exec(sql),
        runAsync: async (sql, ...params) => native.prepare(sql).run(...params),
        getFirstAsync: async (sql, ...params) => native.prepare(sql).get(...params) ?? null,
        getAllAsync: async (sql, ...params) => native.prepare(sql).all(...params),
        closeAsync: async () => { if (native.isOpen) native.close(); },
        withTransactionAsync: async work => {
          native.exec('BEGIN');
          try { await work(); native.exec('COMMIT'); } catch (error) { native.exec('ROLLBACK'); throw error; }
        },
      };
    },
    __names: names,
    __tamper: (name, work) => { const db = new DatabaseSync(path.join(directory, name)); try { work(db); } finally { db.close(); } },
    __cleanup: () => { for (const db of handles) if (db.isOpen) db.close(); fs.rmSync(directory, { recursive: true }); },
  };
});
jest.mock('expo-crypto', () => ({
  randomUUID: () => jest.requireActual('node:crypto').randomUUID(),
  CryptoDigestAlgorithm: { SHA256: 'sha256' },
  digestStringAsync: async (_, text) => jest.requireActual('node:crypto').createHash('sha256').update(text).digest('hex'),
}));

const previousEnvironment = process.env.NODE_ENV;
process.env.NODE_ENV = 'production';
const client = require('../client');
process.env.NODE_ENV = previousEnvironment;
const { createBusiness, listBusinesses, updateBusiness } = require('@/services/businessService');
const { createAccountScope, permitsLegacyTestDatabase } = require('../accountScope');
const hash = async text => require('node:crypto').createHash('sha256').update(text).digest('hex');
const project = 'https://account-isolation.supabase.co';
const userA = '10000000-0000-4000-8000-000000000001';
const userB = '10000000-0000-4000-8000-000000000002';
const canonical = '20000000-0000-4000-8000-000000000001';
const operationId = '30000000-0000-4000-8000-000000000001';
beforeEach(async () => { await client.detachAccountDatabase(); });
afterAll(async () => { await client.detachAccountDatabase(); require('expo-sqlite').__cleanup(); });

test('production client denies unauthenticated reads and never opens legacy storage', async () => {
  await expect(client.getDatabase()).rejects.toThrow('locked or changed');
  await expect(listBusinesses()).rejects.toThrow('locked or changed');
  expect(require('expo-sqlite').__names).not.toContain('tradebase.db');
  expect(permitsLegacyTestDatabase('production')).toBe(false);
  expect(permitsLegacyTestDatabase('development')).toBe(false);
  expect(permitsLegacyTestDatabase('test')).toBe(true);
});

test('safe filenames bind normalized UUID and SHA256 project origin; invalid identity is denied', async () => {
  const first = await createAccountScope(`${project}/`, userA.toUpperCase(), 1, hash, true);
  const otherProject = await createAccountScope('https://other.supabase.co', userA, 1, hash, true);
  const otherAccount = await createAccountScope(project, userB, 1, hash, true);
  expect(first.databaseName).toMatch(/^[a-z0-9]{1,40}$/);
  expect(`/${first.databaseName}-journal`.length).toBeLessThanOrEqual(64);
  const native = await createAccountScope(project, userA, 1, hash);
  expect(native.databaseName).toBe(`tradebase-account-${native.storageKey}.db`);
  expect(new Set([first.databaseName, otherProject.databaseName, otherAccount.databaseName]).size).toBe(3);
  for (const url of ['file:///secret', 'http://example.com', `${project}/../data`, `${project}?secret=yes`, 'https://user:pass@example.com']) {
    await expect(createAccountScope(url, userA, 1, hash)).rejects.toThrow();
  }
  for (const id of ['../tradebase', '', `${userA}/other`, '00000000-0000-0000-0000-000000000000']) {
    await expect(createAccountScope(project, id, 1, hash)).rejects.toThrow();
  }
});

test('accounts persist separately, immutable owner marker matches, foreign business IDs cannot update', async () => {
  const scope = await client.openAccountDatabase(project, userA);
  const business = await createBusiness({ name: 'Account A persisted' });
  const marker = await client.inReadTransaction(db => db.getFirstAsync('SELECT value_json FROM app_settings WHERE key=?', client.ACCOUNT_OWNER_SETTING));
  expect(JSON.parse(marker.value_json)).toMatchObject({ userId: userA, projectNamespace: scope.projectNamespace });
  await expect(client.inWriteTransaction(db => db.runAsync('DELETE FROM app_settings WHERE key=?', client.ACCOUNT_OWNER_SETTING))).rejects.toThrow('immutable');
  await client.openAccountDatabase(project, userB);
  expect(await listBusinesses()).toEqual([]);
  await expect(updateBusiness(business.id, { name: 'Wrong account' })).rejects.toThrow('unavailable');
  await client.openAccountDatabase(project, userA);
  expect((await listBusinesses()).some(row => row.id === business.id)).toBe(true);
});

test('running writes drain on old connection; old results and queued operations are rejected on switch', async () => {
  await client.openAccountDatabase(project, userA);
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const running = client.inWriteTransaction(async db => {
    await db.runAsync("INSERT INTO app_settings(key,value_json,updated_at) VALUES ('race-test','1','now')");
    entered(); await gate; return 'must not reach new account';
  });
  const runningError = expect(running).rejects.toThrow('locked or changed');
  await started;
  const queuedWork = jest.fn(async () => 'must not run');
  const queued = client.withQueuedConnection(queuedWork);
  const queuedError = expect(queued).rejects.toThrow('locked or changed');
  const switchAccount = client.openAccountDatabase(project, userB);
  expect(client.getAccountScope()).toBeNull();
  release();
  await Promise.all([runningError, queuedError, switchAccount]);
  expect(queuedWork).not.toHaveBeenCalled();
  expect(await client.inReadTransaction(db => db.getFirstAsync("SELECT * FROM app_settings WHERE key='race-test'"))).toBeNull();
  await client.openAccountDatabase(project, userA);
  expect(await client.inReadTransaction(db => db.getFirstAsync("SELECT * FROM app_settings WHERE key='race-test'"))).toBeTruthy();
});

test('canonical initialization retries require recorded identical payload and never duplicate seeds', async () => {
  await client.openAccountDatabase(project, userB);
  const input = { id: canonical, operationId, name: 'Canonical initialized', currencyCode: 'USD' };
  const first = await createBusiness(input);
  const counts = () => client.inReadTransaction(db => db.getFirstAsync('SELECT COUNT(*) AS count FROM chart_of_accounts WHERE business_id=?', canonical));
  const before = await counts();
  expect(await createBusiness(input)).toEqual(first);
  expect(await counts()).toEqual(before);
  await expect(createBusiness({ ...input, name: 'Changed payload' })).rejects.toThrow('same payload');
  await expect(createBusiness({ ...input, operationId: userA })).rejects.toThrow('same payload');
  await client.inWriteTransaction(db => db.runAsync('DELETE FROM business_settings WHERE business_id=? AND key=?', canonical, 'canonical_initialization.v1'));
  await expect(createBusiness(input)).rejects.toThrow('same payload');
});

test('membership allowlist denies existing foreign rows and rolls back unauthorized initialization', async () => {
  await client.openAccountDatabase('https://allowlist.supabase.co', userA);
  client.setAuthorizedBusinesses([canonical]);
  await expect(createBusiness({ name: 'Unauthorized generated ID' })).rejects.toThrow('outside');
  expect(await listBusinesses()).toEqual([]);
  await createBusiness({ id: canonical, operationId, name: 'Authorized canonical' });
  client.setAuthorizedBusinesses([]);
  await expect(listBusinesses()).rejects.toThrow('outside');
});

test('mismatched owners and preexisting unowned businesses remain locked without automatic assignment', async () => {
  const scope = await client.openAccountDatabase('https://ownership-check.supabase.co', userA);
  await createBusiness({ name: 'Retained data' });
  await client.detachAccountDatabase();
  require('expo-sqlite').__tamper(scope.databaseName, db => {
    db.exec('DROP TRIGGER protect_account_owner_update');
    db.prepare('UPDATE app_settings SET value_json=? WHERE key=?').run(JSON.stringify({ userId: userB }), client.ACCOUNT_OWNER_SETTING);
  });
  await expect(client.openAccountDatabase(scope.projectUrl, userA)).rejects.toThrow('owner does not match');
  expect(client.getAccountScope()).toBeNull();
  require('expo-sqlite').__tamper(scope.databaseName, db => {
    db.exec('DROP TRIGGER protect_account_owner_delete');
    db.prepare('DELETE FROM app_settings WHERE key=?').run(client.ACCOUNT_OWNER_SETTING);
  });
  await expect(client.openAccountDatabase(scope.projectUrl, userA)).rejects.toThrow('without verified ownership');
  require('expo-sqlite').__tamper(scope.databaseName, db => {
    expect(db.prepare('SELECT COUNT(*) AS count FROM businesses').get().count).toBe(1);
    expect(db.prepare('SELECT * FROM app_settings WHERE key=?').get(client.ACCOUNT_OWNER_SETTING)).toBeUndefined();
  });
});

test('production account SQLite golden fixture survives detach/reopen with exact stock, profit and balance sheet', async () => {
  const { createOrUpdateParty, createOrUpdateCatalogItem } = require('@/services/masterDataService');
  const { recordOwnerContribution } = require('@/services/capitalService');
  const { postPurchase } = require('@/services/purchaseService');
  const { postInvoice } = require('@/services/invoiceService');
  const { postPayment } = require('@/services/paymentService');
  const { postExpense } = require('@/services/expenseService');
  const { postSalesReturn } = require('@/services/salesReturnService');
  const { postRefund } = require('@/services/refundService');
  const { getFinancialReport } = require('@/services/reportService');
  const { checkDatabaseIntegrity } = require('../integrity');
  const fixtureProject = 'https://production-golden.supabase.co';
  await client.openAccountDatabase(fixtureProject, userA);
  client.setAuthorizedBusinesses([canonical]);
  const business = await createBusiness({ id: canonical, operationId, name: 'Production golden accounting' });
  const customerId = await createOrUpdateParty(business.id, 'customer', { name: 'Golden customer' });
  const supplierId = await createOrUpdateParty(business.id, 'supplier', { name: 'Golden supplier' });
  const refs = await client.inReadTransaction(async db => ({
    unitId: (await db.getFirstAsync('SELECT id FROM units WHERE business_id=? LIMIT 1', business.id)).id,
    cashId: (await db.getFirstAsync('SELECT id FROM financial_accounts WHERE business_id=? AND is_default=1', business.id)).id,
  }));
  const productId = await createOrUpdateCatalogItem(business.id, { itemType: 'product', name: 'Golden stock', unitId: refs.unitId, tracksInventory: true });
  const base = { businessId: business.id, transactionDate: '2026-12-03' };
  await recordOwnerContribution({ ...base, operationId: 'gold-capital', financialAccountId: refs.cashId, amountMinor: 10_000_000 });
  const purchase = await postPurchase({ ...base, operationId: 'gold-purchase', supplierId, items: [{ catalogItemId: productId, quantityMilli: 100_000, unitCostMinor: 80_000 }] });
  const invoice = await postInvoice({ ...base, operationId: 'gold-invoice', customerId, items: [{ catalogItemId: productId, quantityMilli: 10_000, unitPriceMinor: 120_000 }] });
  for (const [index, amountMinor] of [500_000, 700_000].entries()) await postPayment({ ...base, operationId: `gold-receipt-${index}`, direction: 'in', partyId: customerId, financialAccountId: refs.cashId, amountMinor, allocations: [{ documentId: invoice.id, amountMinor }] });
  await postPayment({ ...base, operationId: 'gold-supplier-payment', direction: 'out', partyId: supplierId, financialAccountId: refs.cashId, amountMinor: 2_000_000, allocations: [{ documentId: purchase.id, amountMinor: 2_000_000 }] });
  await postExpense({ ...base, operationId: 'gold-expense', title: 'Rent', expenseAccountKey: 'rent', financialAccountId: refs.cashId, amountMinor: 150_000 });
  const line = await client.inReadTransaction(db => db.getFirstAsync('SELECT id FROM invoice_items WHERE business_id=? AND invoice_id=?', business.id, invoice.id));
  await postSalesReturn({ ...base, operationId: 'gold-return', invoiceId: invoice.id, items: [{ invoiceItemId: line.id, quantityMilli: 2_000, restock: true }] });
  await postRefund({ ...base, operationId: 'gold-refund', partyType: 'customer', partyId: customerId, financialAccountId: refs.cashId, amountMinor: 240_000 });
  const verify = async () => {
    const r = await getFinancialReport(business.id, '2026-12-01', '2026-12-31');
    const balance = key => r.trialBalance.find(row => row.key === key).balanceMinor / 100;
    expect(r.stocks.find(row => row.productId === productId)).toMatchObject({ quantityMilli: 92_000 });
    expect(balance('inventory')).toBe(73600);
    expect(r.revenueMinor / 100).toBe(9600);
    expect(balance('cost_of_goods_sold')).toBe(6400);
    expect(r.revenueMinor / 100 - balance('cost_of_goods_sold')).toBe(3200);
    expect(balance('rent')).toBe(1500);
    expect(r.profitMinor / 100).toBe(1700);
    expect(balance('cash')).toBe(88100);
    expect(balance('accounts_receivable')).toBe(0);
    expect(-balance('accounts_payable')).toBe(60000);
    expect(r.assetsMinor / 100).toBe(161700);
    expect(r.liabilitiesMinor / 100).toBe(60000);
    expect(r.equityMinor / 100).toBe(101700);
    expect(await client.inReadTransaction(db => checkDatabaseIntegrity(db))).toMatchObject({ ok: true, issues: [] });
    return r;
  };
  const before = await verify();
  await client.detachAccountDatabase();
  await client.openAccountDatabase(fixtureProject, userA);
  client.setAuthorizedBusinesses([canonical]);
  expect(await verify()).toEqual(before);
  await client.openAccountDatabase(fixtureProject, userB);
  client.setAuthorizedBusinesses([]);
  expect(await listBusinesses()).toEqual([]);
  await expect(recordOwnerContribution({ ...base, operationId: 'foreign-financial-write', financialAccountId: refs.cashId, amountMinor: 100 })).rejects.toThrow();
});

test('queue owner checks reject a replaced database marker before returning its rows', async () => {
  const scope = await client.openAccountDatabase('https://queue-owner.supabase.co', userA);
  require('expo-sqlite').__tamper(scope.databaseName, db => {
    db.exec('DROP TRIGGER protect_account_owner_update');
    db.prepare('UPDATE app_settings SET value_json=? WHERE key=?').run(JSON.stringify({ userId: userB }), client.ACCOUNT_OWNER_SETTING);
  });
  const work = jest.fn(async () => 'private rows');
  await expect(client.withQueuedConnection(work)).rejects.toThrow('owner does not match');
  expect(work).not.toHaveBeenCalled();
  await expect(client.getDatabase()).rejects.toThrow('owner does not match');
});
