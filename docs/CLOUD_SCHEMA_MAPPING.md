# Local schema v6 to cloud mapping contract

The table observations below record the Phase 3A baseline. Phase 3B's field-level master contract is maintained in [CLOUD_MASTER_COMPATIBILITY.md](CLOUD_MASTER_COMPATIBILITY.md); expanded financial behavior is in [CLOUD_COMMAND_COVERAGE.md](CLOUD_COMMAND_COVERAGE.md). Neither document authorizes import or establishes a tested migration from all 43 local tables. SQLite remains authoritative for the local application.

## Scope and evidence

Phase 3A starts on `feature/cloud-infrastructure` from accepted local commit `6320bf3`. The local acceptance work remains independently reviewable in draft PR #1. This document describes the local v6 persistence contract and compares it with the **provisional** cloud SQL under `api/supabase/migrations/20261204000{1,2,3}_*.sql`. Those files are being developed in parallel; table presence below is an observation, not complete column, workflow or authorization parity.

Local sources are `src/database/migrations.ts`, `attachmentMigration.ts`, `catalogVariantsSchema.ts`, the repositories, and financial services. SQLite remains the application business engine. This document adds no importer, export format implementation, synchronization, migration SQL, or data transfer. No real workspace may be imported as part of this foundation. PostgreSQL migration dry runs are restricted to fresh disposable development databases with synthetic records.

“Observed subset” means a related draft cloud structure exists but requires field-by-field and behavior tests. “Provisional” identifies a target that needs a reviewed mapping decision. “Unsupported” means no corresponding representation was observed; silently dropping those rows is not a successful migration.

## Identity, types and business boundaries

| Local contract | Expected cloud contract / unresolved difference |
|---|---|
| Business/entity IDs are TEXT, normally offline UUIDv4 from `newUuid()`; they are not names or document numbers. | Preserve source IDs where a reviewed import path permits UUID insertion. Draft cloud IDs are PostgreSQL `uuid`; ordinary creation commands generate server IDs and do not constitute an ID-preserving importer. Otherwise require an explicit, durable source-to-target map for every FK and polymorphic reference. Never infer identity from equal names/SKUs. |
| Most financial references are composite `(business_id, id)`; entity ID columns often also have a global primary key. | Retain business scope in every reference and verify membership server-side. Cloud `business_members`/Auth users are new authorization data, not local party/profile records. Local business ownership cannot be inferred from a local PIN or supplied period authority name. |
| Local `operations.id` is globally unique TEXT; lookups use business and operation ID. Most production callers use UUIDs, but v3 migration reviews use `schema3-opening-review:<business-id>`. | Draft cloud operation keys are `(business_id, id uuid)`. Non-UUID local IDs cannot be cast. A future import must retain provenance and a deterministic mapping or an approved legacy namespace; regenerating and replaying them as financial commands can duplicate effects. |
| Money: integer `*_minor`; quantity: integer `*_milli`; rate: integer basis points `*_bps`. `100` minor units = one currency unit; `1000` milli-units = one base unit; `1500` bps = 15%. | Use exact integer types, currently `bigint` for draft money/quantity. Preserve integers, signs and stored rounded results. Reject fractional values and unsafe JavaScript numeric decoding. A transport must specify decimal integer strings or range-checked numeric JSON; do not introduce floating currency conversion. |
| JavaScript service inputs/intermediate totals must be safe integers. Pure money code uses integer ratios; inventory uses moving-average values. | PostgreSQL's wider integer range is not permission to send values the local client cannot represent. Compare line/document/tax/cost rounding and overflow behavior using identical synthetic cases. Do not recalculate historical snapshots from current prices. |
| Journal debit/credit are separate non-negative amounts; stock quantity/value deltas are signed. Negative customer/supplier opening amounts mean advances. | Preserve these meanings. Do not convert advances to negative AR/AP, use absolute values for movements, or infer debit/credit from document total alone. |
| Business currency is a three-letter code; financial account currency is linked to business currency. No FX conversion engine. | Carry the code and validate account/business agreement. The draft financial-account shape lacks the full local currency/type metadata; this is a gap, not implicit multi-currency support. |
| `transaction_date`, due dates and period boundaries are business calendar `YYYY-MM-DD` dates. Created/updated/posted times are UTC ISO timestamps. Business timezone is separate. | Map dates to PostgreSQL `date` and instants to `timestamptz`. Do not turn a calendar date into a UTC midnight and shift it by timezone. Preserve business timezone, due-date and period metadata before claiming parity. |
| Flags often use constrained SQLite integers `0/1`; some settings contain serialized JSON. | Convert flags explicitly to booleans only where the target specifies them. Parse known settings by key/type. Preserve null versus empty string distinctions; local non-inventory opening warehouse uses `''`, not a UUID. |
| Archive timestamps, version counters and historical references remain stored. | Preserve archives and stable IDs; active-only export loses history. Local optimistic `version` is not a cloud conflict-resolution protocol. No merge or PowerSync contract is implemented here. |

### Document numbers and operations

Local `document_sequences` is keyed by business/document type with `prefix`, `next_number` and `width`. `nextDocumentNumber` advances inside the financial transaction; rollback restores the counter. Invoice, purchase, quotation, payment, expense, journal, sales-return and purchase-return numbers remain historical strings. Prefix changes do not renumber prior documents or reset counters. A number is not an ID, and parsing the largest visible suffix cannot reconstruct a counter after prefixes changed or records were archived.

No draft cloud sequence table or complete historical-number representation was observed. A future history importer must preserve both numbers and counter state with a reviewed uniqueness policy; calling live posting commands to regenerate numbers is not an acceptable substitute.

Local operation history contains action/state/result JSON, entity references and timestamps. The local helper rejects another action on the same ID, but does not generally store/compare the full original payload. Draft cloud `post_command` stores command/payload/actor/result and rejects payload collisions; business creation has a separate user-scoped operation table. These are different contracts. Preserve completed local effects without rerunning them; reject unresolved/in-progress history pending explicit reconciliation. Imported actors must not be fabricated as the original authenticated authors.

## Local-table mapping inventory

Cloud names refer to the current draft, not an approved import API. Each row lists the whole local table even when only a few target fields exist.

| Local table | Expected cloud target / current observation | Status and parity requirements |
|---|---|---|
| `schema_migrations` | Export provenance manifest; cloud has its own migration system. | Local-only provenance. Never insert SQLite version rows into cloud migration history. |
| `local_profiles` | No business-data counterpart. | Local-only active-business selection; not `auth.users`. |
| `devices` | No device registration contract yet. | Local-only; do not infer a trusted cloud device. |
| `app_settings` | No general target. | Local-only by default: display/security/read-state/backup keys require explicit allowlisting before sharing. |
| `businesses` | `public.businesses` with cloud owner/membership. | Observed subset: name/currency/created time. Contact/address/tax/prefix/timezone/terms/logo/archive/version fields are not fully represented. Cloud owner is newly authorized. |
| `business_settings` | Future allowlisted business preferences. | Provisional; default warehouse/account/tax/payment method and negative-stock policy are not interchangeable with device settings. No blanket JSON upload. |
| `document_sequences` | Future server sequence/legacy-number contract. | Unsupported in observed draft; retain prefixes, next values and width in rehearsal evidence. |
| `operations` | `public.operations`; business creation uses `app_private.business_creation_operations`. | Observed subset; UUID/action/payload/state/result/actor differences above prevent direct copying. |
| `customers` | `public.customers`. | Observed subset: identity/name/archive. Codes, contacts, category, credit limit/days, notes and versions need mapping. |
| `suppliers` | `public.suppliers`. | Observed subset: identity/name/archive. Codes, contacts, category, terms, notes and versions need mapping. |
| `categories` | No target observed. | Unsupported; all five kinds (`product`, `service`, `expense`, `customer`, `supplier`) and archived references matter. |
| `units` | No target observed. | Unsupported; unit identity/abbreviation defines the meaning of milli quantities. |
| `catalog_items` | `public.catalog_items`, local `item_type` versus draft `kind`. | Observed subset: identity/name/SKU/type/archive. Barcode, unit/category, price tiers, tax, tracking, thresholds, description/image/version are incomplete. Local non-stock products cannot be assumed to follow draft stock-product commands. |
| `catalog_variant_links` | No target observed. | Unsupported; children are separate catalog items, permanent parent links, no nested variants or shared stock. Preserve links plus child rows. |
| `warehouses` | `public.warehouses`. | Observed subset; address/city/default selection and archive workflow require parity. |
| `chart_of_accounts` | `public.ledger_accounts`, keyed by business/account key. | Provisional structural transform; local account UUID/code/type/normal side/parent/archive cannot be reduced silently to the draft's smaller key set. See account-key matrix. |
| `financial_accounts` | `public.financial_accounts`. | Observed subset: draft allows a single `cash` ledger key per business; local cash/bank/wallet/other accounts, currency/default/archive/ledger FK need explicit support. |
| `invoices` | `public.financial_documents`, `kind='invoice'`. | Observed subset; number, due date, detailed totals/discounts/charges/notes/terms/state and walk-in atomic cash-sale semantics are not complete. |
| `invoice_items` | `public.financial_document_items`. | Provisional transform; preserve item type, description/SKU snapshots, all discount/taxable/tax-inclusive/tax-rate/cost fields and original IDs. Shared cloud line columns are not complete parity. |
| `quotations` | No target observed. | Unsupported; statuses, validity, conversion links and historical numbers remain local. |
| `quotation_items` | No target observed. | Unsupported; retain snapshots and parent linkage. |
| `purchases` | `public.financial_documents`, `kind='purchase'`. | Observed subset; supplier bill reference, number/due date, totals, notes and lifecycle need mapping. Local purchase tax is capitalized into inventory. |
| `purchase_items` | `public.financial_document_items`. | Provisional unit-cost/price transform; retain quantity, discount, tax and original-line identity. |
| `payments` | `public.payments`. | Observed subset: local direction/state/method/reference/number differs from cloud `kind`. Refunds/opening settlements/noncash applications require journal/source-aware mapping. Do not classify by direction alone. |
| `payment_allocations` | `public.payment_allocations`, unified `document_id`. | Provisional: local nullable invoice/purchase FKs must become the correct typed document reference; preserve reversed-payment history and allocation IDs. |
| `stock_balances` | `public.stock_balances`. | Observed comparable integer projection; compare per business/item/warehouse against movement sums. Never import it as extra stock on top of imported movements. |
| `stock_movements` | `public.stock_movements`. | Observed subset; local movement type, source type/ID, unit-cost snapshot, reason and timestamps are incomplete. SQLite `rowid` ordering used by correction guards has no portable cloud equivalent yet. |
| `expenses` | `public.financial_documents`, `kind='expense'`. | Observed subset; expense account/category/payee/title/description/number/reversal metadata require mapping. |
| `journal_entries` | `public.journal_entries`. | Observed subset; preserve source identity, number, dates, reversal links, description and posted history. Draft actor metadata is new; source IDs/numbering are not complete. |
| `journal_lines` | `public.journal_lines`, account ID resolved to key. | Provisional account-key transform; preserve side, amount, party scope and memo. Unsupported account keys prevent balanced historical import. |
| `sales_returns` | `public.financial_documents`, `kind='sales_return'`. | Observed subset; original invoice, number, credit/refund totals and reason need mapping. |
| `sales_return_items` | `public.financial_document_items` with original-line reference. | Provisional; quantity limits, original tax/discount allocation, restock and cost snapshots need parity. |
| `purchase_returns` | No `purchase_return` document kind observed. | Unsupported; original purchase linkage and cost-difference postings must not be dropped. |
| `purchase_return_items` | No target observed. | Unsupported; preserve original lines, quantities and snapshots. |
| `account_transfers` | No transfer table/command observed. | Unsupported; source/destination accounts and linked journal remain required. Warehouse stock transfers are a separate movement workflow. |
| `opening_balances` | `public.financial_documents`, `kind='opening'`. | Observed subset; local once-per-entity/warehouse identity, signed party advances, reason and optional journal (zero value) need explicit mapping. |
| `opening_migration_reviews` | Future import provenance/review record. | Unsupported as a direct row; v3 reviews state that existing v1/v2 balances were preserved and no synthetic openings were created. |
| `transaction_corrections` | Draft `correct` command and document state/reversal links. | Provisional, no equivalent history table observed. Preserve correction IDs/reasons, original type/ID and all contra journals, including retained-advance receipt replacement. |
| `accounting_periods` | `public.accounting_periods`. | Observed subset: dates/status/reason; local authority and close/reopen timestamps differ from cloud authenticated actor. Preserve history; import cannot bypass locks by pretending to be live posting. |
| `audit_logs` | Future explicit legacy audit provenance. | Unsupported direct mapping; cloud operation actor/payload is not equivalent to historical local audit records. |
| `activity_events` | Future activity projection/provenance. | Unsupported; must not become duplicated financial events. |
| `backup_history` | Local backup provenance, if used. | Local-only by default; current backup UI history also uses an `app_settings` key. No cloud backup-success inference. |
| `attachments` | Private `tradebase-attachments` Storage objects; no equivalent local metadata table observed. | Provisional and incomplete. Local hash-keyed bytes/name/MIME/size/entity/archive metadata needs an explicit manifest and metadata contract. See below. |

### Account system keys

Local `journal_lines.account_id` references a business-specific `chart_of_accounts` UUID. Resolve it through the source chart; account names and display codes are not semantic keys. Keep the original chart record and mapping in rehearsal evidence.

| Local system keys | Observed draft cloud treatment |
|---|---|
| `cash`, `inventory`, `accounts_receivable`, `accounts_payable`, `customer_advances`, `supplier_advances`, `sales_revenue`, `service_revenue`, `sales_returns`, `sales_tax_payable`, `cost_of_goods_sold` | Matching key spellings exist. This establishes key vocabulary only, not identical postings or full account metadata. |
| `owner_capital`, `owner_drawings`, `opening_balance_equity`, `retained_earnings` | No exact keys observed; draft has `owner_equity`. Consolidation would lose distinctions and is not an approved migration mapping. |
| `rent`, `utilities`, `salaries`, `transportation`, `marketing`, `maintenance`, `inventory_losses`, `other_expense` | No exact keys observed; draft has `expense`. Do not silently aggregate expense categories/accounts. |
| `bank`, `wallet`, `other_liabilities`, `other_income` | No exact keys observed. Financial accounts, purchase-return differences and other local history can therefore be unrepresentable. |

## Attachment and local-only boundaries

Local attachment bytes are immutable and addressed by lowercase SHA-256, with metadata in SQLite. PNG/JPEG/WebP/PDF signatures, matching extension, 1-byte–10-MiB file size, 1,000 metadata records and 64 MiB unique bytes per workspace are checked by services. Archived metadata and its bytes are included in inclusive workspace archives. A shared byte hash can have several metadata references; counts and unique byte totals must be compared separately.

The draft private Storage policy accepts paths `businessUUID/entityType/entityUUID/fileUUID`, where entity type is currently `customers`, `suppliers`, `warehouses` or `catalog_items`. Local entity types are singular `business`, `invoice`, `purchase`, `expense`, `payment`, `catalog_item`, `customer`, `supplier`; local attachments do not support warehouse targets. Only customer/supplier/catalog-item targets have an apparent overlap, and even those require explicit ID/path and metadata mappings. A hash is not the final UUID path component. Business/document/payment/expense attachment coverage, original filename/MIME/hash/archive preservation and immutable-content policy remain unresolved. SQL Storage policy tests do not upload or verify object bytes.

Local PIN salt/digest, failure counters, lockout timestamps, biometric configuration and device-only SecureStore material must stay local. Biometric enrollment is OS-owned. Backup encryption passwords/keys, recovery locations and cloud session tokens must not enter a business export. A local unlock does not authenticate a cloud user or grant business membership.

Keep active-business selection, display language/date/decimal formatting, hide-amounts state, date-range filters, notification read markers, simulated sync state and device backup history local unless a later per-user preference contract explicitly allowlists them. Some are persisted through settings and some are runtime store state; their presence must not be assumed from a Zustand interface. Business invoice notes/terms/tax/prefixes/default account/warehouse/payment method are business configuration, but their future cloud representation still needs review. Local image/logo URIs are device references, not publicly accessible cloud assets.

## Synthetic migration rehearsal specification (not implemented)

The following is the acceptance specification for a future export adapter and importer. No such importer is established by this document, and the existing cloud command endpoint is not a history import API. The current `api/scripts/check-cloud.ps1` creates fresh loopback PostgreSQL databases, applies SQL/harness files and runs SQL acceptance. It does not read SQLite, consume a workspace archive, import history, test an existing-database upgrade, or exercise real Auth/Storage HTTP services.

### Fixture and manifest

1. Create a disposable schema-v6 SQLite workspace using production local services and synthetic names/data only. Use two businesses and separate synthetic cloud users/memberships. Include overlapping display names/SKUs across businesses to expose scope errors.
2. Include products, a non-stock product, a service, category kinds, units, independent variant stock, two warehouses, active/archived masters and a changed document prefix. Generate purchases, credit invoices, a cash sale, partial allocations, advances/refunds, expenses, returns, transfers, supported corrections and closed/reopened periods. Create debt/advance openings on separate parties before those parties gain journal history. Include opening-advance application and direct opening-debt settlement. Keep a separate full-feature fixture if these exceed cloud support.
3. Capture a consistent queued source snapshot using existing local backup behavior. An inclusive workspace archive is the existing source container for SQLite plus referenced attachment bytes, not an implemented cloud export format. A future adapter must record source schema/migration history, fixture version, deterministic row identities, per-business/per-table active/archived/state counts, reference graph, sequence state and hashes. Avoid secrets and device preferences.
4. Include synthetic valid files, an archived attachment, and two metadata records sharing identical bytes. Manifest each metadata ID, business/entity tuple, original name, MIME, size/hash/archive state and proposed target path. Record total metadata count, unique hash count and unique byte total; verify every referenced file before any target writes.
5. Record exact baseline balances: debit/credit per journal; totals per business/account system key; separate AR/AP/customer advances/supplier advances by party; cash per financial account; stock quantity/value per item/warehouse; outstanding document balances after allocations/returns; correction/reversal links; opening remaining debt/advance; stored numbers and sequence next values. Include original and contra posted journals. Keep noncash opening applications out of cash totals.

### Validation and proposed staging order

A future preflight must pin the cloud SQL revision and a supported-subset manifest, validate the complete source reference graph and integer/date/UUID contracts, and produce a complete unsupported-field/table report before writing anything. It must not mark a business migrated when it skipped unsupported history. Preserve the full local backup independently.

Proposed staging order, subject to a reviewed import design: authorized business/membership and ID map; chart/settings/master dependencies; operations and historical documents/lines; original/contra journals and allocations; movements and reconciled stock projection; opening/correction/period provenance; verified attachment metadata/bytes; final invariant report. Cycles and posted-history immutability require an explicit server-side import transaction/staging contract. Live commands may reject original closed dates or generate new IDs/effects; do not disable guards or replay history as new sales to work around this.

### Required assertions and failure cases

| Case | Expected acceptance result |
|---|---|
| Supported-subset fixture | Every mapped source ID/reference and stored snapshot accounted for. Exact per-table counts where mapping is one-to-one; discriminated source-to-target counts where tables combine. Reconcile all baseline integer balances. No generic equality of total source/target row counts. |
| Full local-feature fixture exceeds cloud support | Preflight reports the exact unsupported tables/fields/workflows and refuses whole-workspace completion before target financial writes. Preserve all local records. A subset pass must be labeled subset-only. |
| Foreign-business party/item/account/entity reference; anonymous/removed user | Reject, with no target data leakage or partial financial writes. Exercise actual services separately from SQL role/harness tests. |
| Invalid UUID, non-UUID migration-review operation, invalid date, fractional/overflow money, altered snapshot or duplicate historical number | Explicit mapping/validation error. No lossy cast, rounding, ID regeneration or renumbering fallback. |
| Retry same export/import identity versus changed content | Future importer must specify deterministic retry behavior: return the original completed outcome for identical content; reject hash/payload collision. Prove zero extra journals, movements, allocations, objects or counter increments. Current command idempotency alone does not prove this. |
| Closed period or corrected document history | Preserve original and contra chronology/status/links without reposting. If the target cannot represent it, reject preflight rather than reopening periods or silently omitting history. |
| Missing/corrupt/wrong-type file, duplicate path with different bytes, missing archived bytes | Fail hash/metadata validation before completion. Do not claim attachment parity from metadata counts alone. Verify downloaded target bytes and privacy after a real Storage transfer implementation exists. |
| Injected error after staging documents, journals, stock, or attachment upload | Future importer must prove database rollback leaves no partial business financial state and local source hashes/rows unchanged. External object uploads cannot share a PostgreSQL transaction: isolate staging, publish only after verification, and specify cleanup/retry for orphaned objects without deleting pre-existing objects. |
| Successful rehearsal | Record source/target schema revisions, manifest hashes, counts, balance differences (all zero), byte checks, explicit unsupported exclusions and test logs. Never label this production migration approval or full-feature parity. |

## Separate completion gates

The current foundation may claim only the cloud commands and policies that their own tests actually exercise. Draft command names include setup, contributions/drawings, purchase/invoice, receipt/supplier payment, advance application/refund, expense/sales return, opening/settlement, periods and corrections; a matching name does not establish local workflow parity. Quotations, purchase returns, account/warehouse transfers, non-stock products, full discounts/charges/tax snapshots, sequence history, account distinctions, variants and all local attachment targets need explicit coverage or an unsupported decision.

Keep three independent results: (1) fresh-PostgreSQL migration/SQL acceptance, (2) Auth/PostgREST/private-Storage service acceptance and supported-command behavioral comparison, and (3) a future synthetic history migration rehearsal with reconciliation and rollback. Full local-feature parity requires its own complete table/field/workflow matrix and tests. None is implied by the accepted local gate, a passing cloud subset, or this mapping document. Production provisioning, real-data import, PowerSync activation and cutover remain outside this work.
