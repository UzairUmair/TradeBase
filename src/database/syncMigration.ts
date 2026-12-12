import type { Migration } from './migrations';

/** Additive: existing history is deliberately not reconstructed or scheduled. */
export const syncMigration: Migration = {
  version: 7,
  name: 'durable_command_outbox',
  sql: `
    CREATE TABLE sync_installation (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1),
      installation_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    INSERT INTO sync_installation VALUES(1,lower(hex(randomblob(16))),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
    CREATE TABLE sync_outbox (
      local_sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      operation_id TEXT NOT NULL UNIQUE REFERENCES operations(id),
      business_id TEXT NOT NULL REFERENCES businesses(id),
      account_id TEXT,
      project_url TEXT,
      installation_id TEXT NOT NULL,
      command_type TEXT NOT NULL,
      payload_version INTEGER NOT NULL DEFAULT 1 CHECK(payload_version=1),
      payload_json TEXT CHECK(payload_json IS NULL OR json_valid(payload_json)),
      payload_hash TEXT CHECK(payload_hash IS NULL OR length(payload_hash)=64),
      parent_operation_id TEXT REFERENCES operations(id),
      predecessor_id TEXT REFERENCES operations(id),
      local_result_json TEXT CHECK(local_result_json IS NULL OR json_valid(local_result_json)),
      status TEXT NOT NULL CHECK(status IN ('recording','pending','uploading','awaiting_confirmation','confirmed','retry_scheduled','authorization_required','dependency_blocked','requires_review','covered_by_parent')),
      attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count>=0),
      next_retry_at INTEGER NOT NULL DEFAULT 0,
      lease_id TEXT,
      lease_expires_at INTEGER,
      last_error_code TEXT,
      created_at TEXT NOT NULL,
      server_acknowledged_at TEXT,
      server_commit_reference TEXT,
      server_receipt_json TEXT CHECK(server_receipt_json IS NULL OR json_valid(server_receipt_json)),
      CHECK(status<>'confirmed' OR (server_acknowledged_at IS NOT NULL AND server_commit_reference IS NOT NULL AND server_receipt_json IS NOT NULL)),
      CHECK(parent_operation_id IS NULL OR parent_operation_id<>operation_id),
      CHECK(predecessor_id IS NULL OR predecessor_id<>operation_id)
    );
    CREATE INDEX sync_outbox_dispatch ON sync_outbox(account_id,project_url,status,next_retry_at,local_sequence);
    CREATE INDEX sync_outbox_business_order ON sync_outbox(business_id,local_sequence,status);
    CREATE INDEX sync_outbox_parent ON sync_outbox(parent_operation_id);
    CREATE INDEX sync_outbox_unconfirmed_head ON sync_outbox(business_id,local_sequence) WHERE parent_operation_id IS NULL AND status<>'confirmed';
    CREATE TRIGGER sync_scope_insert BEFORE INSERT ON sync_outbox
    WHEN NOT EXISTS(SELECT 1 FROM operations WHERE id=NEW.operation_id AND business_id=NEW.business_id AND operation_type=NEW.command_type)
      OR (NEW.parent_operation_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM sync_outbox WHERE operation_id=NEW.parent_operation_id AND business_id=NEW.business_id AND status='recording'))
      OR (NEW.predecessor_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM sync_outbox WHERE operation_id=NEW.predecessor_id AND business_id=NEW.business_id))
    BEGIN SELECT RAISE(ABORT,'Synchronization dependency scope mismatch'); END;
    CREATE TABLE sync_business_state (
      business_id TEXT PRIMARY KEY REFERENCES businesses(id),
      account_id TEXT NOT NULL,
      project_url TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'gated' CHECK(state IN ('gated','review_required')),
      reason TEXT NOT NULL,
      download_cursor TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TRIGGER sync_envelope_immutable BEFORE UPDATE ON sync_outbox
    WHEN NEW.operation_id IS NOT OLD.operation_id OR NEW.business_id IS NOT OLD.business_id
      OR NEW.account_id IS NOT OLD.account_id OR NEW.project_url IS NOT OLD.project_url
      OR NEW.installation_id IS NOT OLD.installation_id OR NEW.local_sequence IS NOT OLD.local_sequence
      OR NEW.command_type IS NOT OLD.command_type OR NEW.payload_version IS NOT OLD.payload_version
      OR NEW.payload_json IS NOT OLD.payload_json OR NEW.payload_hash IS NOT OLD.payload_hash
      OR NEW.parent_operation_id IS NOT OLD.parent_operation_id OR NEW.predecessor_id IS NOT OLD.predecessor_id
      OR NEW.created_at IS NOT OLD.created_at
    BEGIN SELECT RAISE(ABORT,'Synchronization intent is immutable'); END;
    CREATE TRIGGER sync_intent_no_delete BEFORE DELETE ON sync_outbox
    BEGIN SELECT RAISE(ABORT,'Synchronization history must be retained'); END;
    CREATE TRIGGER sync_result_immutable BEFORE UPDATE ON sync_outbox
    WHEN OLD.local_result_json IS NOT NULL AND NEW.local_result_json IS NOT OLD.local_result_json
    BEGIN SELECT RAISE(ABORT,'Local synchronization evidence is immutable'); END;
    CREATE TRIGGER sync_confirmed_immutable BEFORE UPDATE ON sync_outbox
    WHEN OLD.status='confirmed' AND (NEW.status IS NOT OLD.status OR NEW.server_receipt_json IS NOT OLD.server_receipt_json
      OR NEW.server_commit_reference IS NOT OLD.server_commit_reference OR NEW.server_acknowledged_at IS NOT OLD.server_acknowledged_at)
    BEGIN SELECT RAISE(ABORT,'Server confirmation is immutable'); END;
    -- Safety net: a service that omitted intent capture is visible and cannot be delivered.
    CREATE TRIGGER sync_capture_completion AFTER UPDATE OF state ON operations
    WHEN NEW.state='completed' AND OLD.state<>'completed'
    BEGIN
      INSERT INTO sync_outbox(operation_id,business_id,account_id,project_url,installation_id,command_type,status,last_error_code,created_at,local_result_json)
      SELECT NEW.id,NEW.business_id,
        (SELECT json_extract(value_json,'$.userId') FROM app_settings WHERE key='account_owner.v1' AND business_id IS NULL LIMIT 1),
        (SELECT json_extract(value_json,'$.projectUrl') FROM app_settings WHERE key='account_owner.v1' AND business_id IS NULL LIMIT 1),
        (SELECT installation_id FROM sync_installation WHERE singleton=1),NEW.operation_type,'requires_review','missing_command_input',NEW.created_at,NEW.result_json
      WHERE NOT EXISTS(SELECT 1 FROM sync_outbox WHERE operation_id=NEW.id);
      UPDATE sync_outbox SET local_result_json=NEW.result_json,
        status=CASE WHEN payload_json IS NULL THEN 'requires_review' WHEN parent_operation_id IS NOT NULL THEN 'covered_by_parent' ELSE 'pending' END
        WHERE operation_id=NEW.id AND status='recording';
    END;
  `,
};
