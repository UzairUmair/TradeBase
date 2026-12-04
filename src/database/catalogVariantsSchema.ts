import type { Migration } from './migrations';

/** Integration contract: append after the attachment migration (v5). */
export const catalogVariantsMigration: Migration = {
  version: 6,
  name: 'catalog_variant_links',
  sql: `
    CREATE TABLE catalog_variant_links (
      business_id TEXT NOT NULL,
      parent_catalog_item_id TEXT NOT NULL,
      child_catalog_item_id TEXT NOT NULL,
      label TEXT NOT NULL CHECK(length(trim(label)) > 0),
      created_at TEXT NOT NULL,
      PRIMARY KEY(business_id, child_catalog_item_id),
      UNIQUE(business_id, parent_catalog_item_id, label),
      CHECK(parent_catalog_item_id <> child_catalog_item_id),
      FOREIGN KEY(business_id, parent_catalog_item_id) REFERENCES catalog_items(business_id, id),
      FOREIGN KEY(business_id, child_catalog_item_id) REFERENCES catalog_items(business_id, id)
    );
    CREATE INDEX catalog_variant_parent ON catalog_variant_links(business_id, parent_catalog_item_id);
    CREATE TRIGGER catalog_variant_validate BEFORE INSERT ON catalog_variant_links BEGIN
      SELECT CASE WHEN NOT EXISTS (
        SELECT 1 FROM catalog_items p JOIN catalog_items c ON c.business_id=p.business_id
        WHERE p.business_id=NEW.business_id AND p.id=NEW.parent_catalog_item_id AND c.id=NEW.child_catalog_item_id
          AND p.item_type='product' AND c.item_type='product' AND p.archived_at IS NULL AND c.archived_at IS NULL
          AND p.unit_id=c.unit_id AND p.tracks_inventory=c.tracks_inventory
      ) THEN RAISE(ABORT, 'Variants require active products with matching units and tracking') END;
      SELECT CASE WHEN EXISTS (SELECT 1 FROM catalog_variant_links WHERE business_id=NEW.business_id
        AND (child_catalog_item_id=NEW.parent_catalog_item_id OR parent_catalog_item_id=NEW.child_catalog_item_id))
        THEN RAISE(ABORT, 'Nested variants are not supported') END;
    END;
    CREATE TRIGGER catalog_variant_immutable BEFORE UPDATE ON catalog_variant_links BEGIN
      SELECT RAISE(ABORT, 'Variant links are permanent; archive the child catalog item instead');
    END;
    CREATE TRIGGER catalog_variant_no_delete BEFORE DELETE ON catalog_variant_links BEGIN
      SELECT RAISE(ABORT, 'Variant links are permanent; archive the child catalog item instead');
    END;
  `,
};
