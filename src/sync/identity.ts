import { inReadTransaction, type DatabaseTransaction } from '@/database/client';
import { canonicalJson } from './canonical';
import { SyncFailure, type EntityMapping, type OutboxCommand } from './types';
import type { OperationEvidence } from './evidence';

/** Call inside confirmation transaction, so IDs and acknowledgement survive together. */
export async function persistEntityMappings(tx: DatabaseTransaction, row: OutboxCommand, mappings: readonly EntityMapping[], acknowledgedAt: string): Promise<void> {
  const roles = new Set<string>();
  for (const mapping of mappings) {
    if (!mapping.entityType || !mapping.localId || !mapping.cloudId || !mapping.role || roles.has(`${mapping.operationId}:${mapping.role}`)) throw new SyncFailure('integrity');
    roles.add(`${mapping.operationId}:${mapping.role}`);
    const origin = await tx.getFirstAsync<{ business_id: string; account_id: string; project_url: string }>('SELECT business_id,account_id,project_url FROM sync_outbox WHERE operation_id=?', mapping.operationId);
    if (!origin || origin.business_id !== row.businessId || origin.account_id !== row.accountId || origin.project_url !== row.projectUrl) throw new SyncFailure('integrity');
    const saved = await tx.getFirstAsync<{ cloudId: string }>('SELECT cloud_entity_id AS cloudId FROM sync_entity_mappings WHERE project_url=? AND account_id=? AND business_id=? AND entity_type=? AND local_entity_id=?', row.projectUrl, row.accountId, row.businessId, mapping.entityType, mapping.localId);
    if (mapping.localId !== mapping.cloudId && await tx.getFirstAsync(
      `SELECT 1 FROM sync_recovered_identities WHERE project_url=? AND account_id=? AND business_id=?
       AND entity_type=? AND entity_id IN (?,?)`, row.projectUrl, row.accountId, row.businessId,
      mapping.entityType, mapping.localId, mapping.cloudId)) throw new SyncFailure('integrity');
    if (saved) {
      if (saved.cloudId !== mapping.cloudId) throw new SyncFailure('integrity');
      continue;
    }
    await tx.runAsync(`INSERT INTO sync_entity_mappings(project_url,account_id,business_id,entity_type,local_entity_id,cloud_entity_id,operation_id,child_role,acknowledged_at)
      VALUES (?,?,?,?,?,?,?,?,?)`, row.projectUrl, row.accountId, row.businessId, mapping.entityType, mapping.localId, mapping.cloudId, mapping.operationId, mapping.role, acknowledgedAt);
  }
}

export async function resolveCloudIdentity(row: OutboxCommand, entityType: string, localId: string): Promise<string> {
  return inReadTransaction(async tx => {
    const saved = await tx.getFirstAsync<{ id: string }>('SELECT cloud_entity_id AS id FROM sync_entity_mappings WHERE project_url=? AND account_id=? AND business_id=? AND entity_type=? AND local_entity_id=?', row.projectUrl, row.accountId, row.businessId, entityType, localId);
    if (!saved) throw new SyncFailure('unsupported');
    return saved.id;
  });
}

export async function readPostingEvidence(row: OutboxCommand): Promise<OperationEvidence> {
  return inReadTransaction(async tx => {
    const saved = await tx.getFirstAsync<{ evidence_json: string }>('SELECT evidence_json FROM sync_operation_evidence WHERE operation_id=? AND business_id=?', row.operationId, row.businessId);
    // Historical records have no frozen master snapshots; never infer from today's edits.
    if (!saved) throw new SyncFailure('unsupported');
    const evidence = JSON.parse(saved.evidence_json) as OperationEvidence;
    if (evidence.schemaVersion !== 1 || canonicalJson(evidence) !== saved.evidence_json) throw new SyncFailure('integrity');
    return evidence;
  });
}
