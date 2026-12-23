"""Execute the current migration against CPython's real SQLite engine and assert invariants.

This checks SQL/schema behavior only. It is not a substitute for an Android/iOS
Expo SQLite binary test; that requires a native development build.
"""
import pathlib
import re
import sqlite3
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "src" / "database" / "migrations.ts"


def migration_sql() -> str:
    source = MIGRATIONS.read_text(encoding="utf-8")
    matches = re.findall(r"version: (\d+),\s+name: '[^']+',\s+sql: `([\s\S]*?)`", source)
    if not matches:
        raise RuntimeError("Could not find SQL migrations")
    # The production registry interleaves these separately maintained contracts.
    for filename in ("attachmentMigration.ts", "catalogVariantsSchema.ts", "syncMigration.ts", "syncIdentityMigration.ts", "attachmentSyncMigration.ts", "stockMovementIdentityMigration.ts", "purchaseReturnLineCostMigration.ts", "documentNumberAuthorityMigration.ts"):
        contract = (MIGRATIONS.parent / filename).read_text(encoding="utf-8")
        sql = re.search(r"sql: `([\s\S]*?)`", contract)
        if not sql:
            raise RuntimeError(f"Could not find SQL migration in {filename}")
        version = re.search(r"version: (\d+)", contract)
        if not version:
            raise RuntimeError(f"Missing migration version in {filename}")
        matches.append((version.group(1), sql.group(1)))
    return "\n".join(sql for _, sql in sorted(matches, key=lambda entry: int(entry[0])))


class LocalSchemaTests(unittest.TestCase):
    def setUp(self) -> None:
        self.db = sqlite3.connect(":memory:")
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.executescript(migration_sql())
        for business_id in ("business-a", "business-b"):
            self.db.execute(
                "INSERT INTO businesses (id,name,currency_code,created_at,updated_at) VALUES (?,?, 'PKR','now','now')",
                (business_id, business_id),
            )
            self.db.execute(
                "INSERT INTO units (id,business_id,name,short_name) VALUES (?,?, 'Each',?)",
                (f"unit-{business_id}", business_id, f"ea-{business_id}"),
            )
            self.db.execute(
                "INSERT INTO warehouses (id,business_id,name,is_default,created_at) VALUES (?,?, 'Main',1,'now')",
                (f"warehouse-{business_id}", business_id),
            )
            self.db.execute(
                "INSERT INTO customers (id,business_id,code,name,created_at,updated_at) VALUES (?,?, 'C1','Customer','now','now')",
                (f"customer-{business_id}", business_id),
            )
            self.db.execute(
                "INSERT INTO operations (id,business_id,operation_type,state,created_at) VALUES (?,?, 'test','started','now')",
                (f"op-{business_id}", business_id),
            )
        self.db.commit()

    def tearDown(self) -> None:
        self.db.close()

    def test_schema_integrity_and_foreign_keys(self) -> None:
        self.assertEqual(self.db.execute("PRAGMA integrity_check").fetchone()[0], "ok")
        self.assertEqual(self.db.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_rejects_cross_business_customer_reference(self) -> None:
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                """INSERT INTO invoices
                   (id,business_id,customer_id,warehouse_id,operation_id,currency_code,transaction_date,state,created_at,updated_at)
                   VALUES ('inv-a','business-a','customer-business-b','warehouse-business-a','op-business-a','PKR','2026-12-01','draft','now','now')"""
            )

    def test_sku_uniqueness_is_scoped_to_business(self) -> None:
        for business_id in ("business-a", "business-b"):
            self.db.execute(
                "INSERT INTO catalog_items (id,business_id,item_type,name,sku,unit_id,tracks_inventory,created_at,updated_at) VALUES (?,?, 'product','Item','SKU-1',?,1,'now','now')",
                (f"item-{business_id}", business_id, f"unit-{business_id}"),
            )
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM catalog_items WHERE sku='SKU-1'").fetchone()[0], 2)
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "INSERT INTO catalog_items (id,business_id,item_type,name,sku,unit_id,tracks_inventory,created_at,updated_at) VALUES ('duplicate','business-a','product','Duplicate','SKU-1','unit-business-a',1,'now','now')"
            )

    def test_journal_must_balance_before_post_and_cannot_be_mutated_after(self) -> None:
        for account_id, code, name in (("cash", "1000", "Cash"), ("capital", "3000", "Capital")):
            self.db.execute(
                "INSERT INTO chart_of_accounts (id,business_id,code,name,account_type,normal_side,system_key) VALUES (?,'business-a',?,?, 'equity','credit',?)",
                (account_id, code, name, account_id),
            )
        self.db.execute("INSERT INTO operations (id,business_id,operation_type,state,created_at) VALUES ('op-journal','business-a','journal','started','now')")
        self.db.execute(
            "INSERT INTO journal_entries (id,business_id,operation_id,entry_number,transaction_date,description,source_type,source_id,state,currency_code,created_at) VALUES ('je','business-a','op-journal','JE-1','2026-12-01','Opening','test','x','draft','PKR','now')"
        )
        self.db.execute("INSERT INTO journal_lines (id,business_id,journal_entry_id,account_id,debit_minor) VALUES ('debit','business-a','je','cash',10000)")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE journal_entries SET state='posted',posted_at='now' WHERE id='je'")
        self.db.execute("INSERT INTO journal_lines (id,business_id,journal_entry_id,account_id,credit_minor) VALUES ('credit','business-a','je','capital',10000)")
        self.db.execute("UPDATE journal_entries SET state='posted',posted_at='now' WHERE id='je'")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE journal_entries SET description='changed' WHERE id='je'")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("DELETE FROM journal_lines WHERE id='debit'")
        self.db.execute("INSERT INTO operations (id,business_id,operation_type,state,created_at) VALUES ('op-draft','business-a','journal','started','now')")
        self.db.execute("INSERT INTO journal_entries (id,business_id,operation_id,entry_number,transaction_date,description,source_type,source_id,state,currency_code,created_at) VALUES ('draft','business-a','op-draft','JE-2','2026-12-01','Draft','test','y','draft','PKR','now')")
        self.db.execute("INSERT INTO journal_lines (id,business_id,journal_entry_id,account_id,debit_minor) VALUES ('moving','business-a','draft','cash',1)")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE journal_lines SET journal_entry_id='je' WHERE id='moving'")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE journal_entries SET state='reversed' WHERE id='draft'")

    def test_cannot_insert_already_posted_journal(self) -> None:
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT INTO journal_entries (id,business_id,operation_id,entry_number,transaction_date,description,source_type,source_id,state,currency_code,created_at,posted_at) VALUES ('bypass','business-a','op-business-a','JE-X','2026-12-01','Bypass','test','z','posted','PKR','now','now')")

    def test_return_quantity_cannot_exceed_original_invoice_line(self) -> None:
        self.db.execute("INSERT INTO catalog_items (id,business_id,item_type,name,sku,unit_id,tracks_inventory,created_at,updated_at) VALUES ('item-a','business-a','product','Item','I1','unit-business-a',1,'now','now')")
        self.db.execute("INSERT INTO invoices (id,business_id,invoice_number,customer_id,warehouse_id,operation_id,currency_code,transaction_date,state,total_minor,finalized_at,created_at,updated_at) VALUES ('inv','business-a','INV-1','customer-business-a','warehouse-business-a','op-business-a','PKR','2026-12-01','finalized',10000,'now','now','now')")
        self.db.execute("INSERT INTO invoice_items (id,business_id,invoice_id,catalog_item_id,item_type,description_snapshot,quantity_milli,unit_price_minor,gross_minor,total_minor) VALUES ('line','business-a','inv','item-a','product','Item',10000,1000,10000,10000)")
        self.db.execute("INSERT INTO operations (id,business_id,operation_type,state,created_at) VALUES ('op-return','business-a','return','started','now')")
        self.db.execute("INSERT INTO sales_returns (id,business_id,return_number,operation_id,invoice_id,customer_id,transaction_date,total_minor,created_at) VALUES ('ret','business-a','CN-1','op-return','inv','customer-business-a','2026-12-02',10000,'now')")
        self.db.execute("INSERT INTO sales_return_items (id,business_id,return_id,invoice_item_id,quantity_milli,subtotal_minor,tax_minor,total_minor,restockable) VALUES ('ret-line','business-a','ret','line',10000,10000,0,10000,1)")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT INTO sales_return_items (id,business_id,return_id,invoice_item_id,quantity_milli,subtotal_minor,tax_minor,total_minor,restockable) VALUES ('ret-line-2','business-a','ret','line',1,1,0,1,1)")


if __name__ == "__main__":
    unittest.main(verbosity=2)
