# Hosted HTTP acceptance

`api/scripts/check-cloud-http.mjs` uses Node's native `fetch` against a disposable hosted Supabase project. It uses only the public publishable key and ordinary user passwords, without SDK mocks, admin endpoints, service-role keys, direct SQL identity substitution, or confirmation bypasses. It prints allowlisted check names, results, HTTP statuses and error codes only. It never prints response bodies, emails, passwords, tokens, OTPs or request URLs.

Set these environment variables in a private local shell; do not commit actual values:

```powershell
$env:CLOUD_HTTP_URL = 'https://YOUR_DISPOSABLE_PROJECT.supabase.co'
$env:CLOUD_HTTP_KEY = 'YOUR_PUBLIC_PUBLISHABLE_KEY'
$env:CLOUD_HTTP_PRIVATE_STATE = 'C:\path\outside\repository\phase3b-http-private.json'
node api/scripts/check-cloud-http.mjs status
$env:CLOUD_HTTP_EMAIL = 'YOUR_EXPLICITLY_AUTHORIZED_TEST_EMAIL'
$env:CLOUD_HTTP_ACCOUNT = 'a'
node api/scripts/check-cloud-http.mjs signup
```

The state file contains generated passwords and ordinary user sessions. Keep it outside the repository in a private user directory. Creation requests mode `0600`; Windows access protection follows the parent directory's ACLs. The script saves each mail attempt before sending and refuses automatic resends, including after uncertain network outcomes. A rejected first signup blocks second-account signup. Read the sanitized provider error code and resolve delivery with the project owner; do not repeatedly send email or disable confirmation.

If signup returns `CONFIRMATION_REQUIRED`, a human must confirm the real email in their inbox. This is a blocker, not a passing login. After the first signup is accepted, set account `b` and its separately authorized email and invoke `signup` once. Preserve email confirmation throughout. Never create or confirm users through a privileged endpoint.

`auth` runs real password login, confirmed server-user verification, wrong-password rejection, refresh rotation, logout and revoked-refresh rejection for both accounts. It uses only Auth endpoints and can run before migrations 004–008 are deployed:

```powershell
node api/scripts/check-cloud-http.mjs auth
```

The Auth-only and full acceptance commands share the same helpers. Confirmation is proven by successful login plus server `/user` verification with `email_confirmed_at` present. A user's report of clicking a link alone is not evidence of confirmation. `resend-signup` is available only with `CLOUD_HTTP_CONFIRM_RESEND=yes`, a previously accepted unconfirmed account, and no previous resend attempt; invoke it only after explicit lead authorization. It refuses to resend for an account whose confirmation was already verified. No resend was needed for the current accounts.

Until the lead verifies all required migrations are deployed, use `status`, `auth`, or `run` without `CLOUD_HTTP_STAGE`. The ungated `run` executes only unauthenticated table/RPC denial probes. After deployment and human confirmation of both accounts:

```powershell
$env:CLOUD_HTTP_STAGE = 'ready'
node api/scripts/check-cloud-http.mjs run
```

The ready stage checks Auth, anonymous access denial, synthetic business creation/retry, owner visibility, tenant isolation, legacy Storage controls, the original financial golden fixture, financial expansion, and API contention. It requires only the lead-verified deployed migrations 001–008. It creates synthetic businesses, masters, attachment metadata/bytes, financial operations and lifecycle audit history. Every financial operation UUID and immutable payload is saved before HTTP and reused after restart; successful retries must return the original result. Private state updates use a sibling pending file and rename to preserve the last saved JSON if a process stops while writing. Attachment reservations and uploaded bytes are reconciled against the server after uncertain responses. The customer fixture uses a stable saved UUID and a lookup before insertion; attachments use the `customers` entity path supported by migrations 003 and 007. Migration 007 also permits `businesses`, but migration 003's original allowlist does not. Fixtures remain in the disposable project because business history and attachment objects are intentionally immutable. Attachment finalization records a client assertion; the downloaded byte comparison demonstrates the HTTP round trip's digest.

The full command continues the independent financial suites after an assertion failure in the Storage suite, then exits nonzero if any suite failed. It does not reinterpret failures as passes. To diagnose financial checks independently, run `financial` with the same `CLOUD_HTTP_STAGE=ready` gate. This runs the original golden, expansion and contention suites with ordinary Auth. Completed archive/restore, close/reopen and expansion stages report `PREVIOUSLY_PASSED` on later invocations; golden commands/reports and expansion final invariants/constants are verified again without duplicating committed operations. A final allowlisted summary reports pass/fail/blocked/pending/prior-pass/limitation counts. A passing `financial` command cannot clear a failed full `run` or the legacy Storage assertion. Cleanup attempts logout and refresh-revocation checks for both saved ordinary sessions even when one login verification or another cleanup fails.

`storage-diagnostics`, also gated by `CLOUD_HTTP_STAGE=ready`, uses the existing saved attachment only. It activates the second account's membership, reads the object in five finite transport modes, deactivates membership and repeats with the same JWT. It prints only check/result, HTTP status and four allowlisted response headers: `cache-control`, `age`, `cf-cache-status`, `x-cache`. No URL, JWT, response body or other header is printed. Its observations are saved in the private state. It leaves membership inactive, logs out both ordinary sessions and tests refresh revocation. It performs no financial commands, recovery email requests, TTL waits, settings edits or SQL changes. A failed raw reused-URL assertion still exits nonzero regardless of diagnostic transport outcomes.

The original golden sequence follows `api/supabase/tests/financial.sql`: setup; capital 10,000,000; purchase 100 units at 80,000; invoice 10 at 120,000; two receipts totaling 1,200,000; supplier payment 2,000,000; expense 150,000; restocked sales return of two units; refund 240,000. Assertions use independent exact constants, decimal report strings and `BigInt` journal sums. Rejected oversell, insufficient cash, fractional money and client totals must leave operations, journals, stock and financial audit tables identical. Lifecycle checks cover archived masters, stale versions, close/reopen and committed retries, business archive/restore and historical reads. Role checks cover anonymous/foreign reports, member report restrictions and membership revocation with the same JWT. Only explicitly supported command error codes/messages count as expected rejection; for example, integer/payload validation uses SQLSTATE `P0001` in migration 002, while stale lifecycle versions surface SQLSTATE `40001` as HTTP 500 through hosted PostgREST.

An authentic signed access JWT is retained privately for expiry verification, with its actual `expires_at` (or signed JWT `exp` when that field is absent). Before its real expiry plus 60 seconds, the runner reports `PENDING`; rerun `auth` or `run` later to test Auth server rejection. It never fabricates an expired token or claims invalid-signature rejection proves expiry. It does not sleep or poll. A refresh token's immediate reuse may be permitted by the provider's grace window, so rotation is tested by a changed returned token and logout revocation is tested independently.

`capture-expiry` performs an ordinary account-A login, verifies the server user and **replaces** the retained expiry candidate with that newly issued genuine token. It emits only safe check results, the server-returned `expires_in` duration and the expiry timestamp; the JWT remains private. `expiry` checks only the retained token after its actual expiry plus 60 seconds, without login, refresh, financial access, or mutation. Before that time it reports `PENDING` without an HTTP request. Neither command changes project Auth settings. Use these commands independently when a lead has temporarily changed the disposable project's token lifetime; verify the returned duration before assuming the setting took effect.

Recovery is optional and sends one additional explicitly requested email: `recover` requests a manual OTP for the selected accepted account. A human reads the inbox and supplies `CLOUD_HTTP_RECOVERY_OTP`, then `verify-recovery` verifies it, checks server identity, changes to a fresh generated password and signs in. Recovery credentials remain local to that invocation. A password candidate is saved before mutation to resolve uncertain outcomes. Never provide a recovery URL or token through logs or repository files. This runner does not validate native secure storage, browser recovery UI, expired/reused recovery codes or physical device behavior.

Record actual sanitized results below. A blocked or pending row must remain explicitly unresolved; implementation alone is not live acceptance evidence.

## Live evidence

On December 4, 2026, native-fetch requests to the authorized disposable hosted project returned:

| Check | Actual result |
| --- | --- |
| First authorized alias signup | HTTP 200, confirmation required, no session |
| Second authorized alias signup | HTTP 200, confirmation required, no session |
| Anonymous business table read | PASS: HTTP 401 |
| Anonymous create-business RPC | PASS: HTTP 401 |
| Both accounts: password login | PASS: HTTP 200 for each |
| Both accounts: server user and email confirmation | PASS: HTTP 200 and `email_confirmed_at` present for each |
| Both accounts: wrong password | PASS: HTTP 400 for each |
| Both accounts: refresh token rotation | PASS: HTTP 200, changed refresh token for each |
| Both accounts: refreshed server user | PASS: HTTP 200 for each |
| Both accounts: logout | PASS: HTTP 204 for each |
| Both accounts: refresh after logout | PASS: HTTP 400 for each |
| Actual expired signed JWT | PASS: Auth HTTP 403, expiry error |
| Initial expiry capture | Returned 3,600 seconds; subsequently replaced by lead's genuine 60-second token |
| Private attachment download | PASS: byte length and SHA-256 equal original upload |
| Foreign and anonymous attachment download | PASS: HTTP 400 |
| Unreserved, foreign and anonymous uploads | PASS: HTTP 400 |
| Owner overwrite and upsert attempts | PASS: HTTP 400; original bytes unchanged |
| Owner delete attempt | PASS: HTTP 200 with zero affected rows; original bytes unchanged |
| Owner signed URL | PASS: HTTP 200; download byte length and SHA-256 match |
| Foreign/anonymous signed-URL creation | PASS: HTTP 400 |
| Same-JWT Storage download immediately after membership revocation | **FAIL: previously used authenticated URL returned HTTP 200** |
| Same-JWT unique-query/no-cache Storage download after revocation | PASS: HTTP 400 |
| Same-JWT new signed-URL creation after revocation | PASS: HTTP 400 |
| Same-JWT business visibility after revocation | PASS: HTTP 200 with empty rows |
| Already issued signed capability after membership revocation | HTTP 200; expected capability limitation until expiry |
| Original financial golden fixture | PASS: independent stock, cash, AR/AP, profit and balance-sheet constants |
| Journal balance and server reconciliation | PASS: all posted journals balance; reconciliation `ok=true` |
| Rejected financial command atomicity | PASS: six financial/stock/audit tables unchanged |
| Raw journal INSERT | PASS: HTTP 403 / SQLSTATE `42501` |
| Anonymous and foreign financial reports | PASS: HTTP 401 and 403 respectively |
| Master archive/restore, stale versions and archived-master command denial | PASS |
| Period close/reopen, closed-date denial and committed retry | PASS |
| Member report permissions and revoked-member committed retry/report/operation visibility | PASS |
| Business archive/restore, stale version, historical reads and committed retry | PASS |
| Archived-business new command/master denial | PASS: SQLSTATE `55000` surfaced as HTTP 500 |
| Lifecycle audit history and raw audit PATCH denial | PASS: retained archive/restore entries; PATCH HTTP 403 |
| Restart of saved financial and attachment fixture | PASS: same operations/results; existing reservation and bytes match |

Both accounts are confirmed by actual HTTP login and server-user verification. An expired-link screenshot did not prevent successful login; no resend was needed. The lead subsequently verified hosted migrations 001–008 and authorized the financial/Storage run. No repeated signup/recovery emails, confirmation bypasses, admin account edits or privileged credential retrieval were performed. Recovery remains unverified: the current template does not expose the supported manual code, so no recovery mail was requested. Native secure storage, physical devices, and full application parity remain outside this evidence.

The lead replaced the initial long-lived capture with a real 60-second token expiring `2026-12-04T11:38:08.000Z` in the same private state. The later `expiry` and ready runs rejected that authentic token with an expiry error (HTTP 403). This agent did not change Auth settings or fabricate/sign a JWT.

Final bounded ready run: financial golden constants, tenant/role negatives, saved-fixture restart and core Storage checks passed again. The one unresolved authenticated-URL revocation assertion failed again with HTTP 200, so the runner deliberately exited 1. Master/period and business lifecycle sequences were completed successfully on prior invocations and reported `PREVIOUSLY_PASSED` in the final invocation. Both ordinary sessions completed server logout (HTTP 204) and refresh revocation checks (HTTP 400); saved account session fields were removed, both probe memberships were left inactive, and the golden business was restored active. The expired JWT remains privately retained only as expiry-test evidence. The lead separately confirmed restoration of the normal 3,600-second Auth expiry through the browser. Syntax checking, Expo lint and TypeScript checking passed for the final script changes. No commit or push was performed by this agent.

## Independent golden constants

| Quantity | Expected and observed |
| --- | --- |
| Product quantity (milli) | 92,000 |
| Inventory value (minor) | 7,360,000 |
| Cash (minor) | 8,810,000 |
| Accounts receivable (minor) | 0 |
| Accounts payable (minor) | 6,000,000 |
| Net revenue (minor) | 960,000 |
| Profit (minor) | 170,000 |
| Assets (minor) | 16,170,000 |
| Equity including profit (minor) | 10,170,000 |
| Balance-sheet and trial-balance difference | 0 |

## Unresolved Storage revocation behavior

The owner adds the second confirmed account as a member, the member downloads the private object, and the owner deactivates the membership through `set_business_member` (HTTP 204). Immediately repeating the exact authenticated download URL with the same JWT returns HTTP 200. A request with a unique query and `Cache-Control: no-cache` returns HTTP 400; new signed URLs are denied and PostgREST RLS hides the tenant. The bounded diagnosis below reports CDN `HIT` on reused URLs, including no-cache/no-store variants; cache duration and eventual invalidation remain unestablished. The immediate-revocation assertion stays **FAIL**, and the full runner exits nonzero. Do not describe hosted Storage immediate revocation or overall HTTP acceptance as passed.

An already issued signed URL remains usable after membership revocation. This is a capability with a requested 120-second lifetime; membership revocation prevents new signatures but does not revoke that existing capability. The suite records this separately from the failed authenticated-URL revocation check. Both test memberships are left inactive after the probes. Gate A remains incomplete: the selected expansion and API contention evidence below does not establish all command parity, observed hosted database lock waits, recovery, gateway, restricted roles or device acceptance.

## Bounded cache transport diagnosis

The final `storage-diagnostics` invocation tested Node's native `fetch` against the exact same authenticated download URL and same member JWT before/after an owner RPC revoked membership (HTTP 204). All five modes returned matching bytes with HTTP 200 while membership was active. The post-revocation observations were:

| Request mode after revocation | HTTP | Byte comparison | Response `cache-control` | `cf-cache-status` |
| --- | --- | --- | --- | --- |
| Exact same URL, default fetch | 200 | SHA-256 and length match | `private, no-cache` | `HIT` |
| Exact same URL, request `Cache-Control: no-cache` and `Pragma: no-cache` | 200 | SHA-256 and length match | `private, no-cache` | `HIT` |
| Exact same URL, fetch `cache: 'no-store'` | 200 | SHA-256 and length match | `private, no-cache` | `HIT` |
| Exact same URL, both request headers and fetch `cache: 'no-store'` | 200 | SHA-256 and length match | `private, no-cache` | `HIT` |
| New unique query, default fetch | 400 | Denied | absent | `DYNAMIC` |

The `age` and `x-cache` headers were absent in every before/after response. Before revocation, every response reported `cache-control: private, no-cache` and `cf-cache-status: HIT`, including the unique-query mode; after revocation the new unique-query denial was `DYNAMIC`. The cached same-URL responses were therefore unaffected by any of the tested no-cache/no-store options. This directly tests the Node transport option corresponding to the app's `cache: 'no-store'`; it does not establish browser runtime behavior, and provides no evidence that the app's option fixes hosted cached revocation. The strict raw API gate remains **FAIL**, and this diagnostic invocation exited 1.

[Supabase's official CDN fundamentals](https://supabase.com/docs/guides/storage/cdn/fundamentals) documents per-user private-bucket caching and defines `HIT` as a response served from the CDN cache. The observed headers support a CDN cache explanation, without establishing cache lifetime or eventual invalidation. No TTL wait was performed. This diagnosis changes no acceptance requirement, SQL policy or frontend contract. Membership cleanup passed (HTTP 204), both logouts passed (HTTP 204), both revoked refresh checks passed (HTTP 400), and no financial suite was rerun for this diagnosis.

## Phase 3C expansion and API contention

The expanded runner uses the original `post_command` and master-insert contracts from deployed migrations 001–008. Migrations 009 (gateway), 010 (roles), 011 (finance), and 012 (masters) are pending and are not assumed deployed. It does not request mail, access project administration, deploy migrations or inspect/upload an existing local workspace. `financial` always reruns the original golden fixture before the two new independent suites. `run` retains the failing legacy Storage revocation assertion and continues those financial suites after that assertion fails.

Expected constants come from `api/supabase/tests/financial-expansion.sql` and the opening/advance vectors in `api/supabase/tests/financial.sql`, with the following explicit fixture adaptations. Supplier credit is refunded to bank; customer opening debt is settled into bank; negative customer opening credit is applied to a 6,000 service invoice and its remaining 4,000 is refunded from wallet. UUIDs are saved synthetic identifiers, so the landed-pricing pair is sorted by UUID before asserting the 112/113 remainder. SQL-only privileged tampering and database lock observation are not reproduced through an ordinary-user HTTP interface.

| Vector | Exact expected result (minor units unless stated) |
| --- | --- |
| Account setup, transfer/reversal, correction, spent-wallet reversal denial | Initial final cash 1,000; bank 8,900; wallet 0; bank correction retains bank attribution |
| Future dated transfer protects earlier cash | Expense 1,001 rejected despite the earlier 10,000 contribution |
| Weighted supplier return | Supplier credit 100; carrying cost 140 |
| Paid-bill return, stock move/count/add, supplier refund | Weighted product quantity 3,000 milli; value 330; total inventory losses 220; supplier advance consumed by refund |
| Opening stock and zero-cost stock/count | Opening equity 3,000; zero-value count has no money journal |
| Exclusive cash sale | Gross 20,000; line discount 2,000; document discount 500; subtotal 17,500; tax 2,625; shipping 200; total 20,325; issued cost 2,000 |
| Inclusive service cash sale | Subtotal 10,000; extracted tax 1,500; additional charge 500; total 12,000; same controlled walk-in |
| Inclusive landed purchase and supplier return | Purchase 225; UUID-ordered landed items 112 and 113; returned first item credit/cost 112 |
| Atomic cash sale | Exactly one parent and two child operations/audits; retry returns identical result; walk-in AR and advance zero |
| Negative opening/customer advance | Opening credit 10,000; noncash application 6,000; refund 4,000; exhausted opening-source refund rejected |
| Positive customer opening | Debt 10,000, fully settled into bank |
| Final expansion accounts | Cash 1,000; bank 18,800; wallet 28,325 |
| Final expansion inventory/party balances | Inventory 1,443; AR, customer advances and supplier advances all zero |
| Expanded rollback | Backdated stock, client cash-sale total, fractional expense and exhausted opening credit leave all 12 captured tables unchanged |
| Structural invariants | Every journal posted/balanced; cash lines attributed; stock matches movements and inventory ledger; exact actor and one sealed audit result per completed operation; server reconciliation `ok=true` |

The 12 rollback tables are operations, financial accounts, journal entries/lines, financial documents/items, payments, allocations, stock balances/movements, financial audit and customers. Including customers verifies that the first failed cash sale does not leave a synthetic walk-in behind. A failed cash sale also must not consume invoice/receipt numbers: the successful first sale returns `INV-000001` and `REC-000001`.

The contention fixture starts with 5,000 milli of stock valued at 5. It dispatches two different invoice operations each requesting 4,000 milli, plus two identical contribution calls sharing one saved operation UUID, through actual HTTP requests. It requires all four responses, exactly one successful invoice and one `P0001` insufficient-stock response, and identical successful contribution results. Final assertions require exactly four completed operations, three posted journals, one invoice, two stock movements, stock 1,000 milli/value 1, and cash 100, together with the same reconciliation/actor/audit invariants. On restart, committed requests are retried with the same keys and the rejected competing invoice remains rejected; no second stock seed or contribution is added.

Concurrent dispatch and final serializable outcomes do **not** prove PostgreSQL backend overlap, lock contention, blocking order or lock waits. The runner records that limitation explicitly and saves only sanitized HTTP statuses/counts as contention observations. Observed backend blocker/waiter relationships remain evidence from the separate native PostgreSQL runners, not from `Promise.allSettled`.

Use the existing private state and privately supplied public publishable key:

```powershell
$env:CLOUD_HTTP_STAGE = 'ready'
node api/scripts/check-cloud-http.mjs financial
node api/scripts/check-cloud-http.mjs run
```

Do not run these commands simultaneously against the same private state. Completed expansion stages retain their earlier checkpoint; final constants and structural invariants are checked on every invocation. Stable operations, exact payloads and results remain saved outside the repository. The runner's Auth `finally` block attempts both logouts and revoked-refresh checks on success or assertion failure.

Implementation validation on December 5, 2026: `node --check api/scripts/check-cloud-http.mjs`, `npm run lint` and `npm run typecheck` passed. The first lint/typecheck processes were cancelled by the harness server restart; both replacement invocations completed successfully. The lead subsequently supplied the already authorized public publishable key for reuse with the existing private ordinary-account state. New live results are recorded separately below; syntax/lint/typecheck alone supply no HTTP evidence. The earlier live golden/Storage evidence above remains historical and unchanged.

### Actual hosted expansion evidence, December 5, 2026

With the authorized public publishable key, existing project URL, existing external `phase3b-http-private.json`, and `CLOUD_HTTP_STAGE=ready`, the actual command `node api/scripts/check-cloud-http.mjs financial` exited **0**. Its sanitized summary contained **355 PASS rows, 0 FAIL, 2 PREVIOUSLY_PASSED, 0 BLOCKED, 0 PENDING and 1 LIMITATION**. These are emitted assertion/helper rows, including successful reads and stable-payload checks, not 355 distinct business scenarios or requests. The original golden fixture and all independent expansion constants above passed through ordinary Auth/PostgREST. The two prior-pass rows refer to the already completed golden master/period and business lifecycle sequences.

| Actual new hosted check | Observed result |
| --- | --- |
| Account transfers, correction attribution and dated-funds negatives | PASS; initial account totals 1,000 / 8,900 / 0 |
| Weighted supplier credit and stock operations | PASS; return credit 100 / carrying cost 140; stock 3,000 milli / value 330; inventory losses 220; supplier advance refunded |
| Opening and zero-value stock | PASS; opening value 3,000; zero-value count returned no journal |
| Exclusive/inclusive cash sales and landed purchase | PASS; 20,325 / 12,000 / 225, with exact pricing snapshots, 112/113 remainder and 112 supplier return |
| Failed atomic cash sale | PASS: HTTP 400; all 12 captured tables unchanged; first successful invoice/receipt numbers remained 000001 |
| Opening advances/application/refund and positive-debt settlement | PASS; exhausted source rejected HTTP 400 |
| Final expansion account and inventory constants | PASS; cash 1,000, bank 18,800, wallet 28,325, inventory 1,443; AR and both advance ledgers zero |
| Expanded rejection rollback | PASS: all 12 captured tables unchanged |
| Competing invoice requests | HTTP **200 / 400**; one invoice committed, other rejected for insufficient stock |
| Two identical contribution requests | HTTP **200 / 200**; identical parsed results |
| Contention final state | Exactly 4 operations, 3 journals, 1 invoice, 2 stock movements; stock 1,000 milli / value 1; cash 100 |
| Both new fixtures' invariants/reconciliation | PASS; posted balanced journals, cash attribution, movement/ledger reconciliation, exact actor/audit results; server reconciliation HTTP 200 / `ok=true` |
| Session cleanup | Both logouts HTTP 204; both revoked refresh tokens rejected HTTP 400 |

The contention HTTP statuses were saved privately as `[200,400,200,200]`. Backend lock overlap was explicitly recorded as **unobserved**. The run used the generated ordinary passwords already held in the private state and sent no signup/recovery mail. Only synthetic fixtures were created. No SQL deployment, project administration, privileged credential access or real-workspace transfer was involved. Sanitized output is retained outside the repository at `Temp/opencode/phase3c-http-financial.log`.

The subsequent actual command `node api/scripts/check-cloud-http.mjs run`, with the same ready stage and private state, exited **1**, as required by the unresolved legacy Storage assertion. Its sanitized summary was **253 PASS rows, 2 FAIL, 6 PREVIOUSLY_PASSED, 0 BLOCKED, 0 PENDING and 2 LIMITATION**. The two FAIL rows were `revoked_same_jwt_attachment_denied` (HTTP 200 after revocation) and the aggregate `runner` / `acceptance_failed` row; they are one underlying failed assertion. The uncached unique-query request and new signature request were denied HTTP 400. Existing signed capability retention was recorded separately as its known limitation.

Despite that failure, the original golden suite reran and passed, all final expansion constants and 12-table rejection comparisons passed again, and all contention checks passed again. The contention restart returned the previously sealed results with unchanged exact committed counts; saved HTTP statuses remained `[200,400,200,200]`. The six prior-pass rows were the two original lifecycle sequences and four completed expansion stages. A lower PASS count than the first invocation reflects those saved stages, not removed assertions or additional failures. Their pricing/account/stock/advance assertions were actually executed and passed in the first invocation; final balances, rollback and structural invariants were executed again in the full invocation.

The full run left both probe memberships inactive (cleanup RPCs passed), logged out both ordinary users (HTTP 204 each), and verified both refresh tokens were revoked (HTTP 400 each). A subsequent private-state inspection found **zero saved account sessions**. The genuine expired JWT remains only in the historical expiry-test field. The new synthetic businesses were never archived; original golden lifecycle operations were not repeated. Sanitized full output is retained at `Temp/opencode/phase3c-http-ready.log`. This confirms selected 001–008 hosted financial expansion and API contention outcomes; **overall hosted HTTP acceptance remains failed** because immediate legacy Storage revocation still fails. No gateway or later-migration acceptance is implied.

Final implementation checks also passed `node --check api/scripts/check-cloud-http.mjs`, `git diff --check -- api/scripts/check-cloud-http.mjs docs/CLOUD_HTTP_ACCEPTANCE.md`, `npm run lint`, and `npm run typecheck`. The previously reported 223 application tests are lead baseline evidence; this subagent did not rerun or claim a new Jest count. No commit or push was made.

## Separate future gateway gate

`node api/scripts/check-cloud-http.mjs gateway` uses a separate `CLOUD_HTTP_GATEWAY_STAGE` gate. Without `lead-verified`, it reports `BLOCKED` / `lead_verified_gateway_deployment_required` and exits 1. Even with that flag, it currently reports `BLOCKED` / `contract_acceptance_pending` and exits 1: gateway acceptance has deliberately not been extended before the contract and deployment are ready. It sends no gateway, reservation or Storage request. `CLOUD_HTTP_STAGE=ready` never enables gateway behavior implicitly.

The unflagged `gateway` command was actually executed after both hosted runs: exit **1**, one BLOCKED row, zero PASS/FAIL assertion rows. Its sanitized output is retained at `Temp/opencode/phase3c-http-gateway-gate.log`. The lead-verification flag was not set and the gateway endpoint was not contacted.

After the lead verifies migration 009, gateway deployment and the finalized [gateway contract](PRIVATE_ATTACHMENT_GATEWAY.md), a later implementation must add ordinary-user acceptance for reserved upload/retry, exact downloaded bytes/digest, trusted MIME/disposition/length and no-store headers; unauthorized, malformed and foreign requests; and immediate same-JWT revocation with a reused gateway URL. Deployment and implementation of those checks are separate from this change. Neither pending gateway work nor later role/finance/master migrations clear the failed legacy Storage assertion.

Current API reference checked for this expansion: [Supabase Data REST API](https://supabase.com/docs/guides/api/rest). Posting payloads and constants are governed by the repository's versioned SQL, not inferred from unreleased migrations.
