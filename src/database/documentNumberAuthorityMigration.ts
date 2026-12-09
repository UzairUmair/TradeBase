import type { Migration } from './migrations';

export const documentNumberAuthorityMigration: Migration = {
  version: 12,
  name: 'offline_document_number_authority',
  sql: `
    CREATE TABLE sync_document_number_authority (
      business_id TEXT PRIMARY KEY NOT NULL REFERENCES businesses(id),
      account_id TEXT NOT NULL,
      project_url TEXT NOT NULL,
      verified INTEGER NOT NULL DEFAULT 0 CHECK(verified IN (0,1))
    );
    CREATE TABLE sync_document_number_reservations (
      business_id TEXT NOT NULL REFERENCES sync_document_number_authority(business_id),
      reservation_id TEXT NOT NULL,
      document_type TEXT NOT NULL CHECK(document_type IN ('invoice','purchase')),
      device_id TEXT NOT NULL,
      device_generation INTEGER NOT NULL CHECK(device_generation>0),
      batch_size INTEGER NOT NULL CHECK(batch_size BETWEEN 1 AND 100),
      prefix TEXT,
      first_number INTEGER,
      next_unreserved INTEGER,
      next_number INTEGER,
      PRIMARY KEY(business_id,reservation_id),
      CHECK((first_number IS NULL AND next_unreserved IS NULL AND next_number IS NULL AND prefix IS NULL)
        OR (first_number IS NOT NULL AND next_unreserved IS NOT NULL AND next_number IS NOT NULL
          AND prefix IS NOT NULL AND length(prefix) BETWEEN 1 AND 12
          AND first_number>0 AND next_unreserved=first_number+batch_size
          AND next_unreserved<=9007199254740991 AND next_number BETWEEN first_number AND next_unreserved))
    );
    CREATE UNIQUE INDEX sync_number_request_pending
      ON sync_document_number_reservations(business_id,device_id,device_generation,document_type) WHERE first_number IS NULL;
    CREATE TABLE sync_document_number_claims (
      business_id TEXT NOT NULL,
      operation_id TEXT NOT NULL PRIMARY KEY REFERENCES operations(id),
      reservation_id TEXT NOT NULL,
      document_type TEXT NOT NULL CHECK(document_type IN ('invoice','purchase')),
      number_value INTEGER NOT NULL CHECK(number_value BETWEEN 1 AND 9007199254740990),
      document_number TEXT NOT NULL,
      device_id TEXT NOT NULL,
      device_generation INTEGER NOT NULL CHECK(device_generation>0),
      UNIQUE(business_id,number_value),
      UNIQUE(business_id,document_number),
      FOREIGN KEY(business_id,reservation_id) REFERENCES sync_document_number_reservations(business_id,reservation_id)
    );
    CREATE TRIGGER sync_number_claim_immutable_update BEFORE UPDATE ON sync_document_number_claims
      BEGIN SELECT RAISE(ABORT,'Document number claims are immutable'); END;
    CREATE TRIGGER sync_number_claim_immutable_delete BEFORE DELETE ON sync_document_number_claims
      BEGIN SELECT RAISE(ABORT,'Document number claims must be retained'); END;
  `,
};
