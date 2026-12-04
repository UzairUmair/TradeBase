/** Attachment-only schema 5, appended after the period-locking migration. */
export const attachmentMigration = {
  version: 5,
  name: 'persistent_attachments',
  sql: `
    CREATE TABLE attachments (
      id TEXT PRIMARY KEY NOT NULL,
      business_id TEXT NOT NULL,
      entity_type TEXT NOT NULL CHECK(entity_type IN ('business','invoice','purchase','expense','payment','catalog_item','customer','supplier')),
      entity_id TEXT NOT NULL,
      name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 180),
      mime_type TEXT NOT NULL CHECK(mime_type IN ('image/png','image/jpeg','image/webp','application/pdf')),
      size_bytes INTEGER NOT NULL CHECK(size_bytes BETWEEN 1 AND 10485760),
      sha256 TEXT NOT NULL CHECK(length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
      storage_key TEXT NOT NULL CHECK(storage_key=sha256),
      created_at TEXT NOT NULL,
      archived_at TEXT,
      FOREIGN KEY(business_id) REFERENCES businesses(id),
      UNIQUE(business_id,id)
    );
    CREATE INDEX attachments_entity ON attachments(business_id,entity_type,entity_id,archived_at);
  `,
} as const;
