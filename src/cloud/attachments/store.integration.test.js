import { afterAll, expect, jest, test } from '@jest/globals';

// Real disk SQLite and production migrations; only the Expo bridge is adapted.
jest.mock('expo-sqlite', () => {
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const fs = jest.requireActual('node:fs'); const path = jest.requireActual('node:path');
  const temp = jest.requireActual('node:os').tmpdir();
  const parent = fs.existsSync(path.join(temp,'opencode')) ? path.join(temp,'opencode') : temp;
  const directory = fs.mkdtempSync(path.join(parent,'attachment-state-'));
  const filename = path.join(directory,'state.db'); let sqlite = new DatabaseSync(filename);
  const db = {
    execAsync: async sql => { sqlite.exec(sql); },
    runAsync: async (sql,...args) => sqlite.prepare(sql).run(...args),
    getFirstAsync: async (sql,...args) => sqlite.prepare(sql).get(...args) ?? null,
    getAllAsync: async (sql,...args) => sqlite.prepare(sql).all(...args),
    closeAsync: async () => sqlite.close(),
    withTransactionAsync: async work => {
      sqlite.exec('BEGIN'); try { await work(); sqlite.exec('COMMIT'); } catch(error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
  return { openDatabaseAsync: async () => db,
    __reopen: () => { sqlite.close(); sqlite = new DatabaseSync(filename); sqlite.exec('PRAGMA foreign_keys=ON'); },
    __cleanup: () => { sqlite.close(); fs.rmSync(directory,{recursive:true}); } };
});
jest.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256:'sha256' } }));
const { createTransferStore } = require('./store');
const { objectPath } = require('./types');
const { inReadTransaction } = require('@/database/client');
const bridge = require('expo-sqlite');
afterAll(() => bridge.__cleanup());

test('transfer state survives SQLite close/reopen without a local business or schema migration', async () => {
  const actor = 'a7000000-0000-0000-0000-000000000001';
  const project = 'https://synthetic.invalid';
  const row = { version:1,project,actor_user_id:actor,transfer_actor_id:actor,
    id:'d7000000-0000-0000-0000-000000000001',business_id:'b7000000-0000-0000-0000-000000000001',
    entity_type:'businesses',entity_id:'b7000000-0000-0000-0000-000000000001',name:'synthetic.pdf',mime_type:'application/pdf',
    size_bytes:8,expected_sha256:'a'.repeat(64),source_key:'source-content-hash',status:'uploading',direction:'upload',attempts:1,failure:null,updated_at:'2026-12-04T00:00:00Z' };
  row.object_path = objectPath(row);
  const schemaBefore = await inReadTransaction(db => db.getFirstAsync('SELECT max(version) AS version FROM schema_migrations'));
  await createTransferStore(project,actor).put(row); bridge.__reopen();
  const restored = createTransferStore(project,actor);
  expect(await restored.get(row.id)).toEqual(row);
  await restored.put({...row,status:'failed',failure:'permission',attempts:2}); bridge.__reopen();
  expect((await createTransferStore(project,actor).list())[0].failure).toBe('permission');
  expect(await createTransferStore('https://another.invalid',actor).list()).toEqual([]);
  expect(await createTransferStore(project,'a7000000-0000-0000-0000-000000000002').list()).toEqual([]);
  const schemaAfter = await inReadTransaction(db => db.getFirstAsync('SELECT max(version) AS version FROM schema_migrations'));
  expect(schemaAfter).toEqual(schemaBefore);
  expect(await inReadTransaction(db => db.getFirstAsync("SELECT count(*) AS count FROM app_settings WHERE key LIKE 'cloud_attachment_v1:%'"))).toEqual({count:1});
});
