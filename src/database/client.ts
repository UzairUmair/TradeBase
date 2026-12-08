import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';

import { migrations } from './migrations';
import { AccountDatabaseManager, permitsLegacyTestDatabase, validatedAccountIdentity } from './accountScope';
import { discardCommandChange, publishCommittedCommands } from '@/sync/events';

export const DATABASE_NAME = 'tradebase.db';
export const CURRENT_SCHEMA_VERSION = migrations.at(-1)?.version ?? 0;

export type Database = SQLite.SQLiteDatabase;
export type DatabaseTransaction = SQLite.SQLiteDatabase;
export const ACCOUNT_OWNER_SETTING = 'account_owner.v1';
let authorizedBusinesses: ReadonlySet<string> | null = null;

const accountManager = new AccountDatabaseManager<Database>({
  allowLegacyTestDatabase: permitsLegacyTestDatabase(process.env.NODE_ENV),
  compactDatabaseName: Platform.OS === 'web',
  hash: (text) => digestStringAsync(CryptoDigestAlgorithm.SHA256, text),
  open: async (name, scope) => {
      const db = await SQLite.openDatabaseAsync(name);
      try {
        await db.execAsync('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
        await db.execAsync('PRAGMA journal_mode = WAL;');
        await initializeDatabase(db);
        if (scope) {
          const expected = JSON.stringify({ version: 1, projectNamespace: scope.projectNamespace, projectUrl: scope.projectUrl, userId: scope.userId });
          await db.withTransactionAsync(async () => {
            const owners = await db.getAllAsync<{ value_json: string }>('SELECT value_json FROM app_settings WHERE key=?', ACCOUNT_OWNER_SETTING);
            if (!owners.length) {
              const existing = await db.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM businesses');
              if (existing?.count) throw new Error('An existing workspace without verified ownership must remain locked.');
              await db.runAsync('INSERT INTO app_settings(key,business_id,value_json,updated_at) VALUES (?,NULL,?,?)', ACCOUNT_OWNER_SETTING, expected, new Date().toISOString());
            } else if (owners.length !== 1 || owners[0].value_json !== expected) {
              throw new Error('The workspace owner does not match the verified account.');
            }
            await db.execAsync(`
              CREATE TRIGGER IF NOT EXISTS protect_account_owner_update BEFORE UPDATE ON app_settings WHEN OLD.key='account_owner.v1' BEGIN SELECT RAISE(ABORT,'Account ownership is immutable'); END;
              CREATE TRIGGER IF NOT EXISTS protect_account_owner_delete BEFORE DELETE ON app_settings WHEN OLD.key='account_owner.v1' BEGIN SELECT RAISE(ABORT,'Account ownership is immutable'); END;
              CREATE TRIGGER IF NOT EXISTS protect_account_owner_insert BEFORE INSERT ON app_settings WHEN NEW.key='account_owner.v1' AND EXISTS(SELECT 1 FROM app_settings WHERE key='account_owner.v1') BEGIN SELECT RAISE(ABORT,'Account ownership is immutable'); END;
            `);
          });
        }
        return db;
      } catch (error) {
        await db.closeAsync().catch(() => undefined);
        throw error;
      }
  },
});

export const openAccountDatabase = (projectUrl: string, userId: string) => {
  const identity = validatedAccountIdentity(projectUrl, userId);
  if (getAccountScope()?.projectUrl !== identity.projectUrl || getAccountScope()?.userId !== identity.userId) authorizedBusinesses = null;
  return accountManager.openAccountDatabase(identity.projectUrl, identity.userId);
};
export const detachAccountDatabase = () => { authorizedBusinesses = null; return accountManager.detachAccountDatabase(); };
export const getAccountScope = () => accountManager.getAccountScope();
/** Raw handles must not be retained across an account transition. Prefer queue helpers. */
export const getDatabase = () => withQueuedConnection(async db => db);

export function requireAccountScope() {
  const scope = getAccountScope();
  if (!scope) throw new Error('An authenticated account workspace is required for file storage.');
  return scope;
}

export function assertAccountScope(scope: ReturnType<typeof requireAccountScope>): void {
  if (getAccountScope()?.generation !== scope.generation) throw new Error('The account changed during file storage.');
}

/** Install verified active memberships before exposing business data. Null means no membership guard installed. */
export function setAuthorizedBusinesses(ids: readonly string[]): void {
  requireAccountScope();
  if (ids.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))) throw new Error('Invalid authorized business UUID.');
  authorizedBusinesses = new Set(ids);
}

async function assertAuthorizedDatabase(db: Database): Promise<void> {
  const account = getAccountScope();
  if (account) {
    const owners = await db.getAllAsync<{ value_json: string }>('SELECT value_json FROM app_settings WHERE key=?', ACCOUNT_OWNER_SETTING);
    const expected = JSON.stringify({ version: 1, projectNamespace: account.projectNamespace, projectUrl: account.projectUrl, userId: account.userId });
    if (owners.length !== 1 || owners[0].value_json !== expected) throw new Error('The workspace owner does not match the verified account.');
  }
  if (!authorizedBusinesses) return;
  const rows = await db.getAllAsync<{ id: string }>('SELECT id FROM businesses');
  if (rows.some((row) => !authorizedBusinesses!.has(row.id))) throw new Error('The workspace contains a business outside the verified account memberships.');
}

/**
 * Every write workflow uses this process-wide queue and shared connection.
 * Expo's scoped async transaction includes any concurrent query on that same
 * connection; serializing access prevents unrelated operations joining it.
 */
export async function withQueuedConnection<T>(work: (db: Database) => Promise<T>): Promise<T> {
  return accountManager.withQueuedConnection(async (db) => {
    await assertAuthorizedDatabase(db);
    const result = await work(db);
    await assertAuthorizedDatabase(db);
    return result;
  });
}

/** Queue reads too, so they cannot observe uncommitted state on the shared connection.
 * Inside a transaction use the supplied handle; nesting queue helpers would deadlock.
 */
export async function inReadTransaction<T>(work: (db: Database) => Promise<T>): Promise<T> {
  return inWriteTransaction(work);
}

export async function inWriteTransaction<T>(work: (tx: DatabaseTransaction) => Promise<T>): Promise<T> {
  return withQueuedConnection(async (db) => {
    let result!: T;
    try {
      await db.withTransactionAsync(async () => {
        result = await work(db);
        await assertAuthorizedDatabase(db);
      });
    } catch (error) { discardCommandChange(db); throw error; }
    publishCommittedCommands(db);
    return result;
  });
}

export async function initializeDatabase(db: Database): Promise<void> {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
  const row = await db.getFirstAsync<{ version: number }>(
    'SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations',
  );
  let version = row?.version ?? 0;
  for (const migration of migrations) {
    if (migration.version <= version) continue;
    await db.withTransactionAsync(async () => {
      await db.execAsync(migration.sql);
      await db.runAsync(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
        migration.version,
        migration.name,
        new Date().toISOString(),
      );
    });
    version = migration.version;
  }
  if (version !== CURRENT_SCHEMA_VERSION) {
    throw new Error(`Database schema ${version} is newer than this application supports (${CURRENT_SCHEMA_VERSION}).`);
  }
}
