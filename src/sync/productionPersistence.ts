import { inReadTransaction, inWriteTransaction } from '@/database/client';
import { canonicalJson } from './canonical';
import type { OperationEvidence, PreparedSyncCommand, ProductionAdapterOptions } from './productionAdapter';
import { SyncFailure } from './types';

/** SQLite-side facts consumed by the production adapter. Prepared requests are
 * immutable so a response-loss retry cannot change command bytes or bindings. */
export function createProductionPersistence(): Pick<ProductionAdapterOptions,
  'device' | 'evidence' | 'descendants' | 'resolve' | 'loadPrepared' | 'savePrepared'> {
  return {
    device: row => inReadTransaction(async tx => {
      const saved = await tx.getFirstAsync<{ device_id: string; generation: number; state: string; account_id: string; project_url: string }>(
        'SELECT device_id,generation,state,account_id,project_url FROM sync_device_authority WHERE business_id=?', row.businessId);
      if (!saved || saved.account_id !== row.accountId || saved.project_url !== row.projectUrl || !['registered', 'active'].includes(saved.state) || !Number.isSafeInteger(saved.generation) || saved.generation < 1) {
        throw new SyncFailure('authorization');
      }
      return { deviceId: saved.device_id, deviceGeneration: saved.generation };
    }),
    evidence: row => inReadTransaction(async tx => {
      const saved = await tx.getFirstAsync<{ evidence_json: string }>(
        'SELECT evidence_json FROM sync_operation_evidence WHERE operation_id=? AND business_id=?', row.operationId, row.businessId);
      if (!saved) throw new SyncFailure('unsupported');
      const value = JSON.parse(saved.evidence_json) as OperationEvidence;
      if (canonicalJson(value) !== saved.evidence_json) throw new SyncFailure('integrity');
      return value;
    }),
    descendants: row => inReadTransaction(async tx => {
      const children = await tx.getAllAsync<{ operation_id: string; command_type: string; payload_json: string; local_result_json: string }>(
        `SELECT operation_id,command_type,payload_json,local_result_json FROM sync_outbox
         WHERE parent_operation_id=? AND business_id=? AND status='covered_by_parent' ORDER BY operation_id`, row.operationId, row.businessId);
      const result = [];
      for (const child of children) {
        const saved = await tx.getFirstAsync<{ evidence_json: string }>(
          'SELECT evidence_json FROM sync_operation_evidence WHERE operation_id=? AND business_id=?', child.operation_id, row.businessId);
        if (!saved) throw new SyncFailure('unsupported');
        result.push({ operationId: child.operation_id, commandType: child.command_type, payload: JSON.parse(child.payload_json), result: JSON.parse(child.local_result_json), evidence: JSON.parse(saved.evidence_json) });
      }
      return result;
    }),
    resolve: (row, entityType, localId) => inReadTransaction(async tx => {
      const saved = await tx.getFirstAsync<{ cloud_entity_id: string }>(
        `SELECT cloud_entity_id FROM sync_entity_mappings WHERE project_url=? AND account_id=? AND business_id=? AND entity_type=? AND local_entity_id=?`,
        row.projectUrl, row.accountId, row.businessId, entityType, localId);
      if (!saved?.cloud_entity_id) throw new SyncFailure('unsupported', 0, { missingMapping: { entityType, localId } });
      return saved.cloud_entity_id;
    }),
    loadPrepared: row => inReadTransaction(async tx => {
      const saved = await tx.getFirstAsync<{ prepared_json: string }>('SELECT prepared_json FROM sync_prepared_commands WHERE operation_id=? AND business_id=?', row.operationId, row.businessId);
      if (!saved) return null;
      const prepared = JSON.parse(saved.prepared_json) as PreparedSyncCommand;
      if (canonicalJson(prepared) !== saved.prepared_json) throw new SyncFailure('integrity');
      return prepared;
    }),
    savePrepared: (row, prepared) => inWriteTransaction(async tx => {
      const json = canonicalJson(prepared);
      const saved = await tx.getFirstAsync<{ prepared_json: string }>('SELECT prepared_json FROM sync_prepared_commands WHERE operation_id=? AND business_id=?', row.operationId, row.businessId);
      if (saved) {
        if (saved.prepared_json !== json) throw new SyncFailure('integrity');
        return JSON.parse(saved.prepared_json) as PreparedSyncCommand;
      }
      await tx.runAsync('INSERT INTO sync_prepared_commands(operation_id,business_id,prepared_json,created_at) VALUES(?,?,?,?)', row.operationId, row.businessId, json, new Date().toISOString());
      return prepared;
    }),
  };
}
