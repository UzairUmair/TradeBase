// Run against the existing disposable PostgreSQL harness and a synthetic
// source database created by sync-production.measure.js --pilot.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';

const seed = process.argv[2];
if (!/^tradebase_test_sync_[0-9a-f]+$/.test(seed ?? '')) throw new Error('Provide a synthetic pilot database.');
const runtime = JSON.parse(await readFile(process.env.TRADEBASE_SYNC_PG_RUNTIME, 'utf8'));
const dir = await mkdtemp(join(process.env.LOCALAPPDATA, 'TradeBaseBackupTest-'));
const sid = execFileSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' }).match(/S-1-[\d-]+/)?.[0];
if (!sid) throw new Error('Unable to find the current Windows user.');
execFileSync('icacls.exe', [dir, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`, '*S-1-5-18:(OI)(CI)F'], { stdio: 'ignore' });
const backups = join(dir, 'archives'), keys = join(dir, 'keys');
await Promise.all([mkdir(backups), mkdir(keys)]);
const identity = join(keys, 'fixture-identity.txt');
const ageTools = process.env.TRADEBASE_BACKUP_AGE_BIN;
const keygen = join(ageTools, 'age-keygen.exe');
execFileSync(keygen, ['-o', identity], { stdio: 'ignore' });
const recipient = execFileSync(keygen, ['-y', identity], { encoding: 'utf8' }).trim();
const source = 'tradebase_backup_fixture_' + randomUUID().slice(0, 8);
const env = { ...process.env, PGHOST: '127.0.0.1', PGPORT: String(runtime.port), PGUSER: 'postgres',
  PGDATABASE: source, PGPASSWORD: (await readFile(runtime.passwordFile, 'utf8')).trim(),
  TRADEBASE_BACKUP_PG_BIN: runtime.bin, TRADEBASE_BACKUP_AGE: join(ageTools, 'age.exe'),
  TRADEBASE_BACKUP_RECIPIENT: recipient, TRADEBASE_BACKUP_ROOT: backups,
  TRADEBASE_BACKUP_LOCAL_FIXTURE: '1', TRADEBASE_BACKUP_STORAGE_KEY: 'synthetic-fixture-only' };
const pg = (program, args) => execFileSync(join(runtime.bin, program + '.exe'), args, { env, stdio: 'ignore' });
pg('createdb', ['-w', '--template=' + seed, source]);
pg('psql', ['-X', '-w', '-v', 'ON_ERROR_STOP=1', '-c', `insert into storage.buckets(id,name) values('fixture','fixture');
  insert into storage.objects(bucket_id,name,metadata) values('fixture',convert_from(decode('6163636f756e742fd984d988daafd9882e62696e','hex'),'UTF8'),
    jsonb_build_object('size',5,'eTag','"fixture-version"'));`]);
let available = true;
const server = createServer((req, res) => {
  if (available && req.url === '/storage/v1/object/authenticated/fixture/account/' + encodeURIComponent('لوگو.bin') &&
    req.headers.authorization === 'Bearer synthetic-fixture-only') {
    res.writeHead(200, { ETag: '"fixture-version"' }).end('bytes');
  } else res.writeHead(404).end();
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
env.TRADEBASE_BACKUP_FIXTURE_URL = 'http://127.0.0.1:' + server.address().port;
function run(args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['scripts/operator-backup.mjs', ...args], {
      env: { ...env, ...options }, windowsHide: true,
    });
    let out = '';
    child.stdout.on('data', bytes => { out += bytes; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, data: out.trim().split('\n').filter(Boolean).map(JSON.parse) }));
  });
}
try {
  const captured = await run(['backup']);
  assert.equal(captured.code, 0, JSON.stringify(captured.data));
  const [point] = captured.data;
  assert.equal(point.objects, 1);
  const restored = await run(['restore', point.id, identity], {
    PGDATABASE: 'tradebase_restore_' + randomUUID().slice(0, 8),
  });
  assert.equal(restored.code, 0, JSON.stringify(restored.data));
  assert.equal(restored.data[0].storageObjects, 1);
  available = false;
  const rejected = await run(['backup']);
  assert.equal(rejected.code, 1);
  assert.equal(rejected.data[0].code, 'storage_object_missing_or_changed');
  const status = await run(['status']);
  assert.equal(status.code, 0);
  assert.deepEqual(status.data.at(-1).retained, [point.id]);
  console.log(JSON.stringify({ backup: point, restore: restored.data[0], failedRunPreservedBackup: true, fixtureDirectory: dir }));
} finally { server.close(); }
