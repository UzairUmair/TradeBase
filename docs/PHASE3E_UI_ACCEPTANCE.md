# Phase 3E browser UI acceptance

## Genuine Firebase and hosted business acceptance — December 8, 2026

This update supersedes historical Supabase-provider and mandatory-verification
descriptions below. Firebase is the only active provider. A fresh signup stayed
unverified, automatically acquired a canonical UUID and opened My Businesses,
created a cloud business and rendered its dashboard, then posted a PKR 15 expense
through production SQLite services. The signup report contains actual 200 responses
from Firebase `accounts:signUp`, the hosted bridge, and `create_business`.

The follow-up live report passes 12 checks: public screens at 320/390px and Urdu
login; signed-out route protection; unverified identity and zero email requests;
canonical provisioning; first business/dashboard/expense; reload restoration;
second business; switching back with preserved expense; secure logout; and an
independent account with a distinct UUID, no first-account business rows through
hosted RLS, and no access to its local workspace. Identity/backend responses are
not mocked. Browser JavaScript errors: zero.

Evidence is under [verification-free](evidence/phase3e/verification-free/):
`signup-report.json`, `live-report.json`, `create-first-business.png`, `first-business-dashboard.png`,
`local-expense-saved.png`, `local-expense-record.png`, `second-business-dashboard.png`,
`first-business-restored.png`, and `independent-account-businesses.png`.
The full financial golden fixture is separate production-service SQLite integration
acceptance; this browser fixture is a small real local transaction.

One initial stale Metro build made an unintended verification-email request before
the corrected export was served. `stale-server-report.json` records it. Every run
against the corrected build recorded zero email requests; the runner now blocks
email-action endpoints. No Firebase recovery delivery/reset or real Google consent
is claimed. The separate Google regression mocks identity/backend responses while
loading the genuine Firebase return iframe and testing popup cancellation.

## Latest Firebase SDK regression — December 7, 2026

This update supersedes the Google manual-fallback descriptions below. The current
form has embedded password visibility controls and no normal-flow legacy linking
or callback-paste fields. The older screenshots remain historical evidence.

An explicit Firebase production export at `http://localhost:8081` passed
`scripts/browser/check-google-return-browser.mjs`: real Firebase return-iframe loading,
official SDK Google popup cancellation,
synthetic email login through canonical UUID membership retrieval and isolated
SQLite startup, session restoration after reload, and logout back to the
popup-capable authentication document. All six checks passed with zero browser
JavaScript exceptions. Provider/backend responses were synthetic, and no emails
were sent. This does not establish real Google consent or dashboard financial
access. The live Google chooser was reached, but account selection did not finish.

Final checks: 37 Jest suites / 457 tests, typecheck, lint, Firebase web export,
22 bridge/header checks, and all 20 Expo Doctor checks passed. Firebase remains
explicitly gated until real email/Google and native acceptance is complete.

The return-iframe check was added after reproducing Chrome's
`net::ERR_BLOCKED_BY_RESPONSE` on the real Firebase `/__/auth/iframe`. It failed
with the previous `credentialless` login policy, despite the chooser opening.
Setting COEP to `unsafe-none` for Firebase authentication documents made that
check pass. Workspace documents retain `credentialless` and `same-origin`, and
the browser regression still verifies their isolation before SQLite access.

Acceptance date: 2026-12-07. Browser: installed Google Chrome, headless Puppeteer using the existing `puppeteer-core` dependency. The production Expo web export is served at `http://127.0.0.1:8083` with `node scripts/serve-web.mjs 8083`. The existing service on port 8081 was preserved.

## Build and authorization boundary

The primary responsive capture build has no account provider configuration. Login and signup display the explicit account-service configuration notice; their inputs are read-only and account submission/Google actions are disabled. Those captures establish the actual unconfigured experience. They do not establish successful email authentication, Google authentication, email delivery, authenticated business creation, offline unlock, or native-device behavior.

No mock provider response, fixture account, store injection, local-storage identity, or bypass was used. Urdu was selected using the visible language button. Each route and viewport opened in a new browser page.

## Viewport coverage

Both `/sign-in` and `/register` were captured in English and Urdu at every size below. The browser checked document width, input/button horizontal bounds, configuration copy, and the four-path Google G SVG. Console errors, warnings and uncaught exceptions were collected.

| Viewport | English login/signup | Urdu login/signup | Horizontal overflow | Console / route warnings |
| --- | --- | --- | --- | --- |
| 320 × 740 | Pass | Pass | None | None |
| 390 × 844 | Pass | Pass | None | None |
| 430 × 932 | Pass | Pass | None | None |
| 768 × 1024 | Pass | Pass | None | None |
| 1440 × 1000 | Pass | Pass | None | None |

The account panel has a 480px maximum width. At narrow widths the content scrolls vertically. In particular, the Google action is below the initial viewport on 320px login and signup, and on 390px signup. This is normal scrolling, not horizontal clipping. Separate `-google.png` screenshots show the Google action after scrolling it into view.

Evidence is in [evidence/phase3e](evidence/phase3e). Filenames follow `<sign-in|register>-<en|ur>-<width>.png`; `-google.png` records the scrolled Google button. [results.json](evidence/phase3e/results.json) contains the browser measurements and collected diagnostics.

Representative captures:

- [320px English login](evidence/phase3e/sign-in-en-320.png)
- [390px Urdu signup](evidence/phase3e/register-ur-390.png)
- [430px English signup](evidence/phase3e/register-en-430.png)
- [Tablet Urdu login](evidence/phase3e/sign-in-ur-768.png)
- [Desktop English login](evidence/phase3e/sign-in-en-1440.png)

## Signed-out financial route checks

Direct requests were made without an authenticated session. A DOM mutation observer watched for financial screen headings and record content during loading, in addition to checking the final URL and input labels.

| Requested route | Final route | Final UI | Observed financial-content flashes | Errors / warnings |
| --- | --- | --- | --- | --- |
| `/invoices/new` | `/sign-in` | Email/password login | None | None |
| `/backup/restore` | `/sign-in` | Email/password login | None | None |
| `/settings/add-business` | `/sign-in` | Email/password login | None | None |

Screenshots: [invoice guard](evidence/phase3e/guard-invoices-new.png), [backup guard](evidence/phase3e/guard-backup-restore.png), [business setup guard](evidence/phase3e/guard-settings-add-business.png).

No root Stack warnings or route guard errors were observed in this browser pass. The flash check is an observation of these three loads, not a replacement for the account-isolation/security tests.

## Business setup recovery implementation

`CreateBusinessScreen` now calls the lead-owned `loadPendingBusinessCreation(): Promise<BusinessCreation | null>` on mount. A saved pending operation locks the name/currency and offers Resume business setup. A confirmed cloud registration that still lacks local initialization displays distinct copy explaining that only local preparation remains. Failed initial creation reloads the saved operation before allowing retry, preserving its immutable payload. Failure to load the saved state blocks creation and presents a safe localized error.

This authenticated screen cannot be browser-accepted against the unconfigured build without inventing an identity. The pending, confirmed, and uncertain-first-request branches are covered by focused component tests. These are clearly separate from the real browser screenshots.

## Real web Google fallback check

A separate local web run used the project cloud configuration plus the exact loopback callback allowlist `http://127.0.0.1:8083/cloud/oauth`; no auth response, store injection, fixture identity, or copied credential was supplied.

- On `/sign-in`, clicking the real Google button entered the OAuth waiting state and opened a real authorize tab. The original tab showed **Open Google sign-in**, the masked **Google callback address** field, and a disabled **Finish Google sign in** button until text was supplied.
- The same flow was repeated on `/register`; the signup fields became read-only while OAuth was pending, and the same fallback controls appeared.
- Clicking **Open Google sign-in** performed the explicit retry and opened another real authorize tab. The cloud provider then returned its actual `provider is not enabled` response. No successful authentication was claimed.
- The callback field was inspected in the browser as `type=password`, `autocomplete=off`, `maxlength=2048`. An invalid callback produced the generic account-operation error, cleared the field, and did not echo the submitted value into the page. The full callback is sent only to `completeGoogle()` from the original tab; it is not persisted or logged by the UI.

Evidence: [sign-in fallback error](evidence/phase3e/google-fallback-sign-in-error.png), [signup initial view](evidence/phase3e/google-fallback-register-en.png), and [signup OAuth waiting state](evidence/phase3e/google-fallback-register-oauth.png).

The configured browser check ran through Expo's development server after a static development export failed with an unknown-module error. The server initially exposed a React SVG warning caused by an unnecessary accessibility prop; that prop was removed, and the final lint/typecheck passed. The original production screenshots used COOP/COEP isolation headers. The configured development check verifies the manual fallback UI and popup retry, but does not independently establish cross-origin isolation or a completed Google return. A provider-enabled follow-up under deployment COOP/COEP headers with a real authorized account is still required for end-to-end success.

## Validation

The focused account UI suite passes 13 tests: explicit recovery requests, no callback credential exchange, safe error copy, pending/confirmed business resumption, payload locking after an uncertain create request, and archive/restore confirmation, permission, retention, and safe-error behavior. `npm run export:web` and the final `npm run typecheck` both passed after the UI changes. An earlier concurrent type error in the lead-owned coordinator test was reported and had been resolved by the final run. The final `npm run lint -- --no-cache` completed with zero errors and zero warnings after fixing the owned import ordering.

Visual review caught a 320px English link ellipsis that document-width checks do not detect. The login-to-signup label was shortened to “Create an account” so the complete action fits. The Google button itself was fully legible in both languages, including the scrolled 320px capture.

Configured provider acceptance remains a separate follow-up using the lead's real configured build and real authorized accounts.

## Business archive and restore scope

My Businesses shows active and archived account metadata. Online owners and administrators can archive cloud-only business metadata or restore archived businesses after a separate confirmation and a required reason. Archived businesses cannot be opened. The confirmation explicitly explains that records are preserved and restore does not download financial history.

Archive is disabled for every business with `localAvailable: true`, including an inactive local business. The current conservative database membership allowlist can lock the entire account file if an archived local business remains in that file. Until a reviewed retention workflow resolves this, the UI explains the limitation and does not claim local-business archive support. The current active business also has a separate archive restriction. Neither UI action deletes local or financial records; the coordinator owns server authorization, expected-version updates, RPC execution, and membership refresh.

Lifecycle component tests cover confirmation/reason/cancel, owner/admin permissions, offline restriction, active-business restriction, local-retention restriction, archived Open disabling, restore invocation, and safe provider-error handling. These component tests do not claim authenticated browser acceptance against the unconfigured export.

## Configured production web follow-up — December 7, 2026

The production export was rebuilt with the ignored local Supabase configuration and served with cross-origin isolation headers. The first live sign-in uncovered an Expo SQLite web-path limit: the account-specific filename exceeded the web VFS's maximum path length. Web database filenames now use a compact digest of the project namespace and authenticated UUID; the full storage key and native database naming remain unchanged. A rebuilt export then passed the real synthetic-account browser checks: account A and B each completed password sign-in and membership-list requests; logout returned to sign-in; a signed-out financial deep link stayed protected; and reloading the second account required authentication again. The browser observed zero JavaScript errors. No email was sent, no client state was injected, and no business or financial response body was recorded.

Sanitized machine-readable results: [configured-browser-report.json](evidence/phase3e/configured-browser-report.json). The harness records response paths/statuses and named outcomes only; it does not include credentials, response bodies, user IDs, business names or page text.

This validates **Supabase password sign-in, account workspace opening, membership-list access, logout, route protection and web reload behavior**. It does not yet establish complete production authentication: Firebase is configured but is not the app's active provider; signup/email verification and password-recovery email delivery have not been live-tested; and Google remains unavailable until the Supabase Google provider or a compatible Firebase-to-Supabase identity bridge is configured. No auth-provider switch is safe until the UUID ownership, RLS/RPC and attachment-gateway contracts have a tested additive bridge. Native-device acceptance also remains open.
