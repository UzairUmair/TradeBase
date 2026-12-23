# Phase 4B independent financial review

**Scope:** read-only review of the production adapter, posting evidence and identity persistence, migration `202612080015`, native SQL checks, and the loopback production integration harness. No hosted database, credentials, or production actions were used. This review owns no application or migration edits.

## Assessment

The design has a meaningful financial reconciliation boundary: the adapter derives expected effects from frozen local posting evidence; the server receipt is durable and idempotent by business and operation; the adapter compares the normalized receipt effects against those expected effects before confirmation. On a lost post response, the adapter reads the receipt before retrying, and the harness explicitly drops one response after the SQL transaction commits. These are good controls for duplicate posting and silent financial drift.

At review time, the checked-in artifacts did not establish that the production-adapter golden fixture passed. A later primary-session isolated harness run did pass through production SQLite, worker, adapter and PostgreSQL. It exercised 13 confirmed operations, cash-sale descendants, a restocked return, lost-response recovery, a retained tampered-effect discrepancy and exact local/server financial report totals. This run was not performed by the independent reviewer.

## Findings

### Medium — duplicate product lines fail closed in adapter reconciliation

`ProductionAdapter` uses `ordered()` for both expected effects and identity bindings, and `ordered()` rejects any repeated role (`src/sync/productionAdapter.ts:53-56, 257-265, 370`). A normal invoice or purchase containing the same catalog item on two separate lines emits the same `item:<cloud catalog id>` role twice. The server likewise emits the same role for each item (`api/supabase/migrations/202612080015_sync_command_receipts.sql:79-83`), and its binding check rejects duplicate roles (`:199-205`). Therefore this case cannot be delivered/confirmed through the current slice, even though the underlying posting engine permits separate lines. The executed golden invoice uses two different products and still misses this.

This is fail-closed rather than a wrong total or duplicate cloud posting, but it blocks an ordinary financial document shape. Roles need a stable per-line disambiguator, or the contract must explicitly aggregate identical lines while preserving one-to-one local item mappings.

### Medium — receipt mappings are role-matched, but not proven to be a complete bijection

The SQL procedure checks that every supplied binding has a matching authoritative `(role, entityType)` identity, but it does not require every authoritative identity to have a binding, nor does it compare the binding's `localId` with a server-known local identity (`api/supabase/migrations/202612080015_sync_command_receipts.sql:199-205`). On the client, reconciliation maps each prepared binding to the first receipt identity with a matching role and entity type, without checking that every receipt identity is consumed exactly once (`src/sync/productionAdapter.ts:132-140`).

Current `ordered()` duplicate-role checks reduce ambiguity in normal adapter output, and only prepared bindings are persisted as mappings. However, completeness and one-to-one coverage are not invariants of the receipt protocol itself. A malformed/changed server collector or altered prepared request could yield a receipt with missing or extra identities while still passing the effect comparison. Enforce equal cardinality and unique exact role/type pairing between bindings and identities before persisting mappings; reject extra identities and duplicate identity pairs.

### Medium — the harness golden assertion checks summary totals, not full independent ledger/stock parity

The integration harness verifies local queue status and mapping count, then queries server receipt/document/item/payment/journal/stock counts, document totals, payment total, stock quantity, and stock value (`scripts/sync-production.jest.cjs:155-162`). It does not independently read and compare the complete local and cloud journal lines, each stock movement, per-item quantity/value, allocations, or all document/item fields. Adapter receipt comparison does compare effects against local evidence (`src/sync/productionAdapter.ts:127-131`), which is useful, but the test's own final assertions are aggregate checks and could miss compensating differences in rows or line-level allocation. The described `real receipt validation/effect comparison` is exercised by the adapter, while the final test assertions do not independently prove complete row parity.

Extend the fixture's evidence output/assertions to compare normalized local posting evidence to authoritative cloud rows, including debits and credits per account/party, each stock movement and balance, line quantities and costs, payment allocation, and item/document totals. Include integer-range and rounding-boundary cases.

### Low — financial master edits are outside this slice and can leave cloud references stale

The adapter supports master `*.create` operations, but no master update/archive command; later current values are intentionally not substituted for a frozen posting snapshot (`src/sync/productionAdapter.ts:174-184`, `src/sync/identity.ts:32-39`). Master-data services expose update and archive paths (`src/services/masterDataService.ts:22-65`), while capture is only attached to command inputs in service operations. As a result, edits after initial synchronization do not update cloud master values. Financial postings continue to use mapped IDs, while cloud records may show outdated names, codes, prices, or archive state. This appears to be an explicit slice limit rather than a silent posting-value mismatch, but it should be stated in supported behavior and covered before claiming master parity.

### Low — returns and compound cash sale are absent from the adapter integration golden fixture

The direct SQL suite covers a restocked sales return and a walk-in cash sale (`api/supabase/tests/sync-command-receipts.sql:97-104`), but the loopback adapter fixture explicitly omits both (`scripts/sync-production.jest.cjs:163-166`). Therefore current evidence does not demonstrate local evidence capture, child operation coverage, original invoice/item cloud mapping, payment mapping, and local confirmation for either compound case. It also does not exercise non-restocked returns, refunds (which the adapter rejects when `refund_minor != 0`), or a cash sale to a named customer. Treat these as unverified adapter paths.

## Specific questions

- **Mappings / child bijection:** covered child operation IDs are compared exactly against local outbox descendants before confirmation (`src/sync/store.ts:45-58`). Entity mapping identity coverage is weaker as described above: SQL validates submitted bindings individually but does not establish a full bijection with emitted identities.
- **Permitted bindings:** local persistence restricts each mapping's operation ID to the root or one of its descendants and checks origin account/project/business (`src/sync/store.ts:47-53`; `src/sync/identity.ts:7-20`). SQL restricts binding roles to roles found in collected authoritative identities (`api/supabase/migrations/202612080015_sync_command_receipts.sql:199-205`).
- **Retry / lost response:** SQL receipt uniqueness and payload/envelope collision checks protect a committed operation (`api/supabase/migrations/202612080015_sync_command_receipts.sql:5-10, 152-156`). Adapter reads the receipt before posting, then reads again after posting (`src/sync/productionAdapter.ts:94-113`). The harness destroys the HTTP socket after a successful SQL call and retries using the same outbox operation ID (`scripts/sync-production.jest.cjs:101-102, 132-142`).
- **Integer stock and journal parity:** expected journal debit/credit values are required to be nonnegative safe integers and normalized by account/party/account identity; movement deltas are compared as part of effect objects (`src/sync/productionAdapter.ts:335-365`, with integer validation at `:49`). That provides strict equality when the local values are representable. The checked-in golden fixture only checks aggregate ending stock quantity/value and journal count, and does not exercise negative stock, fractional milli quantities, overflow boundaries, or return movement parity.
- **Master edits / new cash sale / returns:** master edits are not synchronized by this adapter; cash sale and return support exists in code and direct SQL checks but is not exercised end-to-end through the adapter fixture. Refund-bearing returns are explicitly rejected (`src/sync/productionAdapter.ts:274-292`).

## Evidence reviewed

- `src/sync/productionAdapter.ts`
- `src/sync/evidence.ts`
- `src/sync/identity.ts`
- `src/sync/store.ts`
- `api/supabase/migrations/202612080015_sync_command_receipts.sql`
- `api/supabase/tests/sync-command-receipts.sql`
- `api/scripts/check-sync-production.ps1`
- `scripts/sync-production.jest.cjs`
- `scripts/sync-production.measure.js`

No tests or harnesses were run as part of this independent review. No Phase4B run result was present to independently verify the first golden slice.
