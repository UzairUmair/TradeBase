import * as SQLite from 'expo-sqlite';
import { CURRENT_SCHEMA_VERSION, inReadTransaction, inWriteTransaction, withQueuedConnection, type Database } from '@/database/client';
import { checkDatabaseIntegrity } from '@/database/integrity';

export const MAX_BACKUP_BYTES = 32 * 1024 * 1024;
export interface BackupPreview { businesses: { id: string; name: string }[]; schemaVersion: number; bytes: number }
export interface BackupEvent { at: string; action: 'export_requested' | 'restored'; name: string }

export async function backupHistory(): Promise<BackupEvent[]> {
  return inReadTransaction(async db => {
    const row = await db.getFirstAsync<{ value: string }>("SELECT value_json AS value FROM app_settings WHERE business_id IS NULL AND key='backup_history' ORDER BY rowid DESC LIMIT 1");
    return row ? JSON.parse(row.value) as BackupEvent[] : [];
  });
}

export async function recordBackupEvent(action: BackupEvent['action'], name: string): Promise<void> {
  await inWriteTransaction(async db => {
    const now = new Date().toISOString();
    const row = await db.getFirstAsync<{ value: string }>("SELECT value_json AS value FROM app_settings WHERE business_id IS NULL AND key='backup_history' ORDER BY rowid DESC LIMIT 1");
    const events = [{ at: now, action, name }, ...(row ? JSON.parse(row.value) as BackupEvent[] : [])].slice(0, 50);
    const value = JSON.stringify(events);
    const result = await db.runAsync("UPDATE app_settings SET value_json=?,updated_at=? WHERE business_id IS NULL AND key='backup_history'", value, now);
    if (!result.changes) await db.runAsync("INSERT INTO app_settings (key,business_id,value_json,updated_at) VALUES ('backup_history',NULL,?,?)", value, now);
  });
}

// A serialized snapshot includes committed WAL content; the in-memory copy uses rollback mode.
async function openSnapshot(bytes: Uint8Array): Promise<Database> {
  if (bytes.length < 100 || bytes.length > MAX_BACKUP_BYTES || String.fromCharCode(...bytes.slice(0, 16)) !== 'SQLite format 3\0') throw new Error('Choose a TradeBase SQLite backup no larger than 32 MiB.');
  const copy = bytes.slice(); copy[18] = 1; copy[19] = 1;
  return SQLite.deserializeDatabaseAsync(copy);
}

async function validateSnapshot(source: Database, current: Database, bytes: number): Promise<BackupPreview> {
  const version = await source.getFirstAsync<{ version: number }>('SELECT MAX(version) AS version FROM schema_migrations');
  if (version?.version !== CURRENT_SCHEMA_VERSION) throw new Error('Backup schema version does not match this app.');
  const schema = (db: Database) => db.getAllAsync("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name");
  if (JSON.stringify(await schema(source)) !== JSON.stringify(await schema(current))) throw new Error('Backup structure does not match TradeBase.');
  if (!(await checkDatabaseIntegrity(source)).ok) throw new Error('Backup failed database or accounting integrity checks.');
  const businesses = await source.getAllAsync<{ id: string; name: string }>('SELECT id,name FROM businesses WHERE archived_at IS NULL ORDER BY name');
  return { businesses, schemaVersion: version.version, bytes };
}

/** Entire workspace, including all businesses. No encryption or external file delivery is implied. */
export async function createBackup(): Promise<Uint8Array> {
  return withQueuedConnection(async db => {
    if (!(await checkDatabaseIntegrity(db)).ok) throw new Error('Database integrity checks failed; backup was not generated.');
    const bytes = await db.serializeAsync();
    if (bytes.length > MAX_BACKUP_BYTES) throw new Error('Workspace exceeds the 32 MiB backup limit.');
    return bytes;
  });
}

export async function previewBackup(bytes: Uint8Array): Promise<BackupPreview> {
  return withQueuedConnection(async current => {
    const source = await openSnapshot(bytes);
    try { return await validateSnapshot(source, current, bytes.length); }
    finally { await source.closeAsync(); }
  });
}

/** Only call after an explicit UI confirmation: this replaces the whole workspace. */
export async function restoreBackup(bytes: Uint8Array): Promise<BackupPreview> {
  return withQueuedConnection(async current => {
    const source = await openSnapshot(bytes);
    try {
      const preview = await validateSnapshot(source, current, bytes.length);
      // SQLite's backup API copies in a transaction and rolls back an incomplete copy.
      await SQLite.backupDatabaseAsync({ sourceDatabase: source, destDatabase: current });
      await current.execAsync('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
      return preview;
    } finally { await source.closeAsync(); }
  });
}
