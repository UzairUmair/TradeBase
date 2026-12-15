import type { Migration } from './migrations';

/** Transfer scheduling metadata only. Financial commands remain in sync_outbox. */
export const attachmentSyncMigration: Migration = {
  version: 9,
  name: 'automatic_attachment_transfer_intents',
  sql: `
    CREATE TABLE attachment_sync_intents (
      project_url TEXT NOT NULL, account_id TEXT NOT NULL,
      business_id TEXT NOT NULL REFERENCES businesses(id),
      attachment_id TEXT NOT NULL,
      direction TEXT NOT NULL CHECK(direction IN ('upload','download')),
      source_key TEXT,
      expected_sha256 TEXT NOT NULL CHECK(length(expected_sha256)=64 AND expected_sha256 NOT GLOB '*[^0-9a-f]*'),
      size_bytes INTEGER NOT NULL CHECK(size_bytes BETWEEN 1 AND 10485760),
      local_metadata_json TEXT NOT NULL CHECK(json_valid(local_metadata_json)),
      remote_metadata_json TEXT CHECK(remote_metadata_json IS NULL OR json_valid(remote_metadata_json)),
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','transferring','retry_scheduled','authorization_required','requires_review','confirmed','archived')),
      attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count>=0),
      next_retry_at INTEGER NOT NULL DEFAULT 0 CHECK(next_retry_at>=0),
      failure TEXT CHECK(failure IS NULL OR failure IN ('permission','integrity','transfer')),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, verified_at TEXT,
      PRIMARY KEY(project_url,account_id,business_id,attachment_id),
      UNIQUE(project_url,account_id,attachment_id),
      CHECK((direction='upload' AND source_key IS NOT NULL AND source_key=expected_sha256) OR (direction='download' AND source_key IS NULL AND remote_metadata_json IS NOT NULL)),
      CHECK(status!='confirmed' OR verified_at IS NOT NULL)
    );
    CREATE INDEX attachment_sync_due ON attachment_sync_intents(project_url,account_id,status,next_retry_at);
    CREATE TRIGGER attachment_sync_identity_immutable BEFORE UPDATE ON attachment_sync_intents
      WHEN NEW.project_url IS NOT OLD.project_url OR NEW.account_id IS NOT OLD.account_id
        OR NEW.business_id IS NOT OLD.business_id OR NEW.attachment_id IS NOT OLD.attachment_id
        OR NEW.direction IS NOT OLD.direction OR NEW.source_key IS NOT OLD.source_key
        OR NEW.expected_sha256 IS NOT OLD.expected_sha256 OR NEW.size_bytes IS NOT OLD.size_bytes
        OR NEW.local_metadata_json IS NOT OLD.local_metadata_json
        OR (OLD.remote_metadata_json IS NOT NULL AND NEW.remote_metadata_json IS NOT OLD.remote_metadata_json)
      BEGIN SELECT RAISE(ABORT,'Attachment transfer identity is immutable'); END;
    CREATE TRIGGER attachment_sync_originals_retained BEFORE DELETE ON attachments
      WHEN EXISTS(SELECT 1 FROM attachment_sync_intents i WHERE i.business_id=OLD.business_id AND i.attachment_id=OLD.id)
      BEGIN SELECT RAISE(ABORT,'Managed attachment originals must be retained'); END;
  `,
};
