/**
 * Schema v1: locally owned business records. Keep migrations additive and
 * immutable after release. All money columns are integer currency minor units;
 * quantities are integer milli-units. IDs are locally generated UUIDv4 values.
 */
import { attachmentMigration } from './attachmentMigration';
import { catalogVariantsMigration } from './catalogVariantsSchema';
import { syncMigration } from './syncMigration';
import { syncIdentityMigration } from './syncIdentityMigration';
import { attachmentSyncMigration } from './attachmentSyncMigration';
import { stockMovementIdentityMigration } from './stockMovementIdentityMigration';
import { purchaseReturnLineCostMigration } from './purchaseReturnLineCostMigration';
import { documentNumberAuthorityMigration } from './documentNumberAuthorityMigration';

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const migrations: readonly Migration[] = [
  {
    version: 1,
    name: 'local_business_financial_core',
    sql: `
      CREATE TABLE businesses (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL CHECK(length(trim(name)) > 0),
        owner_name TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        city TEXT NOT NULL DEFAULT '',
        country TEXT NOT NULL DEFAULT 'Pakistan',
        currency_code TEXT NOT NULL DEFAULT 'PKR' CHECK(length(currency_code) = 3),
        timezone TEXT NOT NULL DEFAULT 'Asia/Karachi',
        date_format TEXT NOT NULL DEFAULT 'DD MMM YYYY',
        invoice_prefix TEXT NOT NULL DEFAULT 'INV',
        default_tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK(default_tax_rate_bps BETWEEN 0 AND 10000),
        registration_no TEXT NOT NULL DEFAULT '',
        ntn TEXT NOT NULL DEFAULT '',
        strn TEXT NOT NULL DEFAULT '',
        fiscal_year_start TEXT NOT NULL DEFAULT '01-01',
        invoice_notes TEXT NOT NULL DEFAULT '',
        terms TEXT NOT NULL DEFAULT '',
        logo_uri TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        archived_at TEXT,
        version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
        UNIQUE(id, currency_code)
      );

      CREATE TABLE local_profiles (
        id TEXT PRIMARY KEY NOT NULL,
        active_business_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(active_business_id) REFERENCES businesses(id) ON DELETE SET NULL
      );
      CREATE TABLE devices (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );
      CREATE TABLE app_settings (
        key TEXT NOT NULL,
        business_id TEXT,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(key, business_id),
        FOREIGN KEY(business_id) REFERENCES businesses(id) ON DELETE CASCADE
      );
      CREATE TABLE business_settings (
        business_id TEXT NOT NULL,
        key TEXT NOT NULL,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(business_id, key),
        FOREIGN KEY(business_id) REFERENCES businesses(id) ON DELETE CASCADE
      );
      CREATE TABLE operations (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        operation_type TEXT NOT NULL,
        entity_type TEXT,
        entity_id TEXT,
        state TEXT NOT NULL CHECK(state IN ('started','completed','failed')),
        result_json TEXT,
        created_at TEXT NOT NULL,
        completed_at TEXT,
        FOREIGN KEY(business_id) REFERENCES businesses(id),
        UNIQUE(business_id, id)
      );
      CREATE INDEX operations_business_created ON operations(business_id, created_at DESC);

      CREATE TABLE document_sequences (
        business_id TEXT NOT NULL,
        document_type TEXT NOT NULL,
        prefix TEXT NOT NULL,
        next_number INTEGER NOT NULL CHECK(next_number > 0),
        width INTEGER NOT NULL DEFAULT 6 CHECK(width BETWEEN 1 AND 12),
        PRIMARY KEY(business_id, document_type),
        FOREIGN KEY(business_id) REFERENCES businesses(id) ON DELETE CASCADE
      );

      CREATE TABLE categories (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        name TEXT NOT NULL CHECK(length(trim(name)) > 0),
        kind TEXT NOT NULL CHECK(kind IN ('product','service','expense','customer','supplier')),
        archived_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(business_id, id),
        UNIQUE(business_id, kind, name),
        FOREIGN KEY(business_id) REFERENCES businesses(id) ON DELETE CASCADE
      );
      CREATE TABLE units (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        name TEXT NOT NULL,
        short_name TEXT NOT NULL,
        UNIQUE(business_id, id),
        UNIQUE(business_id, short_name),
        FOREIGN KEY(business_id) REFERENCES businesses(id) ON DELETE CASCADE
      );
      CREATE TABLE catalog_items (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        item_type TEXT NOT NULL CHECK(item_type IN ('product','service')),
        name TEXT NOT NULL CHECK(length(trim(name)) > 0),
        sku TEXT NOT NULL DEFAULT '',
        barcode TEXT NOT NULL DEFAULT '',
        category_id TEXT,
        unit_id TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        purchase_price_minor INTEGER NOT NULL DEFAULT 0 CHECK(purchase_price_minor >= 0),
        retail_price_minor INTEGER NOT NULL DEFAULT 0 CHECK(retail_price_minor >= 0),
        wholesale_price_minor INTEGER NOT NULL DEFAULT 0 CHECK(wholesale_price_minor >= 0),
        minimum_price_minor INTEGER NOT NULL DEFAULT 0 CHECK(minimum_price_minor >= 0),
        tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK(tax_rate_bps BETWEEN 0 AND 10000),
        tracks_inventory INTEGER NOT NULL DEFAULT 1 CHECK(tracks_inventory IN (0,1)),
        low_stock_milli INTEGER NOT NULL DEFAULT 0 CHECK(low_stock_milli >= 0),
        image_uri TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        archived_at TEXT,
        version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
        UNIQUE(business_id, id),
        FOREIGN KEY(business_id) REFERENCES businesses(id) ON DELETE CASCADE,
        FOREIGN KEY(business_id, category_id) REFERENCES categories(business_id, id),
        FOREIGN KEY(business_id, unit_id) REFERENCES units(business_id, id),
        CHECK(item_type = 'product' OR tracks_inventory = 0)
      );
      CREATE UNIQUE INDEX catalog_sku_unique ON catalog_items(business_id, sku) WHERE sku <> '' AND archived_at IS NULL;
      CREATE UNIQUE INDEX catalog_barcode_unique ON catalog_items(business_id, barcode) WHERE barcode <> '' AND archived_at IS NULL;
      CREATE INDEX catalog_search ON catalog_items(business_id, archived_at, item_type, name COLLATE NOCASE);

      CREATE TABLE customers (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        code TEXT NOT NULL,
        name TEXT NOT NULL CHECK(length(trim(name)) > 0),
        contact_person TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        city TEXT NOT NULL DEFAULT '',
        category_id TEXT,
        credit_limit_minor INTEGER NOT NULL DEFAULT 0 CHECK(credit_limit_minor >= 0),
        credit_days INTEGER NOT NULL DEFAULT 0 CHECK(credit_days >= 0),
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        archived_at TEXT,
        version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
        UNIQUE(business_id, id),
        UNIQUE(business_id, code),
        FOREIGN KEY(business_id) REFERENCES businesses(id) ON DELETE CASCADE,
        FOREIGN KEY(business_id, category_id) REFERENCES categories(business_id, id)
      );
      CREATE INDEX customers_search ON customers(business_id, archived_at, name COLLATE NOCASE);
      CREATE INDEX customers_phone ON customers(business_id, phone);

      CREATE TABLE suppliers (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        code TEXT NOT NULL,
        name TEXT NOT NULL CHECK(length(trim(name)) > 0),
        contact_person TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        city TEXT NOT NULL DEFAULT '',
        category_id TEXT,
        payment_terms_days INTEGER NOT NULL DEFAULT 0 CHECK(payment_terms_days >= 0),
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        archived_at TEXT,
        version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
        UNIQUE(business_id, id),
        UNIQUE(business_id, code),
        FOREIGN KEY(business_id) REFERENCES businesses(id) ON DELETE CASCADE,
        FOREIGN KEY(business_id, category_id) REFERENCES categories(business_id, id)
      );
      CREATE INDEX suppliers_search ON suppliers(business_id, archived_at, name COLLATE NOCASE);
      CREATE INDEX suppliers_phone ON suppliers(business_id, phone);

      CREATE TABLE warehouses (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        name TEXT NOT NULL,
        address TEXT NOT NULL DEFAULT '',
        city TEXT NOT NULL DEFAULT '',
        is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
        created_at TEXT NOT NULL,
        archived_at TEXT,
        UNIQUE(business_id, id),
        FOREIGN KEY(business_id) REFERENCES businesses(id) ON DELETE CASCADE
      );
      CREATE UNIQUE INDEX one_default_warehouse ON warehouses(business_id) WHERE is_default = 1 AND archived_at IS NULL;

      CREATE TABLE financial_accounts (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        name TEXT NOT NULL,
        account_type TEXT NOT NULL CHECK(account_type IN ('cash','bank','wallet','other')),
        currency_code TEXT NOT NULL,
        ledger_account_id TEXT NOT NULL,
        is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        archived_at TEXT,
        UNIQUE(business_id, id),
        FOREIGN KEY(business_id, currency_code) REFERENCES businesses(id, currency_code),
        FOREIGN KEY(business_id, ledger_account_id) REFERENCES chart_of_accounts(business_id, id)
      );
      CREATE UNIQUE INDEX one_default_financial_account ON financial_accounts(business_id) WHERE is_default = 1 AND archived_at IS NULL;

      CREATE TABLE chart_of_accounts (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        account_type TEXT NOT NULL CHECK(account_type IN ('asset','liability','equity','income','expense')),
        normal_side TEXT NOT NULL CHECK(normal_side IN ('debit','credit')),
        system_key TEXT NOT NULL,
        parent_id TEXT,
        archived_at TEXT,
        UNIQUE(business_id, id),
        UNIQUE(business_id, code),
        UNIQUE(business_id, system_key),
        FOREIGN KEY(business_id) REFERENCES businesses(id) ON DELETE CASCADE,
        FOREIGN KEY(business_id, parent_id) REFERENCES chart_of_accounts(business_id, id)
      );

      CREATE TABLE invoices (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        invoice_number TEXT,
        customer_id TEXT,
        warehouse_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        currency_code TEXT NOT NULL,
        transaction_date TEXT NOT NULL,
        due_date TEXT,
        state TEXT NOT NULL CHECK(state IN ('draft','finalized','cancelled')),
        subtotal_minor INTEGER NOT NULL DEFAULT 0 CHECK(subtotal_minor >= 0),
        item_discount_minor INTEGER NOT NULL DEFAULT 0 CHECK(item_discount_minor >= 0),
        document_discount_minor INTEGER NOT NULL DEFAULT 0 CHECK(document_discount_minor >= 0),
        tax_minor INTEGER NOT NULL DEFAULT 0 CHECK(tax_minor >= 0),
        shipping_minor INTEGER NOT NULL DEFAULT 0 CHECK(shipping_minor >= 0),
        charges_minor INTEGER NOT NULL DEFAULT 0 CHECK(charges_minor >= 0),
        total_minor INTEGER NOT NULL DEFAULT 0 CHECK(total_minor >= 0),
        notes TEXT NOT NULL DEFAULT '',
        terms TEXT NOT NULL DEFAULT '',
        finalized_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        archived_at TEXT,
        version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
        UNIQUE(business_id, id),
        UNIQUE(business_id, invoice_number),
        UNIQUE(business_id, operation_id),
        FOREIGN KEY(business_id) REFERENCES businesses(id),
        FOREIGN KEY(business_id, customer_id) REFERENCES customers(business_id, id),
        FOREIGN KEY(business_id, warehouse_id) REFERENCES warehouses(business_id, id),
        FOREIGN KEY(business_id, currency_code) REFERENCES businesses(id, currency_code),
        FOREIGN KEY(business_id, operation_id) REFERENCES operations(business_id, id),
        CHECK(state = 'draft' OR (invoice_number IS NOT NULL AND finalized_at IS NOT NULL))
      );
      CREATE INDEX invoices_business_date ON invoices(business_id, transaction_date DESC, id);
      CREATE INDEX invoices_customer_date ON invoices(business_id, customer_id, transaction_date DESC);
      CREATE INDEX invoices_number ON invoices(business_id, invoice_number);

      CREATE TABLE invoice_items (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        invoice_id TEXT NOT NULL,
        catalog_item_id TEXT,
        item_type TEXT NOT NULL CHECK(item_type IN ('product','service')),
        description_snapshot TEXT NOT NULL,
        sku_snapshot TEXT NOT NULL DEFAULT '',
        quantity_milli INTEGER NOT NULL CHECK(quantity_milli > 0),
        unit_price_minor INTEGER NOT NULL CHECK(unit_price_minor >= 0),
        gross_minor INTEGER NOT NULL CHECK(gross_minor >= 0),
        discount_minor INTEGER NOT NULL DEFAULT 0 CHECK(discount_minor BETWEEN 0 AND gross_minor),
        document_discount_minor INTEGER NOT NULL DEFAULT 0 CHECK(document_discount_minor >= 0),
        taxable_minor INTEGER NOT NULL DEFAULT 0 CHECK(taxable_minor >= 0),
        tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK(tax_rate_bps BETWEEN 0 AND 10000),
        tax_minor INTEGER NOT NULL DEFAULT 0 CHECK(tax_minor >= 0),
        total_minor INTEGER NOT NULL CHECK(total_minor >= 0),
        cost_minor INTEGER NOT NULL DEFAULT 0 CHECK(cost_minor >= 0),
        tax_inclusive INTEGER NOT NULL DEFAULT 0 CHECK(tax_inclusive IN (0,1)),
        UNIQUE(business_id, id),
        FOREIGN KEY(business_id, invoice_id) REFERENCES invoices(business_id, id) ON DELETE CASCADE,
        FOREIGN KEY(business_id, catalog_item_id) REFERENCES catalog_items(business_id, id)
      );
      CREATE INDEX invoice_items_invoice ON invoice_items(business_id, invoice_id);

      CREATE TABLE quotations (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        quotation_number TEXT NOT NULL,
        customer_id TEXT NOT NULL,
        warehouse_id TEXT NOT NULL,
        currency_code TEXT NOT NULL,
        transaction_date TEXT NOT NULL,
        valid_until TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('draft','sent','accepted','rejected','expired','converted')),
        converted_invoice_id TEXT,
        operation_id TEXT NOT NULL,
        subtotal_minor INTEGER NOT NULL DEFAULT 0 CHECK(subtotal_minor >= 0),
        discount_minor INTEGER NOT NULL DEFAULT 0 CHECK(discount_minor >= 0),
        tax_minor INTEGER NOT NULL DEFAULT 0 CHECK(tax_minor >= 0),
        total_minor INTEGER NOT NULL DEFAULT 0 CHECK(total_minor >= 0),
        notes TEXT NOT NULL DEFAULT '',
        terms TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(business_id, id),
        UNIQUE(business_id, quotation_number),
        UNIQUE(business_id, operation_id),
        FOREIGN KEY(business_id) REFERENCES businesses(id),
        FOREIGN KEY(business_id, customer_id) REFERENCES customers(business_id, id),
        FOREIGN KEY(business_id, warehouse_id) REFERENCES warehouses(business_id, id),
        FOREIGN KEY(business_id, currency_code) REFERENCES businesses(id, currency_code),
        FOREIGN KEY(business_id, converted_invoice_id) REFERENCES invoices(business_id, id),
        FOREIGN KEY(business_id, operation_id) REFERENCES operations(business_id, id)
      );
      CREATE TABLE quotation_items (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        quotation_id TEXT NOT NULL,
        catalog_item_id TEXT,
        item_type TEXT NOT NULL CHECK(item_type IN ('product','service')),
        description_snapshot TEXT NOT NULL,
        quantity_milli INTEGER NOT NULL CHECK(quantity_milli > 0),
        unit_price_minor INTEGER NOT NULL CHECK(unit_price_minor >= 0),
        discount_minor INTEGER NOT NULL DEFAULT 0 CHECK(discount_minor >= 0),
        tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK(tax_rate_bps BETWEEN 0 AND 10000),
        tax_minor INTEGER NOT NULL DEFAULT 0 CHECK(tax_minor >= 0),
        total_minor INTEGER NOT NULL CHECK(total_minor >= 0),
        FOREIGN KEY(business_id, quotation_id) REFERENCES quotations(business_id, id) ON DELETE CASCADE,
        FOREIGN KEY(business_id, catalog_item_id) REFERENCES catalog_items(business_id, id)
      );

      CREATE TABLE purchases (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        purchase_number TEXT,
        supplier_id TEXT NOT NULL,
        warehouse_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        currency_code TEXT NOT NULL,
        transaction_date TEXT NOT NULL,
        due_date TEXT,
        supplier_bill_no TEXT NOT NULL DEFAULT '',
        state TEXT NOT NULL CHECK(state IN ('draft','finalized','cancelled')),
        subtotal_minor INTEGER NOT NULL DEFAULT 0 CHECK(subtotal_minor >= 0),
        discount_minor INTEGER NOT NULL DEFAULT 0 CHECK(discount_minor >= 0),
        tax_minor INTEGER NOT NULL DEFAULT 0 CHECK(tax_minor >= 0),
        shipping_minor INTEGER NOT NULL DEFAULT 0 CHECK(shipping_minor >= 0),
        charges_minor INTEGER NOT NULL DEFAULT 0 CHECK(charges_minor >= 0),
        total_minor INTEGER NOT NULL DEFAULT 0 CHECK(total_minor >= 0),
        finalized_at TEXT,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(business_id, id),
        UNIQUE(business_id, purchase_number),
        UNIQUE(business_id, operation_id),
        FOREIGN KEY(business_id) REFERENCES businesses(id),
        FOREIGN KEY(business_id, supplier_id) REFERENCES suppliers(business_id, id),
        FOREIGN KEY(business_id, warehouse_id) REFERENCES warehouses(business_id, id),
        FOREIGN KEY(business_id, currency_code) REFERENCES businesses(id, currency_code),
        FOREIGN KEY(business_id, operation_id) REFERENCES operations(business_id, id),
        CHECK(state = 'draft' OR (purchase_number IS NOT NULL AND finalized_at IS NOT NULL))
      );
      CREATE INDEX purchases_business_date ON purchases(business_id, transaction_date DESC, id);
      CREATE TABLE purchase_items (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        purchase_id TEXT NOT NULL,
        catalog_item_id TEXT NOT NULL,
        description_snapshot TEXT NOT NULL,
        quantity_milli INTEGER NOT NULL CHECK(quantity_milli > 0),
        unit_cost_minor INTEGER NOT NULL CHECK(unit_cost_minor >= 0),
        gross_minor INTEGER NOT NULL CHECK(gross_minor >= 0),
        discount_minor INTEGER NOT NULL DEFAULT 0 CHECK(discount_minor BETWEEN 0 AND gross_minor),
        tax_rate_bps INTEGER NOT NULL DEFAULT 0 CHECK(tax_rate_bps BETWEEN 0 AND 10000),
        tax_minor INTEGER NOT NULL DEFAULT 0 CHECK(tax_minor >= 0),
        total_minor INTEGER NOT NULL CHECK(total_minor >= 0),
        UNIQUE(business_id, id),
        FOREIGN KEY(business_id, purchase_id) REFERENCES purchases(business_id, id) ON DELETE CASCADE,
        FOREIGN KEY(business_id, catalog_item_id) REFERENCES catalog_items(business_id, id)
      );

      CREATE TABLE payments (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        payment_number TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        direction TEXT NOT NULL CHECK(direction IN ('in','out')),
        party_type TEXT NOT NULL CHECK(party_type IN ('customer','supplier','other')),
        party_id TEXT,
        financial_account_id TEXT NOT NULL,
        currency_code TEXT NOT NULL,
        payment_method TEXT NOT NULL CHECK(payment_method IN ('cash','bank','card','cheque','easypaisa','jazzcash','other')),
        method_reference TEXT NOT NULL DEFAULT '',
        transaction_date TEXT NOT NULL,
        amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
        state TEXT NOT NULL CHECK(state IN ('posted','reversed')),
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        reversed_at TEXT,
        UNIQUE(business_id, id),
        UNIQUE(business_id, payment_number),
        UNIQUE(business_id, operation_id),
        FOREIGN KEY(business_id) REFERENCES businesses(id),
        FOREIGN KEY(business_id, financial_account_id) REFERENCES financial_accounts(business_id, id),
        FOREIGN KEY(business_id, currency_code) REFERENCES businesses(id, currency_code),
        FOREIGN KEY(business_id, operation_id) REFERENCES operations(business_id, id)
      );
      CREATE INDEX payments_party_date ON payments(business_id, party_type, party_id, transaction_date DESC);
      CREATE TABLE payment_allocations (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        payment_id TEXT NOT NULL,
        invoice_id TEXT,
        purchase_id TEXT,
        amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
        created_at TEXT NOT NULL,
        FOREIGN KEY(business_id, payment_id) REFERENCES payments(business_id, id),
        FOREIGN KEY(business_id, invoice_id) REFERENCES invoices(business_id, id),
        FOREIGN KEY(business_id, purchase_id) REFERENCES purchases(business_id, id),
        CHECK((invoice_id IS NOT NULL AND purchase_id IS NULL) OR (invoice_id IS NULL AND purchase_id IS NOT NULL))
      );
      CREATE TRIGGER payment_allocation_validates_invoice
      BEFORE INSERT ON payment_allocations WHEN NEW.invoice_id IS NOT NULL
      BEGIN
        SELECT CASE WHEN NOT EXISTS (
          SELECT 1 FROM payments p JOIN invoices i ON i.business_id=p.business_id AND i.id=NEW.invoice_id
          WHERE p.business_id=NEW.business_id AND p.id=NEW.payment_id AND p.direction='in'
            AND p.state='posted' AND i.state='finalized'
            AND ((i.customer_id IS NULL AND p.party_type='other' AND p.party_id IS NULL)
              OR (i.customer_id IS NOT NULL AND p.party_type='customer' AND p.party_id=i.customer_id))
        ) THEN RAISE(ABORT, 'payment does not match finalized invoice/customer') END;
        SELECT CASE WHEN
          (SELECT COALESCE(SUM(a.amount_minor),0) FROM payment_allocations a JOIN payments p ON p.business_id=a.business_id AND p.id=a.payment_id WHERE a.business_id=NEW.business_id AND a.payment_id=NEW.payment_id AND p.state='posted') + NEW.amount_minor
          > (SELECT amount_minor FROM payments WHERE business_id=NEW.business_id AND id=NEW.payment_id)
        THEN RAISE(ABORT, 'payment allocations exceed payment amount') END;
        SELECT CASE WHEN
          (SELECT COALESCE(SUM(a.amount_minor),0) FROM payment_allocations a JOIN payments p ON p.business_id=a.business_id AND p.id=a.payment_id WHERE a.business_id=NEW.business_id AND a.invoice_id=NEW.invoice_id AND p.state='posted') + NEW.amount_minor
          > (SELECT total_minor FROM invoices WHERE business_id=NEW.business_id AND id=NEW.invoice_id)
        THEN RAISE(ABORT, 'payment allocations exceed invoice balance') END;
      END;
      CREATE TRIGGER payment_allocation_validates_purchase
      BEFORE INSERT ON payment_allocations WHEN NEW.purchase_id IS NOT NULL
      BEGIN
        SELECT CASE WHEN NOT EXISTS (
          SELECT 1 FROM payments p JOIN purchases d ON d.business_id=p.business_id AND d.id=NEW.purchase_id
          WHERE p.business_id=NEW.business_id AND p.id=NEW.payment_id AND p.direction='out'
            AND p.state='posted' AND d.state='finalized'
            AND p.party_type='supplier' AND p.party_id=d.supplier_id
        ) THEN RAISE(ABORT, 'payment does not match finalized purchase/supplier') END;
        SELECT CASE WHEN
          (SELECT COALESCE(SUM(a.amount_minor),0) FROM payment_allocations a JOIN payments p ON p.business_id=a.business_id AND p.id=a.payment_id WHERE a.business_id=NEW.business_id AND a.payment_id=NEW.payment_id AND p.state='posted') + NEW.amount_minor
          > (SELECT amount_minor FROM payments WHERE business_id=NEW.business_id AND id=NEW.payment_id)
        THEN RAISE(ABORT, 'payment allocations exceed payment amount') END;
        SELECT CASE WHEN
          (SELECT COALESCE(SUM(a.amount_minor),0) FROM payment_allocations a JOIN payments p ON p.business_id=a.business_id AND p.id=a.payment_id WHERE a.business_id=NEW.business_id AND a.purchase_id=NEW.purchase_id AND p.state='posted') + NEW.amount_minor
          > (SELECT total_minor FROM purchases WHERE business_id=NEW.business_id AND id=NEW.purchase_id)
        THEN RAISE(ABORT, 'payment allocations exceed purchase balance') END;
      END;

      CREATE TABLE stock_balances (
        business_id TEXT NOT NULL,
        catalog_item_id TEXT NOT NULL,
        warehouse_id TEXT NOT NULL,
        quantity_milli INTEGER NOT NULL DEFAULT 0,
        inventory_value_minor INTEGER NOT NULL DEFAULT 0 CHECK(inventory_value_minor >= 0),
        updated_at TEXT NOT NULL,
        PRIMARY KEY(business_id, catalog_item_id, warehouse_id),
        FOREIGN KEY(business_id, catalog_item_id) REFERENCES catalog_items(business_id, id),
        FOREIGN KEY(business_id, warehouse_id) REFERENCES warehouses(business_id, id)
      );
      CREATE INDEX stock_balances_warehouse ON stock_balances(business_id, warehouse_id, catalog_item_id);
      CREATE TABLE stock_movements (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        catalog_item_id TEXT NOT NULL,
        warehouse_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        movement_type TEXT NOT NULL CHECK(movement_type IN ('opening','purchase','sale','sales_return','purchase_return','adjustment_in','adjustment_out','transfer_in','transfer_out','reconciliation','reversal')),
        quantity_delta_milli INTEGER NOT NULL CHECK(quantity_delta_milli <> 0),
        value_delta_minor INTEGER NOT NULL,
        unit_cost_snapshot_minor INTEGER NOT NULL DEFAULT 0 CHECK(unit_cost_snapshot_minor >= 0),
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        transaction_date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        UNIQUE(business_id, operation_id, catalog_item_id, warehouse_id, movement_type, source_id),
        FOREIGN KEY(business_id, catalog_item_id) REFERENCES catalog_items(business_id, id),
        FOREIGN KEY(business_id, warehouse_id) REFERENCES warehouses(business_id, id),
        FOREIGN KEY(business_id, operation_id) REFERENCES operations(business_id, id)
      );
      CREATE INDEX stock_movements_item_date ON stock_movements(business_id, catalog_item_id, transaction_date DESC, created_at DESC);

      CREATE TABLE expenses (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        expense_number TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        category_id TEXT,
        expense_account_id TEXT NOT NULL,
        financial_account_id TEXT NOT NULL,
        currency_code TEXT NOT NULL,
        transaction_date TEXT NOT NULL,
        title TEXT NOT NULL,
        payee TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
        state TEXT NOT NULL CHECK(state IN ('posted','reversed')),
        created_at TEXT NOT NULL,
        reversed_at TEXT,
        UNIQUE(business_id, id),
        UNIQUE(business_id, expense_number),
        UNIQUE(business_id, operation_id),
        FOREIGN KEY(business_id) REFERENCES businesses(id),
        FOREIGN KEY(business_id, category_id) REFERENCES categories(business_id, id),
        FOREIGN KEY(business_id, expense_account_id) REFERENCES chart_of_accounts(business_id, id),
        FOREIGN KEY(business_id, financial_account_id) REFERENCES financial_accounts(business_id, id),
        FOREIGN KEY(business_id, currency_code) REFERENCES businesses(id, currency_code),
        FOREIGN KEY(business_id, operation_id) REFERENCES operations(business_id, id)
      );
      CREATE INDEX expenses_business_date ON expenses(business_id, transaction_date DESC);

      CREATE TABLE journal_entries (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        entry_number TEXT NOT NULL,
        transaction_date TEXT NOT NULL,
        description TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('draft','posted','reversed')),
        currency_code TEXT NOT NULL,
        created_at TEXT NOT NULL,
        posted_at TEXT,
        reversal_of_id TEXT,
        UNIQUE(business_id, id),
        UNIQUE(business_id, entry_number),
        UNIQUE(business_id, operation_id),
        FOREIGN KEY(business_id) REFERENCES businesses(id),
        FOREIGN KEY(business_id, operation_id) REFERENCES operations(business_id, id),
        FOREIGN KEY(business_id, currency_code) REFERENCES businesses(id, currency_code),
        FOREIGN KEY(business_id, reversal_of_id) REFERENCES journal_entries(business_id, id),
        CHECK(state <> 'posted' OR posted_at IS NOT NULL)
      );
      CREATE INDEX journal_entries_date ON journal_entries(business_id, transaction_date, entry_number);
      CREATE TABLE journal_lines (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        journal_entry_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        party_type TEXT CHECK(party_type IN ('customer','supplier')),
        party_id TEXT,
        debit_minor INTEGER NOT NULL DEFAULT 0 CHECK(debit_minor >= 0),
        credit_minor INTEGER NOT NULL DEFAULT 0 CHECK(credit_minor >= 0),
        memo TEXT NOT NULL DEFAULT '',
        FOREIGN KEY(business_id, journal_entry_id) REFERENCES journal_entries(business_id, id),
        FOREIGN KEY(business_id, account_id) REFERENCES chart_of_accounts(business_id, id),
        CHECK((debit_minor > 0 AND credit_minor = 0) OR (credit_minor > 0 AND debit_minor = 0)),
        CHECK((party_type IS NULL AND party_id IS NULL) OR (party_type IS NOT NULL AND party_id IS NOT NULL))
      );
      CREATE INDEX journal_lines_account ON journal_lines(business_id, account_id, journal_entry_id);
      CREATE INDEX journal_lines_party ON journal_lines(business_id, party_type, party_id, journal_entry_id);
      CREATE TRIGGER journal_post_requires_balance
      BEFORE UPDATE OF state ON journal_entries
      WHEN NEW.state = 'posted' AND OLD.state = 'draft'
      BEGIN
        SELECT CASE WHEN
          (SELECT COUNT(*) FROM journal_lines WHERE business_id = NEW.business_id AND journal_entry_id = NEW.id) < 2
          OR
          (SELECT COALESCE(SUM(debit_minor),0) FROM journal_lines WHERE business_id = NEW.business_id AND journal_entry_id = NEW.id)
          <> (SELECT COALESCE(SUM(credit_minor),0) FROM journal_lines WHERE business_id = NEW.business_id AND journal_entry_id = NEW.id)
        THEN RAISE(ABORT, 'journal entry must be balanced before posting') END;
      END;
      CREATE TRIGGER journal_posted_immutable_update
      BEFORE UPDATE ON journal_entries WHEN OLD.state IN ('posted','reversed')
      BEGIN SELECT RAISE(ABORT, 'posted journal entries are immutable'); END;
      CREATE TRIGGER journal_posted_immutable_delete
      BEFORE DELETE ON journal_entries WHEN OLD.state IN ('posted','reversed')
      BEGIN SELECT RAISE(ABORT, 'posted journal entries cannot be deleted'); END;
      CREATE TRIGGER journal_lines_posted_immutable_insert
      BEFORE INSERT ON journal_lines
      WHEN EXISTS (SELECT 1 FROM journal_entries WHERE business_id=NEW.business_id AND id=NEW.journal_entry_id AND state IN ('posted','reversed'))
      BEGIN SELECT RAISE(ABORT, 'cannot edit lines on a posted journal entry'); END;
      CREATE TRIGGER journal_lines_posted_immutable_update
      BEFORE UPDATE ON journal_lines
      WHEN EXISTS (SELECT 1 FROM journal_entries WHERE business_id=OLD.business_id AND id=OLD.journal_entry_id AND state IN ('posted','reversed'))
      BEGIN SELECT RAISE(ABORT, 'cannot edit lines on a posted journal entry'); END;
      CREATE TRIGGER journal_lines_posted_immutable_delete
      BEFORE DELETE ON journal_lines
      WHEN EXISTS (SELECT 1 FROM journal_entries WHERE business_id=OLD.business_id AND id=OLD.journal_entry_id AND state IN ('posted','reversed'))
      BEGIN SELECT RAISE(ABORT, 'cannot edit lines on a posted journal entry'); END;

      CREATE TABLE sales_returns (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        return_number TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        invoice_id TEXT NOT NULL,
        customer_id TEXT,
        transaction_date TEXT NOT NULL,
        total_minor INTEGER NOT NULL CHECK(total_minor >= 0),
        refund_minor INTEGER NOT NULL DEFAULT 0 CHECK(refund_minor BETWEEN 0 AND total_minor),
        created_at TEXT NOT NULL,
        UNIQUE(business_id, id), UNIQUE(business_id, return_number), UNIQUE(business_id, operation_id),
        FOREIGN KEY(business_id, invoice_id) REFERENCES invoices(business_id, id),
        FOREIGN KEY(business_id, customer_id) REFERENCES customers(business_id, id),
        FOREIGN KEY(business_id, operation_id) REFERENCES operations(business_id, id)
      );
      CREATE TABLE sales_return_items (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        return_id TEXT NOT NULL,
        invoice_item_id TEXT NOT NULL,
        quantity_milli INTEGER NOT NULL CHECK(quantity_milli > 0),
        subtotal_minor INTEGER NOT NULL CHECK(subtotal_minor >= 0),
        tax_minor INTEGER NOT NULL CHECK(tax_minor >= 0),
        total_minor INTEGER NOT NULL CHECK(total_minor >= 0),
        cost_minor INTEGER NOT NULL DEFAULT 0 CHECK(cost_minor >= 0),
        restockable INTEGER NOT NULL CHECK(restockable IN (0,1)),
        FOREIGN KEY(business_id, return_id) REFERENCES sales_returns(business_id, id),
        FOREIGN KEY(business_id, invoice_item_id) REFERENCES invoice_items(business_id, id)
      );
      CREATE TRIGGER sales_return_quantity_limit
      BEFORE INSERT ON sales_return_items
      BEGIN
        SELECT CASE WHEN NOT EXISTS (
          SELECT 1 FROM sales_returns r JOIN invoice_items i ON i.business_id=r.business_id AND i.invoice_id=r.invoice_id AND i.id=NEW.invoice_item_id
          WHERE r.business_id=NEW.business_id AND r.id=NEW.return_id
        ) THEN RAISE(ABORT, 'return line must belong to its original invoice') END;
        SELECT CASE WHEN
          (SELECT COALESCE(SUM(x.quantity_milli),0) FROM sales_return_items x JOIN sales_returns r ON r.business_id=x.business_id AND r.id=x.return_id WHERE r.business_id=NEW.business_id AND r.invoice_id=(SELECT invoice_id FROM sales_returns WHERE business_id=NEW.business_id AND id=NEW.return_id) AND x.invoice_item_id=NEW.invoice_item_id) + NEW.quantity_milli
          > (SELECT quantity_milli FROM invoice_items WHERE business_id=NEW.business_id AND id=NEW.invoice_item_id)
        THEN RAISE(ABORT, 'sales return exceeds invoiced quantity') END;
      END;
      CREATE TABLE purchase_returns (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        return_number TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        purchase_id TEXT NOT NULL,
        supplier_id TEXT NOT NULL,
        transaction_date TEXT NOT NULL,
        total_minor INTEGER NOT NULL CHECK(total_minor >= 0),
        refund_minor INTEGER NOT NULL DEFAULT 0 CHECK(refund_minor BETWEEN 0 AND total_minor),
        created_at TEXT NOT NULL,
        UNIQUE(business_id, id), UNIQUE(business_id, return_number), UNIQUE(business_id, operation_id),
        FOREIGN KEY(business_id, purchase_id) REFERENCES purchases(business_id, id),
        FOREIGN KEY(business_id, supplier_id) REFERENCES suppliers(business_id, id),
        FOREIGN KEY(business_id, operation_id) REFERENCES operations(business_id, id)
      );
      CREATE TABLE purchase_return_items (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        return_id TEXT NOT NULL,
        purchase_item_id TEXT NOT NULL,
        quantity_milli INTEGER NOT NULL CHECK(quantity_milli > 0),
        total_minor INTEGER NOT NULL CHECK(total_minor >= 0),
        FOREIGN KEY(business_id, return_id) REFERENCES purchase_returns(business_id, id),
        FOREIGN KEY(business_id, purchase_item_id) REFERENCES purchase_items(business_id, id)
      );
      CREATE TRIGGER purchase_return_quantity_limit
      BEFORE INSERT ON purchase_return_items
      BEGIN
        SELECT CASE WHEN NOT EXISTS (
          SELECT 1 FROM purchase_returns r JOIN purchase_items i ON i.business_id=r.business_id AND i.purchase_id=r.purchase_id AND i.id=NEW.purchase_item_id
          WHERE r.business_id=NEW.business_id AND r.id=NEW.return_id
        ) THEN RAISE(ABORT, 'return line must belong to its original purchase') END;
        SELECT CASE WHEN
          (SELECT COALESCE(SUM(x.quantity_milli),0) FROM purchase_return_items x JOIN purchase_returns r ON r.business_id=x.business_id AND r.id=x.return_id WHERE r.business_id=NEW.business_id AND r.purchase_id=(SELECT purchase_id FROM purchase_returns WHERE business_id=NEW.business_id AND id=NEW.return_id) AND x.purchase_item_id=NEW.purchase_item_id) + NEW.quantity_milli
          > (SELECT quantity_milli FROM purchase_items WHERE business_id=NEW.business_id AND id=NEW.purchase_item_id)
        THEN RAISE(ABORT, 'purchase return exceeds purchased quantity') END;
      END;

      CREATE TABLE account_transfers (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        from_account_id TEXT NOT NULL,
        to_account_id TEXT NOT NULL,
        amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
        currency_code TEXT NOT NULL,
        transaction_date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(business_id, operation_id),
        FOREIGN KEY(business_id, from_account_id) REFERENCES financial_accounts(business_id, id),
        FOREIGN KEY(business_id, to_account_id) REFERENCES financial_accounts(business_id, id),
        FOREIGN KEY(business_id, currency_code) REFERENCES businesses(id, currency_code),
        FOREIGN KEY(business_id, operation_id) REFERENCES operations(business_id, id),
        CHECK(from_account_id <> to_account_id)
      );

      CREATE TABLE audit_logs (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        operation_id TEXT,
        actor_device_id TEXT,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        summary_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        FOREIGN KEY(business_id) REFERENCES businesses(id),
        FOREIGN KEY(operation_id) REFERENCES operations(id),
        FOREIGN KEY(actor_device_id) REFERENCES devices(id)
      );
      CREATE INDEX audit_business_created ON audit_logs(business_id, created_at DESC);
      CREATE TRIGGER audit_logs_no_update BEFORE UPDATE ON audit_logs
      BEGIN SELECT RAISE(ABORT, 'audit history is append-only'); END;
      CREATE TRIGGER audit_logs_no_delete BEFORE DELETE ON audit_logs
      BEGIN SELECT RAISE(ABORT, 'audit history is append-only'); END;

      CREATE TABLE backup_history (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT,
        format_version INTEGER NOT NULL,
        schema_version INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        file_name TEXT NOT NULL,
        file_size_bytes INTEGER NOT NULL CHECK(file_size_bytes >= 0),
        record_counts_json TEXT NOT NULL,
        integrity_sha256 TEXT,
        state TEXT NOT NULL CHECK(state IN ('created','exported','restored','failed')),
        FOREIGN KEY(business_id) REFERENCES businesses(id)
      );

      CREATE TABLE activity_events (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        operation_id TEXT,
        event_type TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        entity_type TEXT,
        entity_id TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY(business_id) REFERENCES businesses(id),
        FOREIGN KEY(operation_id) REFERENCES operations(id)
      );
      CREATE INDEX activity_business_created ON activity_events(business_id, created_at DESC);
    `,
  },
  {
    version: 2,
    name: 'protect_journal_posting_boundaries',
    sql: `
      CREATE TRIGGER journal_insert_requires_draft
      BEFORE INSERT ON journal_entries WHEN NEW.state <> 'draft'
      BEGIN SELECT RAISE(ABORT, 'journal entries must begin as drafts'); END;

      CREATE TRIGGER journal_draft_transition
      BEFORE UPDATE OF state ON journal_entries
      WHEN OLD.state = 'draft' AND NEW.state NOT IN ('draft','posted')
      BEGIN SELECT RAISE(ABORT, 'draft journal may only transition to posted'); END;

      CREATE TRIGGER journal_lines_destination_immutable
      BEFORE UPDATE ON journal_lines
      WHEN EXISTS (
        SELECT 1 FROM journal_entries
        WHERE business_id=NEW.business_id AND id=NEW.journal_entry_id
          AND state IN ('posted','reversed')
      )
      BEGIN SELECT RAISE(ABORT, 'cannot move lines into a posted journal entry'); END;

      CREATE TRIGGER journal_reversal_unique
      BEFORE INSERT ON journal_entries WHEN NEW.reversal_of_id IS NOT NULL
      BEGIN
        SELECT CASE WHEN NOT EXISTS (
          SELECT 1 FROM journal_entries
          WHERE business_id=NEW.business_id AND id=NEW.reversal_of_id AND state='posted'
        ) THEN RAISE(ABORT, 'reversal must reference a posted entry in the same business') END;
        SELECT CASE WHEN EXISTS (
          SELECT 1 FROM journal_entries
          WHERE business_id=NEW.business_id AND reversal_of_id=NEW.reversal_of_id
        ) THEN RAISE(ABORT, 'journal has already been reversed') END;
      END;
      CREATE UNIQUE INDEX journal_single_reversal
      ON journal_entries(business_id,reversal_of_id) WHERE reversal_of_id IS NOT NULL;
    `,
  },
  {
    version: 3,
    name: 'controlled_opening_balances_and_corrections',
    sql: `
      CREATE TABLE opening_balances (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        entity_type TEXT NOT NULL CHECK(entity_type IN ('customer','supplier','account','inventory')),
        entity_id TEXT NOT NULL,
        warehouse_id TEXT NOT NULL DEFAULT '',
        amount_minor INTEGER NOT NULL,
        quantity_milli INTEGER NOT NULL DEFAULT 0 CHECK(quantity_milli >= 0),
        operation_id TEXT NOT NULL,
        journal_id TEXT,
        transaction_date TEXT NOT NULL,
        reason TEXT NOT NULL CHECK(length(trim(reason)) > 0),
        created_at TEXT NOT NULL,
        UNIQUE(business_id,entity_type,entity_id,warehouse_id),
        FOREIGN KEY(business_id) REFERENCES businesses(id),
        FOREIGN KEY(operation_id) REFERENCES operations(id),
        FOREIGN KEY(business_id,journal_id) REFERENCES journal_entries(business_id,id)
      );
      CREATE TABLE transaction_corrections (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL,
        original_type TEXT NOT NULL,
        original_id TEXT NOT NULL,
        correction_type TEXT NOT NULL,
        reason TEXT NOT NULL CHECK(length(trim(reason)) > 0),
        operation_id TEXT NOT NULL,
        correction_journal_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(business_id,original_type,original_id),
        FOREIGN KEY(business_id) REFERENCES businesses(id),
        FOREIGN KEY(operation_id) REFERENCES operations(id),
        FOREIGN KEY(business_id,correction_journal_id) REFERENCES journal_entries(business_id,id)
      );
      CREATE TABLE opening_migration_reviews (
        business_id TEXT PRIMARY KEY NOT NULL REFERENCES businesses(id),
        operation_id TEXT NOT NULL UNIQUE,
        summary TEXT NOT NULL,
        reviewed_at TEXT NOT NULL
      );
      -- Supported v1/v2 store no legacy balance columns. Existing journals and
      -- stock are authoritative; inventing carry-forward entries would double them.
      INSERT INTO opening_migration_reviews (business_id,operation_id,summary,reviewed_at)
      SELECT id,'schema3-opening-review:' || id,
        'Schema v1/v2 has no legacy opening balance fields. Existing journals and stock preserved; no automatic opening entries created.',
        strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM businesses;
      INSERT INTO operations (id,business_id,operation_type,entity_type,entity_id,state,result_json,created_at,completed_at)
      SELECT operation_id,business_id,'opening.migration_review','business',business_id,'completed',
        '{"entriesCreated":0,"legacyBalanceFields":false}',reviewed_at,reviewed_at FROM opening_migration_reviews;
      CREATE INDEX journal_party_control ON journal_lines(business_id,party_type,party_id,account_id);
    `,
  },
  {
    version: 4,
    name: 'enforced_accounting_period_locks',
    sql: `
      CREATE TABLE accounting_periods (
        id TEXT PRIMARY KEY NOT NULL,
        business_id TEXT NOT NULL REFERENCES businesses(id),
        start_date TEXT NOT NULL CHECK(length(start_date)=10 AND date(start_date,'+0 days') IS NOT NULL AND date(start_date,'+0 days')=start_date),
        end_date TEXT NOT NULL CHECK(length(end_date)=10 AND date(end_date,'+0 days') IS NOT NULL AND date(end_date,'+0 days')=end_date AND end_date>=start_date),
        status TEXT NOT NULL CHECK(status IN ('closed','reopened')),
        authority_name TEXT NOT NULL CHECK(length(trim(authority_name))>0),
        reason TEXT NOT NULL CHECK(length(trim(reason))>0),
        closed_at TEXT NOT NULL,
        reopened_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(business_id,start_date,end_date)
      );
      CREATE INDEX accounting_period_lock_date ON accounting_periods(business_id,status,start_date,end_date);
      CREATE TRIGGER accounting_period_no_overlap BEFORE INSERT ON accounting_periods
      WHEN EXISTS (SELECT 1 FROM accounting_periods p WHERE p.business_id=NEW.business_id AND p.start_date<=NEW.end_date AND p.end_date>=NEW.start_date)
      BEGIN SELECT RAISE(ABORT,'accounting periods cannot overlap'); END;
      CREATE TRIGGER accounting_period_boundaries_immutable BEFORE UPDATE ON accounting_periods
      WHEN NEW.id<>OLD.id OR NEW.business_id<>OLD.business_id OR NEW.start_date<>OLD.start_date OR NEW.end_date<>OLD.end_date
      BEGIN SELECT RAISE(ABORT,'accounting period boundaries are immutable'); END;
      CREATE TRIGGER accounting_period_no_delete BEFORE DELETE ON accounting_periods
      BEGIN SELECT RAISE(ABORT,'accounting period history cannot be deleted'); END;
      CREATE TRIGGER journal_period_lock_insert BEFORE INSERT ON journal_entries
      WHEN EXISTS (SELECT 1 FROM accounting_periods p WHERE p.business_id=NEW.business_id AND p.status='closed' AND NEW.transaction_date BETWEEN p.start_date AND p.end_date)
      BEGIN SELECT RAISE(ABORT,'Accounting period is closed. Reopen it before posting.'); END;
      CREATE TRIGGER journal_period_lock_update BEFORE UPDATE ON journal_entries
      WHEN EXISTS (SELECT 1 FROM accounting_periods p WHERE p.business_id=NEW.business_id AND p.status='closed' AND NEW.transaction_date BETWEEN p.start_date AND p.end_date)
        OR EXISTS (SELECT 1 FROM accounting_periods p WHERE p.business_id=OLD.business_id AND p.status='closed' AND OLD.transaction_date BETWEEN p.start_date AND p.end_date)
      BEGIN SELECT RAISE(ABORT,'Accounting period is closed. Reopen it before posting.'); END;
      CREATE TRIGGER stock_period_lock_insert BEFORE INSERT ON stock_movements
      WHEN EXISTS (SELECT 1 FROM accounting_periods p WHERE p.business_id=NEW.business_id AND p.status='closed' AND NEW.transaction_date BETWEEN p.start_date AND p.end_date)
      BEGIN SELECT RAISE(ABORT,'Accounting period is closed. Reopen it before posting.'); END;
      CREATE TRIGGER stock_period_lock_update BEFORE UPDATE ON stock_movements
      WHEN EXISTS (SELECT 1 FROM accounting_periods p WHERE p.business_id=OLD.business_id AND p.status='closed' AND OLD.transaction_date BETWEEN p.start_date AND p.end_date)
        OR EXISTS (SELECT 1 FROM accounting_periods p WHERE p.business_id=NEW.business_id AND p.status='closed' AND NEW.transaction_date BETWEEN p.start_date AND p.end_date)
      BEGIN SELECT RAISE(ABORT,'Accounting period is closed. Reopen it before posting.'); END;
      CREATE TRIGGER stock_period_lock_delete BEFORE DELETE ON stock_movements
      WHEN EXISTS (SELECT 1 FROM accounting_periods p WHERE p.business_id=OLD.business_id AND p.status='closed' AND OLD.transaction_date BETWEEN p.start_date AND p.end_date)
      BEGIN SELECT RAISE(ABORT,'Accounting period is closed. Reopen it before posting.'); END;
    `,
  },
  attachmentMigration,
  catalogVariantsMigration,
  syncMigration,
  syncIdentityMigration,
  attachmentSyncMigration,
  stockMovementIdentityMigration,
  purchaseReturnLineCostMigration,
  documentNumberAuthorityMigration,
  {
    version: 13,
    name: 'invoice_template_defaults',
    sql: `
      CREATE TABLE invoice_template_defaults (
        business_id TEXT PRIMARY KEY NOT NULL,
        template_id TEXT,
        revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0),
        pending_template_id TEXT,
        operation_id TEXT,
        queued_template_id TEXT,
        queued_operation_id TEXT,
        conflict INTEGER NOT NULL DEFAULT 0 CHECK(conflict IN (0,1)),
        CHECK((pending_template_id IS NULL)=(operation_id IS NULL)),
        CHECK((queued_template_id IS NULL)=(queued_operation_id IS NULL)),
        CHECK(queued_operation_id IS NULL OR operation_id IS NOT NULL)
      );
    `,
  },
  {
    version: 14,
    name: 'authenticated_snapshot_identities',
    sql: `
      CREATE TABLE sync_recovered_identities (
        project_url TEXT NOT NULL, account_id TEXT NOT NULL, business_id TEXT NOT NULL REFERENCES businesses(id),
        entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
        snapshot_id TEXT NOT NULL, frontier TEXT NOT NULL, request_id TEXT NOT NULL,
        device_id TEXT NOT NULL, generation INTEGER NOT NULL CHECK(generation>0),
        table_name TEXT NOT NULL, record_key TEXT NOT NULL,
        PRIMARY KEY(project_url,account_id,business_id,entity_type,entity_id),
        UNIQUE(project_url,account_id,business_id,table_name,record_key)
      );
    `,
  },
  {
    version: 15,
    name: 'billing_activation_journal',
    sql: `
      CREATE TABLE sync_billing_activation (
        business_id TEXT PRIMARY KEY NOT NULL REFERENCES businesses(id),
        project_url TEXT NOT NULL, account_id TEXT NOT NULL, installation_id TEXT NOT NULL,
        operation_id TEXT UNIQUE NOT NULL, request_json TEXT NOT NULL CHECK(json_valid(request_json)),
        receipt_json TEXT CHECK(receipt_json IS NULL OR json_valid(receipt_json))
      );
      CREATE TRIGGER billing_intent_locked BEFORE UPDATE ON sync_billing_activation
        WHEN OLD.receipt_json IS NOT NULL OR NEW.receipt_json IS NULL OR
          NEW.business_id<>OLD.business_id OR NEW.project_url<>OLD.project_url OR
          NEW.account_id<>OLD.account_id OR NEW.installation_id<>OLD.installation_id OR
          NEW.operation_id<>OLD.operation_id OR NEW.request_json<>OLD.request_json
        BEGIN SELECT RAISE(ABORT,'Immutable billing activation'); END;
      CREATE TRIGGER billing_intent_retained BEFORE DELETE ON sync_billing_activation
        BEGIN SELECT RAISE(ABORT,'Retain billing activation'); END;
      CREATE TRIGGER billing_intent_insert BEFORE INSERT ON sync_billing_activation
        WHEN NEW.receipt_json IS NOT NULL OR EXISTS(SELECT 1 FROM sync_billing_activation
          WHERE business_id=NEW.business_id OR operation_id=NEW.operation_id)
        BEGIN SELECT RAISE(ABORT,'Invalid billing intent'); END;
    `,
  },
  {
    version: 16,
    name: 'historical_payment_tender',
    sql: `
      ALTER TABLE payments ADD COLUMN historical_method_missing INTEGER NOT NULL DEFAULT 0
        CHECK(historical_method_missing IN (0,1) AND (historical_method_missing=0 OR payment_method='other'));
    `,
  },
  {
    version: 17,
    name: 'retry_unprepared_payment_matches',
    sql: `
      UPDATE sync_outbox SET status='pending', last_error_code=NULL, next_retry_at=0
      WHERE status='requires_review' AND last_error_code='unsupported' AND command_type LIKE 'payment.allocate:%'
        AND server_receipt_json IS NULL AND parent_operation_id IS NULL
        AND NOT EXISTS(SELECT 1 FROM sync_prepared_commands p WHERE p.operation_id=sync_outbox.operation_id)
        AND EXISTS(SELECT 1 FROM journal_entries j WHERE j.operation_id=sync_outbox.operation_id
          AND j.business_id=sync_outbox.business_id AND j.source_type='payment_allocation' AND j.state='posted');
    `,
  },
];
