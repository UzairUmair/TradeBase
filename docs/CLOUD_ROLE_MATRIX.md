# Cloud command roles and lifecycle

## Phase 3C containment: restricted roles remain disabled

Migration `202612050010_restricted_roles.sql` does **not** activate manager,
salesperson, or accountant. Both the original membership CHECK and the
`set_business_member` allowlist continue to reject those assignments. No database
setting, JWT claim, client feature flag, or capability string enables them.
Activation requires a separate reviewed migration after all affected surfaces
have passed actual authenticated HTTP acceptance. Native PostgreSQL tests alone
cannot close that gate.

`app_private.is_member(uuid)` retains its original active membership meaning.
It is an identity check, not authorization for financial or master data. The new
`app_private.role_has_capability(b uuid, capability text)` authorizes only active,
signed-in owner/admin/member actors. Unknown capabilities and disabled roles
return false. This separation preserves ownership and membership invariants and
the existing fully trusted `member` role, including raw purchase/cost access.
The report API's existing narrower member report allowlist is unchanged.

| Surface after 010 | Owner/admin/member behavior | Manager/salesperson/accountant, even if inserted by a privileged writer |
| --- | --- | --- |
| Raw business and membership rows, masters, settings, catalog prices, documents/items, payments, journals, inventory, operations and audits | Original grants and policies preserved | Restrictive `restricted_role_guard` denies every existing business-scoped public table |
| Cost/profit in catalog columns, nested snapshots, operation payload/result, financial audit result | Legacy trusted access preserved | Whole row denied; column selection and unrelated permissive policies cannot bypass the guard |
| New commands and exact committed retries | Original payload collision, archival retry and result semantics preserved | Public command wrapper denies before returning any saved result; rechecks capability after the business row lock |
| Report RPCs, including customer and sales reports | Existing report allowlists preserved | Public report wrapper denies before the SECURITY DEFINER report engine |
| Reconciliation, lifecycle, master writes and attachment writes | Existing management/command rules preserved | Existing management/command gates deny; guarded attachment helper also denies source access |
| Legacy Storage object paths and metadata | Original canonical source validation and historical read behavior preserved | `can_access_attachment` denies all entity types before source lookup |
| Gateway 009 | Its service-only resolver separately enforces active owner/admin/member, session existence, attachment state and active business | Its role allowlist denies all three restricted roles |
| New sales projection | Trusted roles can call the explicit cost-free projection | Denied while activation is blocked |

The restrictive table guard is added to the business-scoped RLS tables present
at installation time. Future tables, views, RPCs and publication/sync projections
must supply equivalent authorization; the migration is not an event trigger that
automatically secures future schema additions. Private chained command/report
engines have all client EXECUTE privileges revoked. Shared `authenticated` table
grants cannot implement JWT-role-specific column security, so restricted roles
receive no raw rows and future sales access must use an explicit projection.

### Projection and attachment authorization contracts

`public.sales_document(p_business_id uuid, p_document_id uuid) returns jsonb`
provides a version-1 projection for same-business customer invoices and sales
returns. It builds an allowlist of document identity, number, date, party,
warehouse, original ID, state, sale total, and line identity, quantity, sale
price, subtotal, tax and total. Monetary and quantity integers are decimal
strings. It never includes arbitrary snapshots, catalog purchase prices, costs,
stock values, journal lines, operation payloads/results or audit JSON. Missing,
foreign and non-sales documents all fail with `42501`. This is a prepared read
boundary, not a complete salesperson workflow or a claim of role acceptance.

`public.can_download_attachment(p_business_id uuid, p_attachment_id uuid)
returns boolean` is an authenticated caller-JWT authorization probe. It returns
false for missing/foreign metadata, inactive membership, anonymous claims and
disabled roles, and validates the canonical attachment entity/path. Like the
legacy read surface it allows historical archived metadata and pending upload
reconciliation. It does not authenticate a service-supplied user ID, return an
object location, verify bytes, or certify immediate cache revocation. Gateway
009's `resolve_private_attachment_download` is the actual service resolver and
retains its stricter active-business/attachment/session contract. Do not replace
that resolver with this probe or invoke the probe using a service JWT.

### Remaining activation gate

All three restricted roles are **unassignable / not accepted**. Their eventual
positive capability matrices are not implemented by 010. A complete activation
must independently verify direct REST reads with explicit sensitive columns,
embedded relations, count/head requests, every write/RPC and saved command retry,
all report and supplier/party filters, audits, arbitrary snapshot/settings JSON,
attachment metadata, Storage signing/list/download APIs and actual gateway bytes
before and after role changes, deactivation and logout. Manager/accountant
differences, salesperson command input references and first-response/retry
cost sanitization need their own positive and negative acceptance vectors.
Service bypass credentials and arbitrary privileged database tampering are not
client entitlements. Existing issued URLs and downloaded copies are not revoked
by these SQL changes.

`api/supabase/tests/restricted-roles.sql` runs in a rollback-only native PostgreSQL
transaction. It first proves assignment/CHECK rejection, then temporarily drops
only the role CHECK to simulate privileged insertion and exercises denial for
all three roles without changing `is_member`. It tests table/column boundaries,
permissive-policy resistance, command names, committed retries, report names,
master/lifecycle/ownership RPCs, attachment metadata/object reads, gateway probe,
private engine privileges, exact trusted member results and allowlisted sales
projection fields. The fixture never persists enabled roles. Its Storage rows
are synthetic metadata; HTTP bytes, hosted JWT behavior and cache revocation
require separate service evidence.

Verification on 2026-12-05 used the private PostgreSQL 17.12 runtime at port
55432 with `psql -X -w -v ON_ERROR_STOP=1`. The original 001–008 plus 010
chain passed **378** assertion-helper checks in `restricted-roles.sql`, and all
nine original acceptance suites passed. A fresh combined 001–012 database,
`tradebase_test_roles_final_6bcc723a`, passed **406** restricted-role checks after
011 and 012 added their own restrictive guards. This includes actual execution
as native `service_role` of 009's resolver: owner succeeds and each disabled role
with a current synthetic session and verified metadata receives no row. The
combined database also passed ownership, financial, storage, security catalog,
lifecycle, financial expansion, master parity, attachment transfer, reporting,
private gateway and master parity completion suites. `npm run lint` and
`npm run typecheck` passed. Sanitized SQL logs remain in the runtime directory
under `roles-final-*.log` and `restricted-role-*.txt.final.log`. These are local
SQL/grant/RLS results; no hosted migration, deployment, HTTP role activation or
production acceptance is asserted.

Migration `202612040004_lifecycle.sql` preserves the existing public command API and the three assignable roles. The `business_members` constraint and `set_business_member` RPC continue to reject manager, salesperson, and accountant assignments. These roles are deliberately disabled until their complete command, report, document, storage, and financial read surfaces have been implemented and verified. Do not enable a salesperson by only adding a role value: document items contain cost and operation results contain cost/profit inputs.

| Capability | Owner | Admin | Member | Manager / salesperson / accountant |
| --- | --- | --- | --- | --- |
| Read business masters and history | Yes | Yes | Yes | Cannot be assigned |
| Read all financial tables, including cost | Yes | Yes | Yes (legacy trusted role) | Denied by financial RLS even if a privileged writer later enables the role constraint |
| Create/update active masters | Yes | Yes | Yes | Denied |
| Invoice, purchase, receipt, supplier payment, advance application, refund, expense, sales return, opening settlement, cash sale, attachment write | Yes | Yes | Yes | Denied |
| Setup, owner contribution/withdrawal, opening balances, close/reopen period, correction | Yes | Yes | No | Denied |
| Account create/transfer/transfer reversal; opening stock, stock adjustment/transfer/reconcile, purchase return (reserved for migration 005) | Yes | Yes | No | Denied |
| Archive/restore business or masters | Yes | Yes | No | Denied |
| Transfer primary ownership | Primary owner only | No | No | Denied |
| Assign elevated roles | Yes | No | No | Denied |
| Add/update ordinary members | Yes | Yes | No | Denied |

`member` is the existing fully trusted financial operator role; it must not be used as an alias for salesperson. Archived businesses retain member-readable history and membership administration, allowing access recovery. All new financial commands and ordinary master writes are blocked. Only active owner/admin members can restore the business.

## RPC contracts

`post_command(business_id uuid, operation_id uuid, command text, payload jsonb) returns jsonb` is unchanged. The Phase 3A implementation is moved with `ALTER FUNCTION ... SET SCHEMA` and renamed to `app_private.post_command_v1`; direct API execution is revoked. The public wrapper checks active membership, locks the business row, rechecks membership, then delegates committed retries to v1 before checking lifecycle or current command permissions. V1 checks command and payload collisions and returns its saved result even after archival. A revoked/inactive member cannot retry.

The financial migration may rename the Phase 3B public wrapper to `app_private.post_command_lifecycle`, revoke all API execution on it, and install the next public wrapper. Its new-command path must acquire the same business row lock, handle committed retries with collision validation, then call `app_private.require_command_access(b uuid, cmd text) returns void`. This helper checks active membership, locks/rechecks the business, rejects archival, and enforces the matrix. New commands must also validate every referenced master; `app_private.require_active_command_masters(b uuid, cmd text, p jsonb)` covers Phase 3A commands only. Both helpers are private and executable only by their owner.

The exact reserved command names are `account_create`, `account_transfer`, `account_transfer_reversal`, `cash_sale`, `opening_stock`, `stock_adjustment`, `stock_transfer`, `stock_reconcile`, and `purchase_return`. Migration 006 uses `master_write`; migration 007 uses `attachment_write`. These names authorize entry to future implementations; migration 004 alone still rejects them as unsupported in the underlying Phase 3A command implementation.

`set_business_archived(p_business_id uuid, p_archived boolean, p_expected_version bigint, p_reason text) returns bigint` changes lifecycle state using an expected current version and a nonempty reason (maximum 1000 characters). `set_master_archived(p_business_id uuid, p_entity_type text, p_entity_id uuid, p_archived boolean, p_expected_version bigint, p_reason text) returns bigint` supports `customers`, `suppliers`, `warehouses`, and `catalog_items`. Both return the resulting version, reject stale versions with SQLSTATE `40001`, and treat a repeated desired state at the current version as a no-op. Each actual transition writes an immutable `lifecycle_audit` record with actor, reason, time, action, and resulting version. Audit writes roll back with the transition.

## Master and history guarantees

Ordinary master inserts/updates serialize on the business row and reject archived businesses. Master versions start at 1 and increment on every update. Archival state changes require a private transaction permit issued by the lifecycle RPC; request settings cannot forge it. Archived masters cannot be edited until restored. Catalog kind becomes immutable after any document item or stock movement references it. Snapshot columns remain the responsibility of migration 005.

Products and warehouses require zero stock quantity and inventory value before archival. Customers and suppliers require zero posted journal balance in every party account separately, preventing debt and advances from masking one another. Settle balances before archival, or restore before a new payment. Existing invoice/purchase/opening/payment commands reject missing, foreign-business, or archived parties, items, and warehouses. Historical sales returns and corrections remain possible with archived masters; they remain blocked when the entire business is archived. Returns may recreate stock for an archived product, preserving historical accuracy; restore the master before ordinary stock activity.

Migration 006 can attach `app_private.master_lifecycle_guard()` to additional master tables that provide `business_id`, `id`, `archived_at`, and `version`. It must extend the archive RPC allowlist or provide equivalent controlled RPCs for those tables. Migration 007 must separately deny new storage bytes for archived businesses; existing historical reads remain governed by storage policies.

## Verification

Run the native PostgreSQL harness, apply migrations in order, then run `api/supabase/tests/lifecycle.sql`, the existing financial/ownership suites, and `api/supabase/tests/security-catalog.sql` with `psql -X -v ON_ERROR_STOP=1`. Lifecycle fixtures execute API requests as `authenticated` using JWT subject settings, assert exact rejection SQLSTATEs, and roll back. No local SQLite behavior changes.

References: [Supabase database function security](https://supabase.com/docs/guides/database/functions#secure-a-database-function), [PostgreSQL 17 explicit row locks](https://www.postgresql.org/docs/17/explicit-locking.html).
