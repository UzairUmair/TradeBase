import * as SQLite from 'expo-sqlite';
import { assertAccountScope, CURRENT_SCHEMA_VERSION, getAccountScope, initializeDatabase, inReadTransaction, inWriteTransaction, withQueuedConnection, type Database } from '@/database/client';
import { assertBackupAccountOwner } from './backupAccountPolicy';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { checkDatabaseIntegrity } from '@/database/integrity';
import { retainRecoverySnapshot } from './fileTransport';
import { attachmentRows, assertAttachmentEntity } from './attachmentService';
import { readAttachmentBytes, storeAttachmentBytes } from './attachmentStorage';
import { MAX_ATTACHMENT_COUNT, MAX_ATTACHMENT_TOTAL_BYTES, verifyAttachment } from './attachmentValidation';
import { decodeWorkspaceArchive, encodeWorkspaceArchive, isWorkspaceArchive, type ArchiveFile } from './workspaceArchive';
import { assertSyncHistoryPreserved, guardPortableRestore, portableRestoreReviewIds } from '@/sync/restorePolicy';
import { BUSINESS_LOGO_SETTING, MAX_BUSINESS_LOGO_BYTES, validateOptimizedBusinessLogo } from './businessLogoPolicy';

export const MAX_BACKUP_BYTES = 32 * 1024 * 1024;
export interface BackupPreview { businesses: { id: string; name: string }[]; schemaVersion: number; bytes: number; externalAttachments: 'included' | 'excluded'; attachmentCount: number; recoveryLocation?: string; billingReviewIds?: string[] }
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
  const account = typeof getAccountScope === 'function' ? getAccountScope() : null;
  if (account) {
    const owners = await source.getAllAsync<{ value_json: string }>("SELECT value_json FROM app_settings WHERE key='account_owner.v1'");
    const ids = await source.getAllAsync<{ id: string }>('SELECT id FROM businesses');
    let owner: unknown = null;
    try { if (owners.length === 1) owner = JSON.parse(owners[0].value_json); } catch { /* Malformed ownership is rejected. */ }
    assertBackupAccountOwner(owner, { version: 1, projectNamespace: account.projectNamespace, projectUrl: account.projectUrl, userId: account.userId }, ids.map(row => row.id), useAccountSessionStore.getState().businesses.map(business => business.id));
  } else if (process.env.NODE_ENV !== 'test') throw new Error('Verify the account before inspecting a backup.');
  const version = await source.getFirstAsync<{ version: number }>('SELECT MAX(version) AS version FROM schema_migrations');
  if (version && [11, 12, 13, 14, 15].includes(version.version) && version.version < CURRENT_SCHEMA_VERSION) {
    // Upgrade only the in-memory backup copy. The existing exact schema,
    // migration history and integrity checks below still apply.
    await initializeDatabase(source);
  } else if (version?.version !== CURRENT_SCHEMA_VERSION) throw new Error('Backup schema version does not match this app.');
  const schema = (db: Database) => db.getAllAsync("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name");
  if (JSON.stringify(await schema(source)) !== JSON.stringify(await schema(current))) throw new Error('Backup structure does not match TradeBase.');
  const migrationRows = (db: Database) => db.getAllAsync('SELECT version,name FROM schema_migrations ORDER BY version');
  if (JSON.stringify(await migrationRows(source)) !== JSON.stringify(await migrationRows(current))) throw new Error('Backup migration history does not match this app.');
  if (!(await checkDatabaseIntegrity(source)).ok) throw new Error('Backup failed database or accounting integrity checks.');
  const businesses = await source.getAllAsync<{ id: string; name: string }>('SELECT id,name FROM businesses WHERE archived_at IS NULL ORDER BY name');
  return { businesses, schemaVersion: CURRENT_SCHEMA_VERSION, bytes, externalAttachments: 'excluded', attachmentCount: 0 };
}

async function collectFiles(db: Database, supplied?: ArchiveFile[]): Promise<ArchiveFile[]> {
  const rows = await attachmentRows(db);
  if (rows.length > MAX_ATTACHMENT_COUNT) throw new Error('Too many attachments for a portable backup.');
  const logos = new Set<string>();
  const attachments = new Map(rows.map(row => [row.id, row]));
  const settings = await db.getAllAsync<{ business_id: string; value_json: string }>(
    'SELECT business_id,value_json FROM business_settings WHERE key=?', BUSINESS_LOGO_SETTING,
  );
  for (const setting of settings) {
    let id: unknown;
    try { id = JSON.parse(setting.value_json); } catch { /* Malformed references are rejected below. */ }
    if (id === null) continue;
    const row = typeof id === 'string' ? attachments.get(id) : undefined;
    if (!row || row.business_id !== setting.business_id || row.entity_type !== 'business' ||
        row.entity_id !== setting.business_id || row.archived_at !== null || row.size_bytes > MAX_BUSINESS_LOGO_BYTES ||
        !['image/png', 'image/jpeg', 'image/webp'].includes(row.mime_type)) {
      throw new Error('Backup contains an invalid business logo reference.');
    }
    logos.add(row.id);
  }
  const files = new Map<string,Uint8Array>(); const provided = supplied && new Map(supplied.map(f => [f.key,f.bytes]));
  let total = 0;
  for (const row of rows) {
    await assertAttachmentEntity(db,row.business_id,row.entity_type,row.entity_id);
    const bytes = files.get(row.storage_key) ?? (provided ? provided.get(row.storage_key) : await readAttachmentBytes(row.storage_key));
    if (!bytes) throw new Error('Backup is missing a referenced attachment.');
    await verifyAttachment(row,bytes);
    if (logos.has(row.id)) {
      try { validateOptimizedBusinessLogo(bytes); }
      catch { throw new Error('Backup contains invalid business logo bytes.'); }
    }
    if (!files.has(row.storage_key)) { total += bytes.length; files.set(row.storage_key,bytes); }
    if (total > MAX_ATTACHMENT_TOTAL_BYTES) throw new Error('Attachment bytes exceed the 64 MiB backup limit.');
  }
  if (provided && provided.size !== files.size) throw new Error('Backup contains unreferenced attachment files.');
  return Array.from(files,([key,bytes]) => ({ key,bytes }));
}

/** Versioned binary archive with bounded JSON manifest; all registered files, including archived ones. */
export async function createWorkspaceBackup(): Promise<Uint8Array> {
  return withQueuedConnection(async db => {
    const bytes = await db.serializeAsync(); const source = await openSnapshot(bytes);
    try { await validateSnapshot(source,db,bytes.length); return await encodeWorkspaceArchive(bytes,await collectFiles(source)); }
    finally { await source.closeAsync(); }
  });
}

/** Entire workspace, including all businesses. No encryption or external file delivery is implied. */
export async function createBackup(): Promise<Uint8Array> {
  return withQueuedConnection(async db => {
    if ((await attachmentRows(db)).length) throw new Error('Use an attachment-inclusive workspace backup; raw database export would omit files.');
    const bytes = await db.serializeAsync();
    if (bytes.length > MAX_BACKUP_BYTES) throw new Error('Workspace exceeds the 32 MiB backup limit.');
    const snapshot = await openSnapshot(bytes);
    try { await validateSnapshot(snapshot, db, bytes.length); await collectFiles(snapshot, []); }
    finally { await snapshot.closeAsync(); }
    return bytes;
  });
}

export async function previewBackup(bytes: Uint8Array): Promise<BackupPreview> {
  const account = getAccountScope();
  return withQueuedConnection(async current => {
    const archive = isWorkspaceArchive(bytes) ? await decodeWorkspaceArchive(bytes) : null;
    const source = await openSnapshot(archive?.database ?? bytes);
    try {
      const preview = await validateSnapshot(source, current, bytes.length);
      await assertSyncHistoryPreserved(current, source);
      const rows = await attachmentRows(source);
      if (!archive && rows.length) throw new Error('Raw database restore cannot recover attachment bytes. Choose an inclusive workspace backup.');
      await collectFiles(source, archive?.files ?? []);
      const billingReviewIds = account ? await portableRestoreReviewIds(current, source) : [];
      if (account) assertAccountScope(account);
      return { ...preview, billingReviewIds, attachmentCount: rows.length, externalAttachments: archive ? 'included' : 'excluded' };
    }
    finally { await source.closeAsync(); }
  });
}

/** Only call after an explicit UI confirmation: this replaces the whole workspace. */
export async function restoreBackup(bytes: Uint8Array, options: { allowLegacyRaw?: boolean } = {}): Promise<BackupPreview> {
  const account = getAccountScope();
  return withQueuedConnection(async current => {
    const archive = isWorkspaceArchive(bytes) ? await decodeWorkspaceArchive(bytes) : null;
    const source = await openSnapshot(archive?.database ?? bytes);
    try {
      const preview = await validateSnapshot(source, current, bytes.length);
      const rows = await attachmentRows(source);
      if (!archive && rows.length) throw new Error('Raw database restore cannot recover attachment bytes.');
      if (!archive && !options.allowLegacyRaw) throw new Error('Explicitly allow legacy raw database restore before continuing.');
      await assertSyncHistoryPreserved(current, source);
      const billingReviewIds = account ? await portableRestoreReviewIds(current, source) : [];
      if (account) await guardPortableRestore(current, source, account, billingReviewIds);
      const files = await collectFiles(source, archive?.files ?? []);
      const recoveryBytes = await current.serializeAsync();
      if (recoveryBytes.length > MAX_BACKUP_BYTES) throw new Error('Current workspace exceeds the recovery snapshot limit; restore stopped.');
      const recoveryArchive = await encodeWorkspaceArchive(recoveryBytes,await collectFiles(current));
      const recoveryLocation = await retainRecoverySnapshot(recoveryArchive);
      // Stage and read back every immutable key BEFORE the DB becomes live. Old files
      // are never deleted, so interruption here cannot break the current workspace.
      for (const file of files) await storeAttachmentBytes(file.key,file.bytes);
      // SQLite's backup API copies in a transaction and rolls back an incomplete copy.
      if (account) assertAccountScope(account);
      try {
        await SQLite.backupDatabaseAsync({ sourceDatabase: source, destDatabase: current });
        await current.execAsync('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
        // Validate the copied destination while rollback bytes are still available.
        await validateSnapshot(current, source, bytes.length);
      } catch {
        const recovery = await openSnapshot(recoveryBytes);
        try {
          await SQLite.backupDatabaseAsync({ sourceDatabase: recovery, destDatabase: current });
          await current.execAsync('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
        } catch { throw new Error(`Restore failed and automatic rollback failed. The original workspace recovery snapshot is retained at ${recoveryLocation}`); }
        finally { await recovery.closeAsync(); }
        throw new Error(`Restore failed; the original workspace was recovered. Recovery snapshot retained at ${recoveryLocation}`);
      }
      return { ...preview, billingReviewIds, recoveryLocation, attachmentCount: rows.length, externalAttachments: archive ? 'included' : 'excluded' };
    } finally { await source.closeAsync(); }
  });
}
