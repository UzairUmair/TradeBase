import type { Migration } from './migrations';

/** Mapping and evidence extend the existing outbox; no second command queue. */
export const syncIdentityMigration: Migration = {
  version: 8,
  name: 'authoritative_sync_identity_and_evidence',
  sql: `
    CREATE TABLE sync_operation_evidence (
      operation_id TEXT PRIMARY KEY REFERENCES operations(id),
      business_id TEXT NOT NULL REFERENCES businesses(id),
      schema_version INTEGER NOT NULL CHECK(schema_version=1),
      evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json)),
      created_at TEXT NOT NULL
    );
    CREATE TRIGGER sync_evidence_no_update BEFORE UPDATE ON sync_operation_evidence
      BEGIN SELECT RAISE(ABORT,'Local posting evidence is immutable'); END;
    CREATE TRIGGER sync_evidence_no_delete BEFORE DELETE ON sync_operation_evidence
      BEGIN SELECT RAISE(ABORT,'Local posting evidence must be retained'); END;
    CREATE TABLE sync_prepared_commands (
      operation_id TEXT PRIMARY KEY REFERENCES sync_outbox(operation_id),
      business_id TEXT NOT NULL REFERENCES businesses(id),
      prepared_json TEXT NOT NULL CHECK(json_valid(prepared_json)), created_at TEXT NOT NULL
    );
    CREATE TRIGGER sync_prepared_no_update BEFORE UPDATE ON sync_prepared_commands
      BEGIN SELECT RAISE(ABORT,'Prepared synchronization request is immutable'); END;
    CREATE TRIGGER sync_prepared_no_delete BEFORE DELETE ON sync_prepared_commands
      BEGIN SELECT RAISE(ABORT,'Prepared synchronization request must be retained'); END;
    CREATE TABLE sync_entity_mappings (
      project_url TEXT NOT NULL, account_id TEXT NOT NULL,
      business_id TEXT NOT NULL REFERENCES businesses(id),
      entity_type TEXT NOT NULL, local_entity_id TEXT NOT NULL, cloud_entity_id TEXT NOT NULL,
      operation_id TEXT NOT NULL REFERENCES sync_outbox(operation_id),
      child_role TEXT NOT NULL, acknowledged_at TEXT NOT NULL,
      PRIMARY KEY(project_url,account_id,business_id,entity_type,local_entity_id),
      UNIQUE(project_url,account_id,business_id,entity_type,cloud_entity_id)
    );
    CREATE TRIGGER sync_mapping_scope BEFORE INSERT ON sync_entity_mappings
      WHEN NOT EXISTS(SELECT 1 FROM sync_outbox o WHERE o.operation_id=NEW.operation_id
        AND o.business_id=NEW.business_id AND o.account_id=NEW.account_id AND o.project_url=NEW.project_url)
      BEGIN SELECT RAISE(ABORT,'Identity mapping scope mismatch'); END;
    CREATE TRIGGER sync_mapping_no_update BEFORE UPDATE ON sync_entity_mappings
      BEGIN SELECT RAISE(ABORT,'Identity mapping cannot be reassigned'); END;
    CREATE TRIGGER sync_mapping_no_delete BEFORE DELETE ON sync_entity_mappings
      BEGIN SELECT RAISE(ABORT,'Identity mapping must be retained'); END;
    CREATE TABLE sync_reconciliation_issues (
      operation_id TEXT PRIMARY KEY REFERENCES sync_outbox(operation_id),
      business_id TEXT NOT NULL REFERENCES businesses(id),
      code TEXT NOT NULL, details_json TEXT NOT NULL CHECK(json_valid(details_json)),
      recorded_at TEXT NOT NULL, resolution_operation_id TEXT REFERENCES operations(id)
    );
    CREATE TABLE sync_device_authority (
      business_id TEXT PRIMARY KEY REFERENCES businesses(id),
      account_id TEXT NOT NULL, project_url TEXT NOT NULL, device_id TEXT NOT NULL,
      generation INTEGER NOT NULL CHECK(generation>0),
      state TEXT NOT NULL CHECK(state IN ('registered','active','revoked','transfer_pending')),
      verified_at TEXT NOT NULL
    );
    CREATE TABLE sync_download_checkpoints (
      project_url TEXT NOT NULL, account_id TEXT NOT NULL, business_id TEXT NOT NULL,
      cursor TEXT NOT NULL DEFAULT '0', schema_version INTEGER NOT NULL DEFAULT 1,
      device_id TEXT NOT NULL, device_generation INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY(project_url,account_id,business_id)
    );
    CREATE TABLE sync_server_records (
      project_url TEXT NOT NULL, account_id TEXT NOT NULL, business_id TEXT NOT NULL,
      table_name TEXT NOT NULL, record_key TEXT NOT NULL, revision TEXT NOT NULL,
      row_json TEXT CHECK(row_json IS NULL OR json_valid(row_json)),
      PRIMARY KEY(project_url,account_id,business_id,table_name,record_key)
    );
    CREATE TABLE sync_recovery_state (
      project_url TEXT NOT NULL, account_id TEXT NOT NULL, business_id TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('staging','verifying','ready','failed')),
      snapshot_id TEXT NOT NULL, snapshot_cursor TEXT NOT NULL,
      next_page INTEGER NOT NULL DEFAULT 0, schema_version INTEGER NOT NULL DEFAULT 1,
      manifest_json TEXT NOT NULL CHECK(json_valid(manifest_json)), updated_at TEXT NOT NULL,
      PRIMARY KEY(project_url,account_id,business_id)
    );
  `,
};
