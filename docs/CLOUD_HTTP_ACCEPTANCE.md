# Hosted HTTP acceptance

`scripts/check-cloud-http.mjs` uses Node's native `fetch` against a disposable hosted Supabase project. It uses only the public publishable key and ordinary user passwords, without SDK mocks, admin endpoints, service-role keys, direct SQL identity substitution, or confirmation bypasses. It prints allowlisted check names, results, HTTP statuses and error codes only. It never prints response bodies, emails, passwords, tokens, OTPs or request URLs.

Set these environment variables in a private local shell; do not commit actual values:

```powershell
$env:CLOUD_HTTP_URL = 'https://YOUR_DISPOSABLE_PROJECT.supabase.co'
$env:CLOUD_HTTP_KEY = 'YOUR_PUBLIC_PUBLISHABLE_KEY'
$env:CLOUD_HTTP_PRIVATE_STATE = 'C:\path\outside\repository\phase3b-http-private.json'
node scripts/check-cloud-http.mjs status
$env:CLOUD_HTTP_EMAIL = 'YOUR_EXPLICITLY_AUTHORIZED_TEST_EMAIL'
$env:CLOUD_HTTP_ACCOUNT = 'a'
node scripts/check-cloud-http.mjs signup
```

The state file contains generated passwords and ordinary user sessions. Keep it outside the repository in a private user directory. Creation requests mode `0600`; Windows access protection follows the parent directory's ACLs. The script saves each mail attempt before sending and refuses automatic resends, including after uncertain network outcomes. A rejected first signup blocks second-account signup. Read the sanitized provider error code and resolve delivery with the project owner; do not repeatedly send email or disable confirmation.

If signup returns `CONFIRMATION_REQUIRED`, a human must confirm the real email in their inbox. This is a blocker, not a passing login. After the first signup is accepted, set account `b` and its separately authorized email and invoke `signup` once. Preserve email confirmation throughout. Never create or confirm users through a privileged endpoint.

`auth` runs real password login, confirmed server-user verification, wrong-password rejection, refresh rotation, logout and revoked-refresh rejection for both accounts. It uses only Auth endpoints and can run before migrations 004–008 are deployed:

```powershell
node scripts/check-cloud-http.mjs auth
```

The Auth-only and full acceptance commands share the same helpers. Confirmation is proven by successful login plus server `/user` verification with `email_confirmed_at` present. A user's report of clicking a link alone is not evidence of confirmation. `resend-signup` is available only with `CLOUD_HTTP_CONFIRM_RESEND=yes`, a previously accepted unconfirmed account, and no previous resend attempt; invoke it only after explicit lead authorization. It refuses to resend for an account whose confirmation was already verified. No resend was needed for the current accounts.

Until the lead verifies all required migrations are deployed, use `status`, `auth`, or `run` without `CLOUD_HTTP_STAGE`. The ungated `run` executes only unauthenticated table/RPC denial probes. After deployment and human confirmation of both accounts:

```powershell
$env:CLOUD_HTTP_STAGE = 'ready'
node scripts/check-cloud-http.mjs run
```

The ready stage checks Auth, anonymous access denial, synthetic business creation/retry, owner visibility, tenant isolation, Storage controls and the original financial golden fixture. It creates synthetic businesses, masters, attachment metadata/bytes, financial operations and lifecycle audit history. Every financial operation UUID and immutable payload is saved before HTTP and reused after restart; successful retries must return the original result. Attachment reservations and uploaded bytes are reconciled against the server after uncertain responses. The customer fixture uses a stable saved UUID and a lookup before insertion; attachments use the `customers` entity path supported by migrations 003 and 007. Migration 007 also permits `businesses`, but migration 003's original allowlist does not. Fixtures remain in the disposable project because business history and attachment objects are intentionally immutable. Attachment finalization records a client assertion; the downloaded byte comparison demonstrates the HTTP round trip's digest.

The full command continues the independent financial suite after an assertion failure in the Storage suite, then exits nonzero if either suite failed. It does not reinterpret failures as passes. To diagnose financial checks independently, run `financial` with the same `CLOUD_HTTP_STAGE=ready` gate. It uses the same ordinary Auth and golden-fixture helpers. Completed archive/restore and close/reopen sequences report `PREVIOUSLY_PASSED` on later invocations; the financial commands and report constants are verified again without duplicating committed operations.

`storage-diagnostics`, also gated by `CLOUD_HTTP_STAGE=ready`, uses the existing saved attachment only. It activates the second account's membership, reads the object in five finite transport modes, deactivates membership and repeats with the same JWT. It prints only check/result, HTTP status and four allowlisted response headers: `cache-control`, `age`, `cf-cache-status`, `x-cache`. No URL, JWT, response body or other header is printed. Its observations are saved in the private state. It leaves membership inactive, logs out both ordinary sessions and tests refresh revocation. It performs no financial commands, recovery email requests, TTL waits, settings edits or SQL changes. A failed raw reused-URL assertion still exits nonzero regardless of diagnostic transport outcomes.

The original golden sequence follows `supabase/tests/financial.sql`: setup; capital 10,000,000; purchase 100 units at 80,000; invoice 10 at 120,000; two receipts totaling 1,200,000; supplier payment 2,000,000; expense 150,000; restocked sales return of two units; refund 240,000. Assertions use independent exact constants, decimal report strings and `BigInt` journal sums. Rejected oversell, insufficient cash, fractional money and client totals must leave operations, journals, stock and financial audit tables identical. Lifecycle checks cover archived masters, stale versions, close/reopen and committed retries, business archive/restore and historical reads. Role checks cover anonymous/foreign reports, member report restrictions and membership revocation with the same JWT. Only explicitly supported command error codes/messages count as expected rejection; for example, integer/payload validation uses SQLSTATE `P0001` in migration 002, while stale lifecycle versions surface SQLSTATE `40001` as HTTP 500 through hosted PostgREST.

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

An already issued signed URL remains usable after membership revocation. This is a capability with a requested 120-second lifetime; membership revocation prevents new signatures but does not revoke that existing capability. The suite records this separately from the failed authenticated-URL revocation check. Both test memberships are left inactive after the probes. Gate A remains incomplete: these selected live vectors do not establish all command parity, pricing/stock expansion scenarios, concurrency or device acceptance.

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
