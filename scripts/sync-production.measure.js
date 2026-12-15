/*
 * Opt-in native PostgreSQL + loopback HTTP measurement harness.
 * Usage: node scripts/sync-production.measure.js
 * Pilot gate: node scripts/sync-production.measure.js --pilot
 * The isolated database is intentionally retained for inspection.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');

const repo = path.resolve(__dirname, '..');
const pilot = process.argv.includes('--pilot');
const runtimePath = process.env.TRADEBASE_SYNC_PG_RUNTIME || path.join(os.tmpdir(), 'opencode', 'phase4b-runtime.json');
const runtime = JSON.parse(fs.readFileSync(runtimePath, 'utf8'));
const psql = path.join(runtime.bin, 'psql.exe');
const createdb = path.join(runtime.bin, 'createdb.exe');
const dbName = `tradebase_test_sync_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const password = fs.readFileSync(runtime.passwordFile, 'utf8').trim();
const env = { ...process.env, PGPASSWORD: password, PGCONNECT_TIMEOUT: '5', PGOPTIONS: '-c client_min_messages=warning -c statement_timeout=30000 -c lock_timeout=10000' };

function run(binary, args, label) {
  const result = spawnSync(binary, args, { cwd: repo, env, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(`${label} failed (${result.status}):\n${result.stdout || ''}${result.stderr || ''}`);
  return result.stdout;
}

const connection = ['-X', '-w', '-h', '127.0.0.1', '-p', String(runtime.port), '-U', 'postgres', '-d', dbName, '-v', 'ON_ERROR_STOP=1', '-q'];
run(createdb, ['-w', '-h', '127.0.0.1', '-p', String(runtime.port), '-U', 'postgres', dbName], 'createdb');
try {
  run(psql, [...connection, '-f', path.join(repo, 'api/supabase/tests/bootstrap-native.sql')], 'native bootstrap');
  // The broad fixtures exercise transfers and commands outside the pilot.
  // The pilot fixture exercises the application against the closed-by-default gate.
  const pilotMigration = '202612100043_sync_financial_pilot_gate.sql';
  const enrollmentMigration = '202612100046_sync_pilot_phone_nomination.sql';
  const migrations = fs.readdirSync(path.join(repo, 'api/supabase/migrations'))
    .filter(file => file.endsWith('.sql') && (pilot ? file <= enrollmentMigration : file < pilotMigration)).sort();
  for (const file of migrations) {
    run(psql, [...connection, '-f', path.join(repo, 'api/supabase/migrations', file)], file);
  }

  const evidence = path.join(os.tmpdir(), 'opencode', `${dbName}.json`);
  fs.mkdirSync(path.dirname(evidence), { recursive: true });
  const jest = path.join(repo, 'node_modules/jest/bin/jest.js');
  const pattern = pilot ? '^scoped financial pilot ' : '^(?!scoped financial pilot )';
  const result = spawnSync(process.execPath, [jest, '--runInBand', '--runTestsByPath', path.join(repo, 'scripts/sync-production.jest.cjs'), '--testRegex', 'scripts/sync-production\\.jest\\.cjs$', '--testNamePattern', pattern, '--config', path.join(repo, 'package.json')], {
    cwd: repo, env: { ...env, TRADEBASE_SYNC_PG_BIN: runtime.bin, TRADEBASE_SYNC_PG_PORT: String(runtime.port), TRADEBASE_SYNC_PG_DB: dbName, TRADEBASE_SYNC_EVIDENCE: evidence }, encoding: 'utf8', windowsHide: true,
  });
  process.stdout.write(result.stdout || ''); process.stderr.write(result.stderr || '');
  if (result.status !== 0) throw new Error(`Measurement suite failed (${result.status}).`);
  process.stdout.write(`\nIsolated native PostgreSQL database retained: ${dbName}\nEvidence: ${evidence}\n`);
} catch (error) {
  process.stderr.write(`Measurement harness failed; database retained for diagnosis: ${dbName}\n`);
  throw error;
}
