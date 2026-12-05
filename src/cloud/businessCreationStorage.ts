import { inReadTransaction, inWriteTransaction } from '@/database/client';
import { businessOperationKey, validateBusinessCreation, type BusinessCreationStorage } from './businessCreation';
import type { CloudAccountScope } from './client';
import type { Database } from '@/database/client';

async function read(db: Database, scope: CloudAccountScope) {
  const row = await db.getFirstAsync<{ value: string }>('SELECT value_json AS value FROM app_settings WHERE business_id IS NULL AND key=? ORDER BY rowid DESC LIMIT 1', businessOperationKey(scope));
  if (!row) return null;
  try { return validateBusinessCreation(JSON.parse(row.value), scope); }
  catch { throw new Error('Saved cloud business operation is invalid. Resolve it before creating another.'); }
}

// Device metadata only. No financial tables, local business identifiers or credentials.
// Existing Expo SQLite persistence handles native and web; never fall back to memory.
export const businessCreationStorage: BusinessCreationStorage = {
  read: (scope) => inReadTransaction((db) => read(db, scope)),
  update: (scope, change) => inWriteTransaction(async (db) => {
    const next = validateBusinessCreation(change(await read(db, scope)), scope);
    const key = businessOperationKey(scope);
    const value = JSON.stringify(next);
    const now = new Date().toISOString();
    const updated = await db.runAsync('UPDATE app_settings SET value_json=?,updated_at=? WHERE business_id IS NULL AND key=?', value, now, key);
    if (!updated.changes) await db.runAsync('INSERT INTO app_settings (key,business_id,value_json,updated_at) VALUES (?,NULL,?,?)', key, value, now);
    return next;
  }),
};
