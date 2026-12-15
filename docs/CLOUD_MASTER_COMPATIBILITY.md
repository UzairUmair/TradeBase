# Cloud master compatibility with local schema 6

## Phase 3C additive completion (012)

`202612050012_master_parity_completion.sql` adds executable create retries,
master audit capture and financial-account lifecycle support. It leaves the
existing `create_master` and `update_master` contracts unchanged. The original
006 mappings below remain the baseline; this section supersedes their statements
that general master auditing and financial-account lifecycle are absent.

```sql
select public.create_master_idempotent(business_id, operation_uuid, 'customers', customer_uuid,
  '{"name":"Customer","code":"CUS-00001","credit_days":30}'::jsonb);
select public.update_financial_account(business_id, account_uuid, 1,
  '{"name":"Current account"}'::jsonb);
select public.update_financial_account(business_id, account_uuid, 2,
  '{"archived":true}'::jsonb);
select public.update_financial_account(business_id, account_uuid, 3,
  '{"archived":false}'::jsonb);
```

The create RPC accepts customers, suppliers, warehouses, catalog_items and all
four tables accepted by the original create RPC. Callers supply a stable record
UUID and a separate operation UUID. An operation is scoped to a business and the
master-create command family; it is separate from financial `operations` IDs.
Its durable private receipt binds the table, entity UUID and exact JSONB input.
JSON object key order is immaterial; omitted defaults and explicit defaults are
different payloads. Reusing an operation with a different table, ID or payload
raises `22023`. An exact retry returns the saved creation result, even after
subsequent edits or business archival, and never changes the current row. Current
active, enabled membership is checked before returning any saved result. New
writes still require active-business command access and existing role, reference,
price and inventory guards. Concurrent calls serialize on the business row.
Receipts, insertion and audit capture commit together; failed creates leave no
receipt. A new operation against an existing entity still raises a uniqueness
error. Create/update master RPCs remain separate: there is no implicit upsert.

`master_audit` captures actual inserts and updates from installation onward for
customers, suppliers, warehouses, catalog_items, categories, units,
business_settings, catalog_variant_links and financial_accounts. It records full
before/after row JSON, the current JWT actor when available, and server time;
archive/restore transitions have explicit actions. A privileged maintenance write
without JWT claims has a null actor. The audit is append-only, member-readable
only through the enabled financial-read boundary, and has no client write grants.
The receipts are private and append-only. No existing rows are copied into a
fabricated audit, and no local audit/operation history is imported. Existing
lifecycle and financial audits remain independent records of their own commands.
Business profile edits appear as settings-row audit changes; canonical business
row changes do not have a separate master-audit stream.

Financial accounts gain `archived_at`, `version`, `created_at` and `updated_at`.
Legacy account timestamps remain NULL because their true values are unknown;
version starts at 1 without rewriting history. New accounts keep the existing
`setup`/`account_create` commands and receive real timestamps. The new account
update RPC accepts only name, account_type and a boolean archived state, requires
the existing managerial account-create permission, compares the expected version
(`40001` on conflict), and increments once per accepted write. Clients cannot
write identity, ledger key, timestamps or version, or update accounts directly.
Archived accounts must be restored before ordinary editing. Account type is
fixed once journal-line history exists.

Archival requires zero net posted balance, no referencing draft journal lines,
and removal of the default-financial-account preference. Historical posted
references remain intact. New payment and journal-line inserts reject archived
accounts, covering transfers and older command implementations at the common
write boundary. Restore an archived account before posting a correction or
reversal against it; existing historical references remain readable. Other
command-level correction and dated-funds checks still apply.
An archive changes availability, not past ledger balances or snapshots. There
is no general chart-of-accounts import, account deletion, automatic default
replacement, or client account screen wiring in this migration.

Number allocation, quotations and any numbering preference expansion belong to
011. Migration 012 neither replaces numbering functions nor expands the existing
006 settings allowlist. In particular it does not promise arbitrary local
document_sequences import. Variant children retain their independent catalog
identities and permanent links. Existing restrictions on equal active product
units, nesting, history and tracking remain. Local untracked products and their
variants remain unsupported; 012 does not relax the constraint while posting
still infers inventory movement from product kind. Local unit/category archive
policies and automatic party-code generation are not claimed as exact parity.

Run `api/supabase/tests/master-parity-completion.sql` with `psql -v ON_ERROR_STOP=1`
after all migrations. Its isolated fixtures roll back. The optional upgrade
arguments `-v upgrade_business_id=UUID -v upgrade_account_id=UUID` additionally
verify a pre-012 account with posted balance 321 retains that exact balance,
starts at version 1 with unknown timestamps, and acquires no invented audit.
Create that fixture before installing 012, using setup and owner_contribution.
Run the same suite on an empty database migrated from 001 for the fresh path;
the upgrade path must contain committed data before 012. Native PostgreSQL tests
exercise SQL roles and JWT claims, not PostgREST, GoTrue or hosted deployment.

Native PostgreSQL 17 verification for 012 covered a fresh 001–012 installation,
the committed pre-012 account upgrade described above, and an exact create retry
from a second psql session after committing creation and a later edit. The saved
creation version remained 1, the current row remained at version 2, and the retry
added no audit. The completion, restricted-role, financial lifecycle, private
attachment gateway and all nine original SQL suites passed together on a fresh
database. The completion suite also tests disabled-role RPC denial, collisions,
rollback/reuse after failed creation, integer precision, unsupported untracked
products, stale versions, default references, funded-account archival denial,
archived-account transfer denial, and actual audit immutability and RLS.

Migration `202612040006_master_parity.sql` is additive and follows lifecycle 004
and financial expansion 005. It does not change SQLite or connect local screens
to the cloud. UUIDs supplied by the caller remain stable, including variant child
catalog IDs. This is a storage and database command compatibility contract, not a
claim that every local feature already has cloud UI or posting support.

| Local customers column | Cloud representation / behavior |
| --- | --- |
| id | customers.id, caller-supplied stable UUID |
| business_id | customers.business_id, immutable tenant ownership |
| code | customers.code; trimmed, case-insensitive uniqueness among active nonempty codes; empty legacy codes allowed |
| name | customers.name |
| contact_person | customers.contact_person |
| phone | customers.phone |
| email | customers.email |
| address | customers.address |
| city | customers.city |
| category_id | customers.category_id; same-business customer category |
| credit_limit_minor | customers.credit_limit_minor; nonnegative safe integer; stored preference, not a posting credit-limit enforcement claim |
| credit_days | customers.credit_days; nonnegative integer |
| notes | customers.notes |
| created_at | customers.created_at; preserved on update |
| updated_at | customers.updated_at; server timestamp on write |
| archived_at | customers.archived_at; lifecycle 004 governs archival |
| version | customers.version; server increment; update_master supports optimistic comparison |

| Local suppliers column | Cloud representation / behavior |
| --- | --- |
| id | suppliers.id, stable UUID |
| business_id | suppliers.business_id, immutable |
| code | suppliers.code; same active normalized uniqueness rule as customers |
| name | suppliers.name |
| contact_person | suppliers.contact_person |
| phone | suppliers.phone |
| email | suppliers.email |
| address | suppliers.address |
| city | suppliers.city |
| category_id | suppliers.category_id; same-business supplier category |
| payment_terms_days | suppliers.payment_terms_days; nonnegative integer; not automatic document due-date calculation |
| notes | suppliers.notes |
| created_at | suppliers.created_at |
| updated_at | suppliers.updated_at; server timestamp |
| archived_at | suppliers.archived_at; lifecycle 004 |
| version | suppliers.version; server increment and RPC comparison |

| Local catalog_items column | Cloud representation / behavior |
| --- | --- |
| id | catalog_items.id; parent and variant child are independent catalog records |
| business_id | catalog_items.business_id, immutable |
| item_type | catalog_items.kind (`product` / `service`) |
| name | catalog_items.name |
| sku | catalog_items.sku; active nonempty lower(trim(sku)) unique per business; legacy NULL allowed |
| barcode | catalog_items.barcode; active nonempty lower(trim(barcode)) unique per business |
| category_id | catalog_items.category_id; same-business category matching kind |
| unit_id | catalog_items.unit_id; same-business active unit for assignment; nullable for Phase 3A records |
| description | catalog_items.description |
| purchase_price_minor | catalog_items.purchase_price_minor |
| retail_price_minor | catalog_items.retail_price_minor |
| wholesale_price_minor | catalog_items.wholesale_price_minor |
| minimum_price_minor | catalog_items.minimum_price_minor; stored, not enforced as a posting floor |
| tax_rate_bps | catalog_items.tax_rate_bps, integer 0–10000 |
| tracks_inventory | catalog_items.tracks_inventory boolean; cloud posting supports tracked products and untracked services only; local untracked products cannot be imported as equivalent behavior |
| low_stock_milli | catalog_items.low_stock_milli, nonnegative safe integer |
| image_uri | catalog_items.image_uri; metadata only, does not upload a local file or authorize a Storage object |
| created_at | catalog_items.created_at |
| updated_at | catalog_items.updated_at; server timestamp |
| archived_at | catalog_items.archived_at; lifecycle 004 |
| version | catalog_items.version; server increment and RPC comparison |

All four prices are nonnegative integer currency minor units, bounded by
9,007,199,254,740,991. Changing a price, including a nonzero initial price, requires
an owner/admin under the currently enabled lifecycle roles. The guard recognizes
`manager` if lifecycle later enables that role; this migration does not enable it.
Posting accepts explicit line prices, and financial 005 defines the supported
tax defaults when a line omits a rate. Stored catalog fields do not rewrite a
posted document or its historical snapshots.

Kind, unit, tracking and category assignment cannot change after financial line
or stock movement history. Linked variants additionally freeze kind, unit and
tracking before history. Existing assignments to archived categories remain
readable and can retain the same reference; new assignments require active
categories. A referenced category's kind cannot change. Unit name/short name
cannot change once a linked catalog item has document history.

| Local categories column | Cloud representation / behavior |
| --- | --- |
| id | categories.id |
| business_id | categories.business_id |
| name | categories.name; active normalized uniqueness per business and kind |
| kind | categories.kind; product, service, expense, customer, supplier |
| archived_at | categories.archived_at; update_master can archive/restore with a version |
| created_at | categories.created_at |
| updated_at | categories.updated_at |

| Local units column | Cloud representation / behavior |
| --- | --- |
| id | units.id |
| business_id | units.business_id |
| name | units.name |
| short_name | units.short_name; active normalized uniqueness per business |

Cloud categories and units add version counters. Cloud units also add timestamps
and archived_at. They do not have local lifecycle audit parity; their optimistic
changes use update_master. Catalog references prevent cross-business assignments.

| Local catalog_variant_links column | Cloud representation / behavior |
| --- | --- |
| business_id | catalog_variant_links.business_id |
| parent_catalog_item_id | same column, same-business catalog FK |
| child_catalog_item_id | same column; one permanent link per child per business |
| label | same column; normalized uniqueness per parent |
| created_at | same column |

Cloud links add a UUID id for command addressing. Links require active products
with equal nonnull units and matching inventory tracking. A child cannot become
a parent, nor a parent a child. Links cannot be changed or deleted; archive the
child catalog record. Child stock, prices and transaction history remain under
the child's existing catalog ID. Business locking serializes link creation with
catalog updates so concurrent commands cannot form nested links.

| Local warehouses column | Cloud representation / behavior |
| --- | --- |
| id | warehouses.id |
| business_id | warehouses.business_id |
| name | warehouses.name |
| address | warehouses.address |
| city | warehouses.city |
| is_default | warehouses.is_default boolean; one active default per business |
| created_at | warehouses.created_at |
| archived_at | warehouses.archived_at; lifecycle 004 |

Cloud warehouses add updated_at and version. Once a default_warehouse_id setting
exists, that setting is authoritative and synchronizes is_default in the same
transaction. Switch the setting before archiving its referenced warehouse.
Existing businesses are not seeded with settings or units by this migration.

| Local business_settings column / key | Cloud representation / behavior |
| --- | --- |
| business_id | business_settings.business_id |
| key | same column; explicit allowlist below, immutable |
| value_json | JSONB rather than serialized JSON text |
| updated_at | same column; server timestamp |
| default_warehouse_id | JSON UUID string; same-business active warehouse; synchronizes warehouse flags |
| default_financial_account_id | JSON UUID string; any active same-business financial_accounts ID, including accounts from 005; not limited to a cash ledger key |
| default_tax_rate_bps | JSON integer 0–10000 |
| negative_stock_allowed | JSON false only; negative stock is unsupported |
| default_payment_method | JSON string: cash, bank, card, cheque, easypaisa, jazzcash, other |
| business_profile (cloud key) | Strict JSON profile object; individual local business field mappings below |
| notification.read:* | Unsupported; no arbitrary notification keys in cloud business_settings |

Cloud settings add id, created_at and version. Creation/update requires an
owner/admin with current enabled roles. `invoice_preferences` is an additional
object key supporting only `prefix` (1–12 uppercase letters, digits or hyphens),
`notes` (string), `terms` (string), and `tax_inclusive` (boolean). Unknown fields
and incorrect JSON types fail. Prefix preferences do not reserve document
numbers, mutate historical snapshots or implement local document_sequences.
Payment methods are validated preference metadata, not payment gateway support
or a claim that every financial command stores the preference on its result.

| Local businesses column | Cloud representation / remaining gap |
| --- | --- |
| id | businesses.id; cloud creation RPC creates the ID |
| name | businesses.name, synchronized from business_settings.business_profile.name |
| owner_name | business_settings.business_profile.owner_name |
| phone | business_settings.business_profile.phone |
| email | business_settings.business_profile.email |
| address | business_settings.business_profile.address |
| city | business_settings.business_profile.city |
| country | business_settings.business_profile.country |
| currency_code | businesses.currency_code, synchronized from business_profile.currency_code; immutable after financial or stock history |
| timezone | business_settings.business_profile.timezone; PostgreSQL-known timezone name |
| date_format | business_settings.business_profile.date_format; one of the four local supported formats |
| invoice_prefix | business_settings.invoice_preferences.prefix metadata; not automatic numbering |
| default_tax_rate_bps | business_settings.default_tax_rate_bps |
| registration_no | business_settings.business_profile.registration_no |
| ntn | business_settings.business_profile.ntn |
| strn | business_settings.business_profile.strn |
| fiscal_year_start | business_settings.business_profile.fiscal_year_start; valid MM-DD, including February 29 |
| invoice_notes | business_settings.invoice_preferences.notes metadata |
| terms | business_settings.invoice_preferences.terms metadata |
| logo_uri | business_settings.business_profile.logo_uri; string or null metadata, does not upload a local file |
| created_at | businesses.created_at |
| updated_at | businesses.updated_at; server timestamp on any business update |
| archived_at | businesses.archived_at from 004 |
| version | businesses.version from 004 |

`business_profile` is an allowlisted JSON object in business_settings. Its only
keys are name, currency_code, owner_name, phone, email, address, city, country,
timezone, date_format, registration_no, ntn, strn, fiscal_year_start and logo_uri.
Unknown keys fail, including owner_user_id and membership roles. Values must be
strings of at most 4000 characters; only logo_uri may be null. Name and country
must be nonempty (maximum 200 characters), currency must be three uppercase
letters, timezone must exist in pg_timezone_names, and date_format must be
`DD MMM YYYY`, `DD/MM/YYYY`, `MM/DD/YYYY` or `YYYY-MM-DD`. Fiscal dates use a leap
year for month/day validation. Contact and registration strings are metadata;
the database does not verify email delivery, telephone ownership or tax IDs.

Creating a profile supplies the local defaults for omitted metadata fields and
the current canonical name/currency. Update its full value_json snapshot through
update_master with the settings row's expected version. To preserve fields,
merge edits into the snapshot before submitting it. Omitting a metadata field
resets it to its local default; omitted name/currency retain the canonical row.
The profile row version is the concurrency token for profile edits. A successful
profile change also increments businesses.version once and updates updated_at.
The profile and canonical name/currency update atomically; a currency rejection
rolls back both rows and both versions.

Currency may change before financial history, including after empty account
setup. Any financial document, journal entry, payment, stock movement, or nonzero
stock balance freezes it. The business-row trigger enforces this for privileged
writes and future RPCs too. Profile metadata can still change after history.
The database stores metadata for presentation and export; importing an existing
local business and connecting local profile screens remain separate work.

Local profiles, devices, app_settings, document_sequences, SQLite operation/audit
formats and general chart-of-accounts import are outside migration 006. Account
and financial transaction parity belong to 005 and must be evaluated separately.

The command contract is:

```sql
-- New tables have no direct INSERT/UPDATE/DELETE grants to clients.
select public.create_master(business_id, 'units', stable_uuid,
  '{"name":"Piece","short_name":"pc"}'::jsonb);
select public.update_master(business_id, 'units', stable_uuid, 1,
  '{"name":"Pieces"}'::jsonb);

-- Profile creation fills defaults and copies canonical name/currency.
select public.create_master(business_id, 'business_settings', profile_uuid,
  '{"key":"business_profile","value_json":{"owner_name":"Owner","city":"Lahore"}}'::jsonb);
-- Read value_json and version, merge edits locally, then submit the full object.
select public.update_master(business_id, 'business_settings', profile_uuid, 1,
  jsonb_build_object('value_json', saved_profile || '{"city":"Karachi"}'::jsonb));
```

`create_master` accepts categories, units, business_settings and variant links.
It inserts once; a duplicate stable UUID fails instead of silently changing an
existing record. `update_master` accepts customers, suppliers, warehouses,
catalog_items, categories, units and business_settings, returns the resulting
row JSON, uses explicit per-table field allowlists (including rejection of
server-controlled walk-in flags), rejects identity/version/timestamp/setting-key patches, and raises
SQLSTATE 40001 on a stale version. JSON money and quantity patches must be
nonnegative integer tokens within client precision; fractional JSON values are
rejected before PostgreSQL could round them in a bigint cast. Callers should
send booleans as JSON booleans and timestamps as ISO strings.

The original four master tables retain direct member INSERT grants for Phase 3A
creation compatibility. **Client UPDATE grants are revoked on every master
table**, including these original tables. A raw update fails with SQLSTATE 42501
even for an owner, so clients cannot bypass the expected version by setting a
version field, using an unversioned statement, or choosing another update path.
Use update_master for edits and lifecycle 004 RPCs for existing-table archival
and restoration. Both compare the caller's expected version. Internal default
warehouse synchronization runs atomically as part of its versioned settings
command, rather than providing a second client command path.

Creation writes still pass RLS, ownership immutability, lifecycle, price-role and
history guards. Direct SQL bigint creation inputs are PostgreSQL-typed values;
only the update RPC promises JSON integer token validation. Privileged migration
writers remain able to maintain data; authenticated clients cannot assume that
role. The ownership acceptance fixture must assert raw update denial and use
update_master for its allowed name edit; the immutable historical baseline keeps
its original schema and tests together.

Every new public table has RLS and member SELECT only. Anonymous users, foreign
users and inactive members cannot read it. Security-definer commands pin the
search path, allowlist tables/fields, and explicitly check current membership
through require_command_access(business_id, 'master_write') while holding the
same business row lock as financial/lifecycle commands. Archived businesses
reject writes. Privileged migration fixtures without JWT claims can still seed
original masters, matching the lifecycle harness convention.

Official references:

- https://supabase.com/docs/guides/database/postgres/row-level-security
- https://supabase.com/docs/guides/database/functions

Run `api/supabase/tests/master-parity.sql` with psql ON_ERROR_STOP after migrations.
It uses real authenticated/anon roles and JWT claims, checks values after denied
writes, rolls its fixtures back, and requires no pgTAP extension. The existing
ownership, financial, storage and security-catalog suites remain mandatory
integration checks; this document does not waive their failures.
