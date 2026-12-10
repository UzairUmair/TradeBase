import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, realpath, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable, Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const project = 'rkwkthhdjbxkmypsvbic';
const repo = fileURLToPath(new URL('../', import.meta.url));
const stamp = () => new Date().toISOString();
const inventory = `select coalesce(jsonb_agg(jsonb_build_object('bucket',bucket_id,'path',name,
  'size',metadata->>'size','etag',metadata->>'eTag','metadata',metadata,'updatedAt',updated_at,
  'version',to_jsonb(o)->>'version') order by bucket_id,name),'[]') from storage.objects o`;
const evidence = `select jsonb_build_object('businesses',(select count(*) from public.businesses),
  'operations',(select count(*) from public.operations),
  'documents',(select count(*) from public.financial_documents),
  'journals',(select count(*) from public.journal_entries),
  'journalLines',(select count(*) from public.journal_lines),
  'debits',(select coalesce(sum(debit_minor),0)::text from public.journal_lines),
  'credits',(select coalesce(sum(credit_minor),0)::text from public.journal_lines),
  'sequenceCount',(select count(*) from pg_sequences where schemaname in ('public','app_private')),
  'unbalanced',(select count(*) from (
    select j.business_id,j.id from public.journal_entries j left join public.journal_lines l
    on (l.business_id,l.journal_entry_id)=(j.business_id,j.id) where j.state='posted'
    group by j.business_id,j.id having count(l.journal_entry_id)<2 or
    coalesce(sum(l.debit_minor),0)<>coalesce(sum(l.credit_minor),0)
  ) invalid))`;
const stop = code => { throw new Error(code); };
const pgOptions = ['-X', '-qAt', '-w', '-v', 'ON_ERROR_STOP=1'];
const local = process.env.TRADEBASE_BACKUP_LOCAL_FIXTURE === '1';
const configured = process.env.TRADEBASE_BACKUP_ROOT;
const age = process.env.TRADEBASE_BACKUP_AGE;
const recipient = process.env.TRADEBASE_BACKUP_RECIPIENT;
const storageSecret = process.env.TRADEBASE_BACKUP_STORAGE_KEY;
const sourceUrl = local ? process.env.TRADEBASE_BACKUP_FIXTURE_URL : `https://${project}.supabase.co`;
const pg = name => join(process.env.TRADEBASE_BACKUP_PG_BIN, process.platform === 'win32' ? name + '.exe' : name);
const dbEnv = { ...process.env, PGCLIENTENCODING: 'UTF8', PGCONNECT_TIMEOUT: '15', PGAPPNAME: 'tradebase_operator_backup', PGTZ: 'UTC' };
delete dbEnv.TRADEBASE_BACKUP_STORAGE_KEY;
delete dbEnv.PGSERVICE;
delete dbEnv.PGSERVICEFILE;
delete dbEnv.PGHOSTADDR;
const toolEnv = { ...dbEnv };
for (const key of Object.keys(toolEnv)) if (key.startsWith('PG')) delete toolEnv[key];

function launch(exe, args, env = toolEnv) {
  const child = spawn(exe, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const done = new Promise((ok, reject) => {
    child.once('error', () => reject(new Error('tool_start_failed')));
    child.once('close', code => code === 0 ? ok() : reject(new Error('tool_exit_failed')));
  });
  // A child can fail as soon as it starts, before its caller awaits its status.
  void done.catch(() => {});
  child.stdin.on('error', () => {});
  return { child, done };
}

async function query(sql, env = dbEnv) {
  const { child, done } = launch(pg('psql'), [...pgOptions, '-c', sql], env);
  child.stdin.end();
  const chunks = [];
  let length = 0;
  try {
    for await (const bytes of child.stdout) {
      length += bytes.length;
      if (length > 32 * 1024 * 1024) stop('inventory_too_large');
      chunks.push(bytes);
    }
    await done;
    return JSON.parse(Buffer.concat(chunks).toString());
  } finally { if (child.exitCode === null) child.kill(); }
}

async function encrypt(stream, target, transforms = []) {
  const { child, done } = launch(age, ['-r', recipient, '-o', target]);
  child.stdout.resume();
  try { await Promise.all([pipeline(stream, ...transforms, child.stdin), done]); }
  finally { if (child.exitCode === null) child.kill(); }
}

async function exportDatabase(folder) {
  const { child, done } = launch(pg('psql'), pgOptions, dbEnv);
  const lines = createInterface({ input: child.stdout });
  const nextLine = lines[Symbol.asyncIterator]();
  const read = async () => (await nextLine.next()).value;
  child.stdin.write(`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
    SELECT pg_export_snapshot();
    ${inventory};
    ${evidence};
    SELECT jsonb_build_object('database',current_database(),'serverVersion',current_setting('server_version'),
      'roles',(select jsonb_agg((to_jsonb(r)-'rolpassword') order by rolname) from pg_roles r),
      'memberships',(select jsonb_agg(jsonb_build_object('role',pg_get_userbyid(roleid),
        'member',pg_get_userbyid(member),'admin',admin_option) order by roleid,member) from pg_auth_members));
  `);
  try {
    const snapshot = await read();
    if (!/^[0-9a-f]+-[0-9a-f]+-\d+$/i.test(snapshot ?? '')) stop('snapshot_unavailable');
    const objects = JSON.parse(await read());
    const databaseEvidence = JSON.parse(await read());
    const database = JSON.parse(await read());
    if (database.database !== process.env.PGDATABASE) stop('database_identity_mismatch');
    const dump = launch(pg('pg_dump'), ['-w', '-Fc', '--no-subscriptions', '--snapshot=' + snapshot], dbEnv);
    dump.child.stdin.end();
    try {
      await Promise.all([encrypt(dump.child.stdout, join(folder, 'database.dump.age')), dump.done]);
    } finally { if (dump.child.exitCode === null) dump.child.kill(); }
    child.stdin.end('ROLLBACK;\n');
    await done;
    return { objects, database, databaseEvidence };
  } finally { lines.close(); if (child.exitCode === null) child.kill(); }
}

const objectUrl = object => {
  const segments = [object.bucket, ...object.path.split('/')];
  if (segments.some(part => typeof part !== 'string' || !part || part === '.' || part === '..')) stop('unsupported_object_path');
  return sourceUrl + '/storage/v1/object/authenticated/' + segments.map(encodeURIComponent).join('/');
};
async function exportStorage(objects, folder) {
  if (!Array.isArray(objects) || objects.length > 100_000) stop('invalid_storage_inventory');
  if (objects.length && !storageSecret) stop('storage_access_missing');
  const entries = [];
  for (const [index, object] of objects.entries()) {
    const expected = Number(object.size);
    if (!/^\d+$/.test(object.size ?? '') || !Number.isSafeInteger(expected)) stop('invalid_storage_size');
    const response = await fetch(objectUrl(object), { redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(120_000), headers: { apikey: storageSecret, Authorization: `Bearer ${storageSecret}` } });
    const etag = response.headers.get('etag');
    if (!response.ok || !response.body || (object.etag && (!etag || etag.replaceAll('"', '') !== object.etag.replaceAll('"', '')))) {
      await response.body?.cancel();
      stop('storage_object_missing_or_changed');
    }
    const file = `object-${index}.age`;
    const hash = createHash('sha256');
    let size = 0;
    const verify = new Transform({ transform(chunk, _encoding, next) {
      size += chunk.length;
      if (size > expected) return next(new Error('storage_object_changed'));
      hash.update(chunk);
      next(null, chunk);
    } });
    await encrypt(Readable.fromWeb(response.body), join(folder, file), [verify]);
    if (size !== expected) stop('storage_object_changed');
    entries.push({ ...object, file, size, sha256: hash.digest('hex'), capturedAt: stamp() });
  }
  return entries;
}

const output = result => console.log(JSON.stringify(result));
const writeStatus = async (root, name, value) => {
  const pending = join(root, '.' + randomUUID() + '.json');
  await writeFile(pending, JSON.stringify(value) + '\n', { flag: 'wx' });
  await rename(pending, join(root, name + '.json'));
};
function isOutside(base, path) {
  const rel = relative(base, path);
  return isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep);
}

function outsideRepo(path) {
  if (!isOutside(repo, path)) stop('private_paths_must_be_outside_repo');
  return path;
}

async function backup(root) {
  if (!recipient) stop('source_configuration_missing');
  const direct = process.env.PGHOST === `db.${project}.supabase.co`;
  const sessionPooler = /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(process.env.PGHOST ?? '') &&
    process.env.PGUSER?.endsWith('.' + project) && process.env.PGPORT === '5432';
  if (!local && (!direct && !sessionPooler || process.env.PGDATABASE !== 'postgres')) stop('source_project_mismatch');
  if (local ? process.env.PGHOST !== '127.0.0.1' : dbEnv.PGSSLMODE !== 'verify-full') stop('source_connection_policy');
  const id = 'backup-' + stamp().replaceAll(':', '').replaceAll('.', '') + '-' + randomUUID().slice(0, 8);
  const pending = join(root, '.' + id);
  const startedAt = stamp();
  await mkdir(pending);
  try {
    const { objects, database, databaseEvidence } = await exportDatabase(pending);
    const storage = await exportStorage(objects, pending);
    if (JSON.stringify(await query(inventory)) !== JSON.stringify(objects)) stop('storage_inventory_changed');
    if (databaseEvidence.unbalanced) stop('source_financial_integrity_failed');
    const git = launch('git', ['-C', repo, 'rev-parse', 'HEAD']);
    git.child.stdin.end();
    let revision = '';
    for await (const bytes of git.child.stdout) revision += bytes;
    await git.done;
    const manifest = { version: 1, project: local ? 'local-fixture' : project, startedAt, finishedAt: stamp(),
      database, databaseEvidence, storage, repositoryRevision: revision.trim(),
      externalDependencies: ['Firebase project tradebase-5a52c', 'firebase-session Edge Function', 'Supabase-managed Auth and Storage'] };
    await encrypt(Readable.from([JSON.stringify(manifest)]), join(pending, 'manifest.age'));
    const files = ['manifest.age', 'database.dump.age', ...storage.map(object => object.file)];
    let bytes = 0;
    for (const file of files) bytes += (await stat(join(pending, file))).size;
    await rename(pending, join(root, id));
    const result = { id, time: stamp(), bytes, objects: storage.length, state: 'succeeded', scope: manifest.project };
    await writeStatus(root, 'last-success', result);
    return result;
  } finally { await rm(pending, { recursive: true, force: true }); }
}

async function decrypt(folder, name, identity, destination) {
  const { child, done } = launch(age, ['-d', '-i', identity, join(folder, name)]);
  child.stdin.end();
  try { await Promise.all([pipeline(child.stdout, destination), done]); }
  finally { if (child.exitCode === null) child.kill(); }
}

async function restore(root, id, identityPath) {
  if (!/^backup-[0-9TZ-]+-[0-9a-f]{8}$/.test(id ?? '') || process.env.PGHOST !== '127.0.0.1' ||
    !/^tradebase_restore_[a-z0-9_]+$/.test(process.env.PGDATABASE ?? '')) stop('restore_requires_new_loopback_database');
  const folder = await realpath(join(root, id));
  if (relative(root, folder) !== id) stop('invalid_restore_point');
  const identity = outsideRepo(await realpath(identityPath));
  if (!isOutside(root, identity)) stop('keep_identity_outside_backup_root');
  const manifestChunks = [];
  let manifestBytes = 0;
  await decrypt(folder, 'manifest.age', identity, new Writable({ write(buffer, _encoding, next) {
    manifestBytes += buffer.length;
    if (manifestBytes > 32 * 1024 * 1024) return next(new Error('manifest_too_large'));
    manifestChunks.push(buffer);
    next();
  } }));
  const manifest = JSON.parse(Buffer.concat(manifestChunks).toString('utf8'));
  if (manifest.version !== 1 || !Array.isArray(manifest.storage) ||
    manifest.project !== (local ? 'local-fixture' : project)) stop('invalid_manifest');
  for (const [index, object] of manifest.storage.entries()) {
    if (object.file !== `object-${index}.age`) stop('invalid_manifest_filename');
    let size = 0;
    const hash = createHash('sha256');
    await decrypt(folder, object.file, identity, new Writable({ write(buffer, _encoding, next) {
      size += buffer.length; hash.update(buffer); next();
    } }));
    if (size !== object.size || hash.digest('hex') !== object.sha256) stop('restore_object_integrity_failed');
  }
  const create = launch(pg('createdb'), ['-w', '--template=template0', process.env.PGDATABASE], dbEnv);
  create.child.stdin.end(); create.child.stdout.resume();
  await create.done;
  const loader = launch(pg('pg_restore'), ['-w', '--exit-on-error', '--single-transaction', '-d', process.env.PGDATABASE], dbEnv);
  loader.child.stdout.resume();
  try { await Promise.all([decrypt(folder, 'database.dump.age', identity, loader.child.stdin), loader.done]); }
  finally { if (loader.child.exitCode === null) loader.child.kill(); }
  const actual = await query(evidence);
  const actualStorage = await query(inventory);
  if (JSON.stringify(actual) !== JSON.stringify(manifest.databaseEvidence) || actual.unbalanced) stop('restore_financial_integrity_failed');
  if (actualStorage.length !== manifest.storage.length || actualStorage.some((row, index) => {
    const copied = manifest.storage[index];
    return row.bucket !== copied.bucket || row.path !== copied.path || Number(row.size) !== copied.size ||
      row.etag !== copied.etag || row.version !== copied.version || row.updatedAt !== copied.updatedAt ||
      JSON.stringify(row.metadata) !== JSON.stringify(copied.metadata);
  })) stop('restore_storage_metadata_mismatch');
  const result = { id, time: stamp(), state: 'verified', databases: 1, storageObjects: manifest.storage.length, scope: manifest.project };
  await writeStatus(root, 'last-restore', result);
  return result;
}

let root, lock, ownsLock = false;
const [mode, restoreId, identity] = process.argv.slice(2);
try {
  if (!configured || !isAbsolute(configured) || !age || !process.env.TRADEBASE_BACKUP_PG_BIN) stop('operator_config_missing');
  root = outsideRepo(await realpath(resolve(configured)));
  if (process.platform !== 'win32' && ((await stat(root)).mode & 0o077)) stop('backup_root_not_private');
  if (mode === 'status') {
    for (const name of ['last-attempt', 'last-success', 'last-restore']) {
      const state = await readFile(join(root, name + '.json'), 'utf8').then(JSON.parse, () => null);
      output({ name, state });
    }
    output({ retained: (await readdir(root, { withFileTypes: true })).filter(item =>
      item.isDirectory() && /^backup-[0-9TZ-]+-[0-9a-f]{8}$/.test(item.name)).map(item => item.name).sort() });
  } else {
    lock = join(root, '.active');
    await mkdir(lock);
    ownsLock = true;
    if (mode === 'backup') {
      await writeStatus(root, 'last-attempt', { time: stamp(), state: 'running' });
      const result = await backup(root);
      await writeStatus(root, 'last-attempt', result);
      output(result);
    } else if (mode === 'restore') output(await restore(root, restoreId, identity));
    else stop('unknown_operator_command');
  }
} catch (error) {
  const code = /^[a-z_]{5,65}$/.test(error.message) ? error.message : 'operator_run_failed';
  const failure = { time: stamp(), state: 'failed', code };
  if (ownsLock && mode === 'backup') await writeStatus(root, 'last-attempt', failure).catch(() => {});
  output(failure);
  process.exitCode = 1;
} finally { if (ownsLock) await rmdir(lock); }
