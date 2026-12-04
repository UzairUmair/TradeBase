import * as SQLite from 'expo-sqlite';

import { migrations } from './migrations';

export const DATABASE_NAME = 'tradebase.db';
export const CURRENT_SCHEMA_VERSION = migrations.at(-1)?.version ?? 0;

export type Database = SQLite.SQLiteDatabase;
export type DatabaseTransaction = SQLite.SQLiteDatabase;

let databasePromise: Promise<Database> | undefined;
let writeTail: Promise<void> = Promise.resolve();

/** Open once per JS runtime. WAL and FK enforcement are configured per connection. */
export async function getDatabase(): Promise<Database> {
  if (!databasePromise) {
    databasePromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DATABASE_NAME);
      try {
        await db.execAsync('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
        await db.execAsync('PRAGMA journal_mode = WAL;');
        await initializeDatabase(db);
        return db;
      } catch (error) {
        await db.closeAsync().catch(() => undefined);
        throw error;
      }
    })().catch((error: unknown) => {
      databasePromise = undefined;
      throw error;
    });
  }
  return databasePromise;
}

/**
 * Every write workflow uses this process-wide queue and shared connection.
 * Expo's scoped async transaction includes any concurrent query on that same
 * connection; serializing access prevents unrelated operations joining it.
 */
export async function withQueuedConnection<T>(work: (db: Database) => Promise<T>): Promise<T> {
  let release!: () => void;
  const previous = writeTail;
  writeTail = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  try {
    const db = await getDatabase();
    return await work(db);
  } finally {
    release();
  }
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
    await db.withTransactionAsync(async () => {
      result = await work(db);
    });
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
