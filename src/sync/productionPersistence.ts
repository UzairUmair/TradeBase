import { inReadTransaction, inWriteTransaction } from '@/database/client';
import { canonicalJson } from './canonical';
import type { OperationEvidence, PreparedSyncCommand, ProductionAdapterOptions } from './productionAdapter';
import { SyncFailure } from './types';

/** SQLite-side facts consumed by the production adapter. Prepared requests are
 * immutable so a response-loss retry cannot change command bytes or bindings. */
export function resolveConfirmedEntity(
  row: Pick<Parameters<ProductionAdapterOptions['resolve']>[0], 'projectUrl' | 'accountId' | 'businessId'>,
  entityType: string, localId: string,
): Promise<string> {
  return inReadTransaction(async tx => {
    const params = [row.projectUrl, row.accountId, row.businessId, entityType] as const;
    const saved = await tx.getFirstAsync<{ cloud_entity_id: string }>(
      `SELECT cloud_entity_id FROM sync_entity_mappings WHERE project_url=? AND account_id=? AND business_id=? AND entity_type=? AND local_entity_id=?`,
      ...params, localId);
    const recovered = await tx.getFirstAsync<{ entity_id: string; alias: string | null }>(
      `SELECT r.entity_id, m.local_entity_id AS alias FROM sync_recovered_identities r
       LEFT JOIN sync_entity_mappings m ON m.project_url=r.project_url AND m.account_id=r.account_id
         AND m.business_id=r.business_id AND m.entity_type=r.entity_type AND m.cloud_entity_id=r.entity_id
       WHERE r.project_url=? AND r.account_id=? AND r.business_id=? AND r.entity_type=? AND r.entity_id IN (?,?)`,
      ...params, localId, saved?.cloud_entity_id ?? localId);
    if (recovered) {
      if (recovered.entity_id !== localId || (recovered.alias !== null && recovered.alias !== localId) ||
        (saved && saved.cloud_entity_id !== recovered.entity_id)) throw new SyncFailure('integrity');
      return recovered.entity_id;
    }
    if (!saved?.cloud_entity_id) throw new SyncFailure('unsupported', 0, { missingMapping: { entityType, localId } });
    return saved.cloud_entity_id;
  });
}

export function createProductionPersistence(): Pick<ProductionAdapterOptions,
  'device' | 'evidence' | 'descendants' | 'resolve' | 'confirmedDocumentPreferencesReceipt' | 'loadPrepared' | 'savePrepared'> {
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
    resolve: resolveConfirmedEntity,
    confirmedDocumentPreferencesReceipt: (row, operationId) => inReadTransaction(async tx => {
      const saved = await tx.getFirstAsync<{
        command_type: string; payload_hash: string; server_commit_reference: string; server_receipt_json: string;
      }>(`SELECT source.command_type,source.payload_hash,source.server_commit_reference,source.server_receipt_json
          FROM sync_outbox source JOIN sync_outbox target
            ON target.business_id=source.business_id AND target.account_id=source.account_id AND target.project_url=source.project_url
          JOIN sync_prepared_commands prepared ON prepared.operation_id=source.operation_id AND prepared.business_id=source.business_id
          WHERE source.operation_id=? AND target.operation_id=? AND source.business_id=? AND source.account_id=? AND source.project_url=?
            AND source.parent_operation_id IS NULL AND target.parent_operation_id IS NULL
            AND source.local_sequence<target.local_sequence AND source.status='confirmed'`,
        operationId, row.operationId, row.businessId, row.accountId, row.projectUrl,
      );
      if (!saved || !saved.server_receipt_json) throw new SyncFailure('unsupported', 0, {
        field: 'document_preferences', reason: 'unavailable_confirmed_predecessor',
      });
      const { command_type: commandType } = saved;
      if (commandType !== 'business.create' && commandType !== 'business.update' && commandType !== 'business_preferences.update') {
        throw new SyncFailure('integrity');
      }
      let receipt;
      try {
        receipt = JSON.parse(saved.server_receipt_json);
        if (canonicalJson(receipt) !== saved.server_receipt_json) throw new SyncFailure('integrity');
      }
      catch { throw new SyncFailure('integrity'); }
      if (!receipt || receipt.operationId !== operationId || receipt.businessId !== row.businessId ||
        receipt.accountId !== row.accountId || receipt.projectUrl !== row.projectUrl ||
        receipt.payloadHash !== saved.payload_hash || !receipt.serverRevision ||
        receipt.serverRevision !== saved.server_commit_reference || receipt.commitReference !== saved.server_commit_reference ||
        ![1, 2].includes(receipt.receiptVersion) || !Array.isArray(receipt.serverRecords) ||
        !Array.isArray(receipt.entityMappings) || !receipt.entityMappings.some((mapping: Record<string, unknown>) =>
          mapping && mapping.role === 'business' && mapping.entityType === 'business' && mapping.cloudId === row.businessId &&
          mapping.localId === row.businessId && mapping.operationId === operationId)) {
        throw new SyncFailure('integrity');
      }
      return { commandType, serverRecords: receipt.serverRecords };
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
