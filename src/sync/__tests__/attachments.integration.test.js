import { afterAll, beforeEach, expect, jest, test } from '@jest/globals';

// Production migrations, transactions, stores and transfer engine; adapt only native boundaries.
jest.mock('expo-sqlite', () => {
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const fs = jest.requireActual('node:fs'); const path = jest.requireActual('node:path');
  const temp = jest.requireActual('node:os').tmpdir();
  const parent = fs.existsSync(path.join(temp, 'opencode')) ? path.join(temp, 'opencode') : temp;
  const directory = fs.mkdtempSync(path.join(parent, 'automatic-attachments-'));
  let current;
  return { openDatabaseAsync: async name => {
    const filename = path.join(directory, name); let sqlite = new DatabaseSync(filename); let closed = false;
    current = { reopen: () => { sqlite.close(); sqlite = new DatabaseSync(filename); sqlite.exec('PRAGMA foreign_keys=ON'); } };
    return { execAsync: async sql => sqlite.exec(sql), runAsync: async (sql, ...args) => sqlite.prepare(sql).run(...args),
      getFirstAsync: async (sql, ...args) => sqlite.prepare(sql).get(...args) ?? null,
      getAllAsync: async (sql, ...args) => sqlite.prepare(sql).all(...args),
      withTransactionAsync: async work => { sqlite.exec('BEGIN'); try { await work(); sqlite.exec('COMMIT'); } catch (error) { sqlite.exec('ROLLBACK'); throw error; } },
      closeAsync: async () => { if (!closed) { closed = true; sqlite.close(); } } };
  }, __reopen: () => current.reopen(), __cleanup: () => fs.rmSync(directory, { recursive: true, force: true }) };
});
jest.mock('expo-crypto', () => {
  const crypto = jest.requireActual('node:crypto');
  return { CryptoDigestAlgorithm: { SHA256: 'sha256' }, randomUUID: () => crypto.randomUUID(),
    digestStringAsync: async (_, input) => crypto.createHash('sha256').update(input).digest('hex'),
    digest: async (_, input) => Uint8Array.from(crypto.createHash('sha256').update(new Uint8Array(input)).digest()).buffer };
});
jest.mock('@/services/attachmentStorage', () => {
  const bytes = new Map();
  const { requireAccountScope } = jest.requireActual('@/database/client');
  const keyFor = key => `${requireAccountScope().storageKey}:${key}`;
  return { readAttachmentBytes: async key => {
    const value = bytes.get(keyFor(key)); if (!value) throw new Error('Missing file'); return value.slice();
  }, storeAttachmentBytes: async (key, value) => {
    const full = keyFor(key); const old = bytes.get(full);
    if (old && (old.length !== value.length || !old.every((byte, index) => byte === value[index]))) throw new Error('Immutable original collision');
    bytes.set(full, value.slice());
  }, __bytes: bytes, __key: keyFor };
});
jest.mock('@/cloud/attachments/files', () => ({ createTransferFiles: () => { throw new Error('Tests must inject byte storage.'); } }));
jest.mock('@/services/fileTransport', () => ({ deliverFile: jest.fn() }));

const database = require('@/database/client');
const { attachmentSyncMigration } = require('@/database/attachmentSyncMigration');
const { AutomaticAttachmentSync } = require('../attachments');
const { subscribeCommittedCommands } = require('../events');
const { SyncScheduler } = require('../scheduler');
const { addAttachment, archiveAttachment } = require('@/services/attachmentService');
const { attachmentHash } = require('@/services/attachmentValidation');
const managed = require('@/services/attachmentStorage');
const bridge = require('expo-sqlite');
const businessId = 'b7000000-0000-4000-8000-000000000001';
const cloudBusinessId = 'b7000000-0000-4000-8000-000000000002';
const projectUrl = 'https://synthetic.invalid';
const pdf = Uint8Array.from([37, 80, 68, 70, 45, 49, 46, 55]);
let sequence = 0; let accountId;

beforeEach(async () => {
  accountId = `a7000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`;
  await database.openAccountDatabase(projectUrl, accountId);
  await database.inWriteTransaction(async tx => {
    if (!await tx.getFirstAsync("SELECT name FROM sqlite_master WHERE name='attachment_sync_intents'")) await tx.execAsync(attachmentSyncMigration.sql);
    await tx.runAsync("INSERT INTO businesses(id,name,currency_code,created_at,updated_at) VALUES(?,'Test','PKR','now','now')", businessId);
  });
});
afterAll(async () => { await database.detachAccountDatabase(); bridge.__cleanup(); });
const intents = () => database.inReadTransaction(tx => tx.getAllAsync('SELECT * FROM attachment_sync_intents ORDER BY attachment_id'));
const attachments = () => database.inReadTransaction(tx => tx.getAllAsync('SELECT * FROM attachments ORDER BY id'));

async function fixture() {
  const actor = accountId; let clock = 1000; let accepted = true; let online = true; let wifi = true;
  let allowed = true; let mapped = true; let deny = false; let corrupt = false; let loseResponse = false; let corruptStage = false;
  let mutateAccount = null; let bodyReader = null; let uploads = 0; let requests = 0; let finalizations = 0;
  const remoteMetadata = new Map(); const objects = new Map(); const staged = new Map(); const active = new Map(); const signals = [];
  const response = (body, status = 200, bytes = pdf) => ({ ok: status >= 200 && status < 300, status, json: async () => body,
    headers: { get: key => key === 'content-type' ? 'application/pdf' : key === 'content-length' ? String(bytes.length) : null },
    arrayBuffer: async () => bytes.slice().buffer });
  const request = Object.assign(async (path, init, expectedActor) => {
    requests++; signals.push(init.signal); expect(expectedActor).toBe(actor);
    if (mutateAccount) { const callback = mutateAccount; mutateAccount = null; await callback(); }
    if (deny) return response({}, 403);
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    if (path.startsWith('/rest/v1/attachment_metadata')) {
      if (init.method === 'POST') { if (!remoteMetadata.has(body.id)) remoteMetadata.set(body.id, body); return response({}); }
      const id = path.match(/&id=eq\.([^&]+)/)[1]; const value = response([{ ...remoteMetadata.get(id), status: 'client_verified' }]);
      if (bodyReader) value.json = bodyReader;
      return value;
    }
    if (path.endsWith('/reserve_gateway_attachment')) return response([{ bucket_id: 'tradebase-attachments-gateway', object_path: `v1/${body.p_business_id}/${body.p_attachment_id}` }]);
    if (path === '/functions/v1/download-private-attachment') {
      const value = objects.get(body.attachment_id);
      return value ? response({}, 200, corrupt ? Uint8Array.from([...value.slice(0, -1), 0]) : value) : response({}, 404);
    }
    if (path.startsWith('/storage/')) {
      expect(init.body).toBeInstanceOf(ArrayBuffer); expect(new Headers(init.headers).get('x-upsert')).toBe('false');
      uploads++; objects.set(path.split('/').at(-1), new Uint8Array(init.body).slice());
      if (loseResponse) throw new Error('Upload response lost after commit');
      return response({});
    }
    if (path.endsWith('/finalize_attachment')) { finalizations++; return response({}); }
    throw new Error(`Unexpected endpoint ${path}`);
  }, { assertCurrent: () => { const scope = database.getAccountScope(); if (!scope || scope.userId !== actor) throw new Error('Changed account'); } });
  const files = { readSource: key => managed.readAttachmentBytes(key),
    stage: async (key, value) => { staged.set(key, corruptStage ? Uint8Array.from([...value.slice(0, -1), 0]) : value.slice()); },
    readStage: async key => staged.get(key).slice(), activate: async key => { active.set(key, staged.get(key)); staged.delete(key); },
    discardStage: async key => { staged.delete(key); }, readActive: async key => active.get(key).slice() };
  const policy = { get attachmentsAccepted() { return accepted; }, assertCurrent: () => {},
    eligibleScopes: async () => allowed ? [{ businessId, cloudBusinessId }] : [],
    resolveEntity: async () => mapped ? { entityType: 'businesses', entityId: cloudBusinessId } : null,
    network: async () => ({ online, wifi }) };
  const make = () => new AutomaticAttachmentSync({ scope: { accountId: actor, projectUrl }, request, policy, files,
    now: () => clock, random: () => 0 });
  return { make, policy, objects, remoteMetadata, active, staged, request, signals,
    stats: () => ({ uploads, requests, finalizations }), setClock: value => { clock = value; },
    accept: value => { accepted = value; }, allow: value => { allowed = value; }, map: value => { mapped = value; },
    network: (value, isWifi = true) => { online = value; wifi = isWifi; }, deny: value => { deny = value; },
    corrupt: value => { corrupt = value; }, loseResponse: () => { loseResponse = true; }, corruptStage: () => { corruptStage = true; },
    onRequest: callback => { mutateAccount = callback; }, onBody: callback => { bodyReader = callback; } };
}

test('version9 is additive; capture is atomic and dormant, historical attachments are not enrolled', async () => {
  const f = await fixture();
  expect(attachmentSyncMigration.version).toBe(9);
  const oldId = 'd7000000-0000-4000-8000-000000000001'; const hash = await attachmentHash(pdf);
  await database.inWriteTransaction(tx => tx.runAsync(`INSERT INTO attachments(id,business_id,entity_type,entity_id,name,mime_type,size_bytes,sha256,storage_key,created_at)
    VALUES(?,?,'business',?,'old.pdf','application/pdf',8,?,?,'before')`, oldId, businessId, businessId, hash, hash));
  const id = await addAttachment(businessId, 'business', businessId, { name: 'new.pdf', bytes: pdf });
  expect((await intents()).map(row => row.attachment_id)).toEqual([id]); expect(f.stats().requests).toBe(0);
  await database.inWriteTransaction(tx => tx.execAsync("CREATE TRIGGER fail_intent BEFORE INSERT ON attachment_sync_intents BEGIN SELECT RAISE(ABORT,'forced intent failure'); END"));
  await expect(addAttachment(businessId, 'business', businessId, { name: 'fail.pdf', bytes: pdf })).rejects.toThrow('forced intent failure');
  expect(await attachments()).toHaveLength(2); expect(await intents()).toHaveLength(1);
  await database.inWriteTransaction(tx => tx.execAsync('DROP TRIGGER fail_intent'));
  f.accept(false); await f.make().run(); expect(f.stats().requests).toBe(0);
  expect(await database.inReadTransaction(tx => tx.getFirstAsync('SELECT COUNT(*) AS n FROM sync_outbox'))).toEqual({ n: 0 });
});

test('real SQLite intent survives close/reopen; only verified upload bytes become confirmed; originals remain', async () => {
  const f = await fixture(); const id = await addAttachment(businessId, 'business', businessId, { name: 'proof.pdf', bytes: pdf });
  bridge.__reopen(); await Promise.all([f.make().run(), f.make().run()]); bridge.__reopen();
  const [intent] = await intents(); expect(intent.status).toBe('confirmed'); expect(intent.verified_at).toBeTruthy();
  expect(intent.attempt_count).toBe(1); expect(intent.expected_sha256).toBe(await attachmentHash(pdf));
  expect(f.stats()).toEqual({ uploads: 1, requests: 7, finalizations: 1 });
  expect(await managed.readAttachmentBytes(intent.source_key)).toEqual(pdf);
  await expect(database.inWriteTransaction(tx => tx.runAsync('UPDATE attachment_sync_intents SET expected_sha256=? WHERE attachment_id=?', 'a'.repeat(64), id))).rejects.toThrow('immutable');
  expect(await database.inReadTransaction(tx => tx.getAllAsync('PRAGMA foreign_key_check'))).toEqual([]);
});

test('lost upload response schedules durable backoff and resumes by gateway read without a second upload', async () => {
  const f = await fixture(); await addAttachment(businessId, 'business', businessId, { name: 'proof.pdf', bytes: pdf }); f.loseResponse();
  expect(await f.make().run()).toBe(500); expect((await intents())[0]).toMatchObject({ status: 'retry_scheduled', attempt_count: 1, next_retry_at: 1500 });
  const requests = f.stats().requests; bridge.__reopen(); expect(await f.make().run()).toBe(500); expect(f.stats().requests).toBe(requests);
  f.setClock(1500); expect(await f.make().run()).toBeNull(); expect((await intents())[0]).toMatchObject({ status: 'confirmed', attempt_count: 2 });
  expect(f.stats().uploads).toBe(1);
});

test('interrupted transfer resumes after reopening SQLite and a different project cannot consume its intent', async () => {
  const f = await fixture(); await addAttachment(businessId, 'business', businessId, { name: 'proof.pdf', bytes: pdf });
  await database.inWriteTransaction(tx => tx.runAsync("UPDATE attachment_sync_intents SET status='transferring',attempt_count=1"));
  bridge.__reopen(); const actor = accountId;
  await database.openAccountDatabase('https://another.invalid', actor);
  expect(await database.inReadTransaction(tx => tx.getFirstAsync('SELECT COUNT(*) AS n FROM attachments'))).toEqual({ n: 0 });
  await database.openAccountDatabase(projectUrl, actor);
  await f.make().run(); expect((await intents())[0]).toMatchObject({ status: 'confirmed', attempt_count: 2 });
  expect(f.stats().uploads).toBe(1);
});

test('offline, unaccepted business, missing identity and optional Wi-Fi gate do no network work', async () => {
  const f = await fixture(); await addAttachment(businessId, 'business', businessId, { name: 'proof.pdf', bytes: pdf });
  f.network(false); expect(await f.make().run()).toBeNull(); f.network(true); f.allow(false); expect(await f.make().run()).toBeNull(); f.allow(true); f.map(false); expect(await f.make().run()).toBeNull();
  f.map(true); f.policy.wifiOnlyAboveBytes = 8; f.network(true, false); expect(await f.make().run()).toBeNull();
  expect(f.stats().requests).toBe(0); expect((await intents())[0].attempt_count).toBe(0);
  f.network(true); await f.make().run(); expect((await intents())[0].status).toBe('confirmed');
});

test('automatic upload waits for verified billing authority and then uploads one copy', async () => {
  const f = await fixture();
  f.policy.uploadsAccepted = true;
  await addAttachment(businessId, 'business', businessId, { name: 'billing-proof.pdf', bytes: pdf });
  const worker = f.make();
  expect(await worker.run()).toBeNull();
  expect(f.stats().requests).toBe(0);
  f.policy.eligibleScopes = async () => [{ businessId, cloudBusinessId, device: { id: businessId, generation: 3 } }];
  expect(await worker.run()).toBeNull();
  expect(await worker.run()).toBeNull();
  expect((await intents())[0].status).toBe('confirmed');
  expect(f.stats().uploads).toBe(1);
});

test('attachment wakeups happen after commit only; rollback cannot wake delivery', async () => {
  const savedCounts = [];
  const unsubscribe = subscribeCommittedCommands(() => {
    savedCounts.push(database.inReadTransaction(tx => tx.getFirstAsync('SELECT COUNT(*) AS n FROM attachment_sync_intents')));
  });
  try {
    await addAttachment(businessId, 'business', businessId, { name: 'wake.pdf', bytes: pdf });
    expect(await Promise.all(savedCounts)).toEqual([{ n: 1 }]);
    await expect(database.inWriteTransaction(async tx => {
      const { captureAttachmentUpload } = require('../attachments');
      const source = (await tx.getAllAsync('SELECT * FROM attachments'))[0];
      await captureAttachmentUpload(tx, { ...source, id: 'd7000000-0000-4000-8000-000000000003' });
      throw new Error('rollback after intent');
    })).rejects.toThrow('rollback after intent');
    expect(savedCounts).toHaveLength(1); expect(await intents()).toHaveLength(1);
  } finally { unsubscribe(); }
});

test('scheduler drains multiple bounded batches then becomes idle without polling', async () => {
  const f = await fixture();
  for (let i = 0; i < 5; i++) await addAttachment(businessId, 'business', businessId, { name: `batch${i}.pdf`, bytes: pdf });
  jest.useFakeTimers();
  const worker = f.make(); const errors = jest.fn(); let passes = 0;
  const scheduler = new SyncScheduler(async () => { passes++; return worker.run(); }, errors);
  try {
    scheduler.trigger(); await jest.advanceTimersByTimeAsync(350);
    expect((await intents()).filter(row => row.status === 'confirmed')).toHaveLength(4);
    await jest.advanceTimersByTimeAsync(350);
    expect((await intents()).every(row => row.status === 'confirmed')).toBe(true);
    expect(passes).toBe(2); expect(f.stats().uploads).toBe(5);
    await jest.advanceTimersByTimeAsync(60_000); expect(passes).toBe(2); expect(errors).not.toHaveBeenCalled();
  } finally { scheduler.stop(); worker.stop(); jest.useRealTimers(); }
});

test('permission failures pause automatic retry; deliberate scoped retry retains stable bytes and ID', async () => {
  const f = await fixture(); const id = await addAttachment(businessId, 'business', businessId, { name: 'proof.pdf', bytes: pdf });
  f.deny(true); await f.make().run(); expect((await intents())[0].status).toBe('authorization_required');
  f.deny(false); f.setClock(999999); await f.make().run(); expect(f.stats().uploads).toBe(0);
  await f.make().retry(businessId, id); await f.make().run(); expect((await intents())[0].status).toBe('confirmed');
});

test('remote byte collision and corrupt source never confirm or replace important originals', async () => {
  const f = await fixture(); const id = await addAttachment(businessId, 'business', businessId, { name: 'proof.pdf', bytes: pdf });
  f.objects.set(id, Uint8Array.from([...pdf.slice(0, -1), 0])); await f.make().run();
  expect((await intents())[0].status).toBe('requires_review'); expect(f.stats().uploads).toBe(0); expect(f.stats().finalizations).toBe(0);
  expect(await managed.readAttachmentBytes((await intents())[0].source_key)).toEqual(pdf);
  f.objects.delete(id); const key = (await intents())[0].source_key;
  managed.__bytes.set(managed.__key(key), Uint8Array.from([...pdf.slice(0, -1), 0]));
  await f.make().retry(businessId, id); await f.make().run(); expect((await intents())[0].status).toBe('requires_review');
  expect(f.stats().uploads).toBe(0);
});

async function downloadFixture(f) {
  const hash = await attachmentHash(pdf); const id = 'd7000000-0000-4000-8000-000000000002';
  const target = { id, business_id: businessId, entity_type: 'business', entity_id: businessId, name: 'remote.pdf', mime_type: 'application/pdf',
    size_bytes: pdf.length, sha256: hash, storage_key: hash, created_at: '2026-12-08T00:00:00Z', archived_at: null };
  const remote = { id, business_id: cloudBusinessId, entity_type: 'businesses', entity_id: cloudBusinessId,
    actor_user_id: 'a7000000-0000-4000-8000-000000000099', name: target.name, mime_type: target.mime_type, size_bytes: pdf.length, expected_sha256: hash };
  f.remoteMetadata.set(id, remote); f.objects.set(id, pdf);
  return { hash, id, remote, target };
}

test('explicit download verifies and retains bytes before adding available managed metadata', async () => {
  const f = await fixture(); const { hash, id, remote, target } = await downloadFixture(f);
  await f.make().enqueueDownload(businessId, remote, target); expect(await attachments()).toHaveLength(0);
  f.corruptStage(); await f.make().run(); expect((await intents())[0].status).toBe('requires_review');
  expect(await attachments()).toHaveLength(0); expect(f.active.size).toBe(0); expect(f.staged.size).toBe(0);
  // A fresh byte adapter simulates recovery from a staging write fault.
  const healthy = await fixture(); healthy.remoteMetadata.set(id, remote); healthy.objects.set(id, pdf);
  await healthy.make().retry(businessId, id); await healthy.make().run();
  expect((await intents())[0].status).toBe('confirmed'); expect(await attachments()).toEqual([target]);
  expect(await managed.readAttachmentBytes(hash)).toEqual(pdf); expect(healthy.stats().uploads).toBe(0);
});

test('a full workspace rejects a download before any request or file write', async () => {
  const f = await fixture(); const { hash, remote, target } = await downloadFixture(f);
  await database.inWriteTransaction(tx => tx.runAsync(`WITH RECURSIVE n(i) AS
    (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<1000)
    INSERT INTO attachments(id,business_id,entity_type,entity_id,name,mime_type,size_bytes,sha256,storage_key,created_at)
    SELECT 'old-'||i,?,'business',?,'old.pdf','application/pdf',8,?,?,'old' FROM n`,
    businessId, businessId, hash, hash));
  await f.make().enqueueDownload(businessId, remote, target);
  await f.make().run();
  expect((await intents())[0]).toMatchObject({ status: 'requires_review', attempt_count: 0 });
  expect(f.stats().requests).toBe(0); expect(f.active.size).toBe(0); expect(f.staged.size).toBe(0);
  expect(managed.__bytes.has(managed.__key(hash))).toBe(false);
});

test('a download reserves unique bytes across restart and concurrent local additions can share its hash', async () => {
  const f = await fixture(); const { id, remote, target } = await downloadFixture(f);
  const mib = 1024 * 1024;
  await database.inWriteTransaction(async tx => {
    for (let i = 1; i <= 7; i++) {
      const hash = i.toString(16).padStart(64, '0');
      await tx.runAsync(`INSERT INTO attachments(id,business_id,entity_type,entity_id,name,mime_type,size_bytes,sha256,storage_key,created_at)
        VALUES(?,?,'business',?,'old.pdf','application/pdf',?,?,?,'old')`,
        'old-'+i, businessId, businessId, i < 7 ? 10 * mib : 4 * mib - pdf.length, hash, hash);
    }
  });
  await f.make().enqueueDownload(businessId, remote, target);
  const worker = f.make();
  f.onRequest(() => worker.stop());
  await expect(worker.run()).rejects.toThrow('access denied');
  bridge.__reopen();
  const otherPdf = pdf.slice(); otherPdf[7]++;
  await expect(addAttachment(businessId, 'business', businessId, { name: 'other.pdf', bytes: otherPdf })).rejects.toThrow('attachment limit');
  await addAttachment(businessId, 'business', businessId, { name: 'same.pdf', bytes: pdf });
  await f.make().run();
  expect((await intents()).find(row => row.attachment_id === id).status).toBe('confirmed');
  expect(await managed.readAttachmentBytes(target.storage_key)).toEqual(pdf);
});

test('archived uploads are skipped; account transition during transfer cannot confirm or touch the new workspace', async () => {
  const f = await fixture(); const archived = await addAttachment(businessId, 'business', businessId, { name: 'old.pdf', bytes: pdf });
  await archiveAttachment(businessId, archived); await f.make().run(); expect((await intents())[0].status).toBe('archived'); expect(f.stats().requests).toBe(0);
  await addAttachment(businessId, 'business', businessId, { name: 'pending.pdf', bytes: pdf });
  const worker = f.make(); const oldActor = accountId;
  f.onRequest(async () => { await database.openAccountDatabase(projectUrl, 'a7000000-0000-4000-8000-000000000098'); });
  await expect(worker.run()).rejects.toThrow('access denied');
  expect(await database.inReadTransaction(tx => tx.getFirstAsync('SELECT COUNT(*) AS n FROM attachments'))).toEqual({ n: 0 });
  await database.openAccountDatabase(projectUrl, oldActor);
  expect((await intents()).find(row => row.attachment_id !== archived).status).toBe('transferring');
  await expect(worker.run()).rejects.toThrow('access denied');
});

test('membership revocation or archive during gateway response prevents confirmation and further requests', async () => {
  const f = await fixture(); const id = await addAttachment(businessId, 'business', businessId, { name: 'proof.pdf', bytes: pdf });
  f.onRequest(async () => { f.allow(false); });
  await f.make().run(); expect((await intents())[0].status).toBe('authorization_required'); expect(f.stats().requests).toBe(1);
  f.allow(true); await f.make().retry(businessId, id);
  f.onRequest(async () => { await archiveAttachment(businessId, id); });
  await f.make().run(); expect((await intents())[0].status).toBe('authorization_required'); expect(f.stats().requests).toBe(2);
  expect(f.stats().uploads).toBe(0); expect(f.stats().finalizations).toBe(0);
  expect(await managed.readAttachmentBytes((await intents())[0].source_key)).toEqual(pdf);
});

test('stopping a running transfer blocks later requests and confirmation; a new instance resumes the durable intent', async () => {
  const f = await fixture(); await addAttachment(businessId, 'business', businessId, { name: 'interrupt.pdf', bytes: pdf });
  const worker = f.make(); f.onRequest(() => worker.stop());
  await expect(worker.run()).rejects.toThrow('access denied');
  expect(f.stats().requests).toBe(1); expect((await intents())[0].status).toBe('transferring');
  expect(await worker.run()).toBeNull();
  bridge.__reopen(); expect(await f.make().run()).toBeNull();
  expect((await intents())[0].status).toBe('confirmed'); expect(f.stats().uploads).toBe(1);
});

test('stalled HTTP settles on stop even if transport ignores abort; a late response cannot confirm', async () => {
  const f = await fixture(); await addAttachment(businessId, 'business', businessId, { name: 'stalled.pdf', bytes: pdf });
  let release; let started;
  const requested = new Promise(resolve => { started = resolve; });
  f.onRequest(() => new Promise(resolve => { release = resolve; started(); }));
  const worker = f.make(); const flight = worker.run();
  const rejected = expect(flight).rejects.toThrow('access denied');
  await requested; worker.stop(); await rejected;
  expect(f.signals[0].aborted).toBe(true);
  expect((await intents())[0].status).toBe('transferring');
  // The new transfer must progress before the abandoned transport returns.
  expect(await f.make().run()).toBeNull(); expect((await intents())[0].status).toBe('confirmed');
  const calls = f.stats().requests; release(); await Promise.resolve();
  expect(f.stats().requests).toBe(calls); expect(f.stats().uploads).toBe(1);
});

test('a stalled response body times out into durable backoff without holding the transfer queue', async () => {
  const f = await fixture(); await addAttachment(businessId, 'business', businessId, { name: 'body.pdf', bytes: pdf });
  let release; let started;
  const reading = new Promise(resolve => { started = resolve; });
  f.onBody(() => new Promise(resolve => { release = resolve; started(); }));
  jest.useFakeTimers();
  try {
    const flight = f.make().run(); await reading;
    await jest.advanceTimersByTimeAsync(25_000);
    expect(await flight).toBe(500);
    expect(f.signals[1].aborted).toBe(true);
    expect((await intents())[0]).toMatchObject({ status: 'retry_scheduled', attempt_count: 1, next_retry_at: 1500 });
    f.onBody(null); f.setClock(1500); expect(await f.make().run()).toBeNull();
    expect(f.signals[3].aborted).toBe(false);
    expect((await intents())[0].status).toBe('confirmed');
    const calls = f.stats().requests; release([]); await Promise.resolve();
    expect(f.stats().requests).toBe(calls); expect(f.stats().uploads).toBe(1);
  } finally { jest.useRealTimers(); }
});
