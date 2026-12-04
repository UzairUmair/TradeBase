# Cloud command roles and lifecycle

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

Run the native PostgreSQL harness, apply migrations in order, then run `supabase/tests/lifecycle.sql`, the existing financial/ownership suites, and `supabase/tests/security-catalog.sql` with `psql -X -v ON_ERROR_STOP=1`. Lifecycle fixtures execute API requests as `authenticated` using JWT subject settings, assert exact rejection SQLSTATEs, and roll back. No local SQLite behavior changes.

References: [Supabase database function security](https://supabase.com/docs/guides/database/functions#secure-a-database-function), [PostgreSQL 17 explicit row locks](https://www.postgresql.org/docs/17/explicit-locking.html).
