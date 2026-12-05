import { inReadTransaction, inWriteTransaction } from '@/database/client';
import { assertUuid, objectPath, type Transfer, type TransferStore } from './types';

/** Namespaced NULL-business app_settings rows: cloud IDs need not exist in local businesses. */
export function createTransferStore(project: string, actor: string): TransferStore {
  assertUuid(actor);
  const prefix = `cloud_attachment_v1:${encodeURIComponent(project)}:${actor}:`;
  const decode = (value: string): Transfer => {
    const row = JSON.parse(value) as Transfer;
    if (row.version !== 1 || row.project !== project || row.transfer_actor_id !== actor || row.object_path !== objectPath(row) ||
        !['upload_pending','uploading','download_pending','downloading','client_verified','failed','archived'].includes(row.status) ||
        !['upload','download'].includes(row.direction)) throw new Error('Invalid saved attachment transfer.');
    return row;
  };
  return {
    get: id => { assertUuid(id); return inReadTransaction(async db => {
      const row = await db.getFirstAsync<{ value_json: string }>('SELECT value_json FROM app_settings WHERE business_id IS NULL AND key=? ORDER BY rowid DESC LIMIT 1', prefix + id);
      return row ? decode(row.value_json) : null;
    }); },
    put: async row => {
      decode(JSON.stringify(row));
      await inWriteTransaction(async db => {
        const result = await db.runAsync('UPDATE app_settings SET value_json=?,updated_at=? WHERE business_id IS NULL AND key=?', JSON.stringify(row), row.updated_at, prefix + row.id);
        if (!result.changes) await db.runAsync('INSERT INTO app_settings(key,business_id,value_json,updated_at) VALUES (?,NULL,?,?)', prefix + row.id, JSON.stringify(row), row.updated_at);
      });
    },
    list: () => inReadTransaction(async db => {
      const rows = await db.getAllAsync<{ value_json: string }>('SELECT value_json FROM app_settings WHERE business_id IS NULL AND substr(key,1,?)=? ORDER BY key', prefix.length, prefix);
      return rows.map(row => decode(row.value_json));
    }),
  };
}
