# Phase 3E cloud preflight and local QA

## Current hosted evidence — December 8, 2026

This section supersedes historical provider and deployment gates below. Through
the connected Chrome Supabase dashboard, `firebase-session` was updated to allow
ordinary unverified identities and require verified email only for protected
legacy linking. Editor source matched the local bridge/index bundle SHA-256
`6f990b438d1d51ed5babb4c5f3adad72da1e8b16fd44c24b3c7bdfec7c60d61e`.
The existing project remains Free; no billing change or competing database was made.

Live SQL markers: migration-history schema now exists; Firebase registry and
revocation functions exist; gateway table/bucket, restricted-role capability
function and master-audit table remain absent; zero public tables lack RLS.
No migrations 009–012 or gateway deployment was performed in this continuation.
Do not mark them deployed or blindly replay the complete migration directory.

Final Chrome history query returned exactly two entries:
`20261207150513 firebase_identity_bridge` and
`20261207152128 firebase_session_revocation`. These dashboard-generated versions
differ from local filenames `202612070013` and `202612070014`. Reconcile that
history explicitly before any CLI push; do not reapply the identity migrations.

Actual hosted Firebase signup/password login → canonical UUID → My Businesses →
durable cloud business creation → rendered dashboard → PKR 15 SQLite expense passed.
Reload, second business, switching back, secure logout, and independent-account
UUID/RLS/local-workspace isolation passed. See `verification-free/signup-report.json`
and `verification-free/live-report.json` under the evidence directory.
The corrected build made zero verification/recovery email requests. An initial
stale Metro build made one unintended verification-email request to a synthetic
address; `verification-free/stale-server-report.json` preserves that incident.
Subsequent browser acceptance aborts any email-action request before transmission.

Current local checks: 463 Jest tests / 37 suites; TypeScript; lint; production web
export; 24 bridge/header checks; 36 gateway handler checks; 14 PostgreSQL suites
with 001–014 in retained database `tradebase_test_firebase_482872fd307d`, port 5432.
The production SQLite financial golden fixture passed all required balances and
reopen/account-isolation checks. Six live hosted negative/preflight checks passed.
Google's real return iframe and cancellation pass in a browser run with mocked
identity/backend responses; real Google consent, Firebase recovery inbox/reset,
native devices, and hosted gateway acceptance remain unproven.

Recorded December 7, 2026. Authorized hosted scope remains the existing synthetic development project `rkwkthhdjbxkmypsvbic` only. This pass made no hosted mutations, sent no emails, changed no Google configuration, and created no commits. Source migrations and application files were not edited by this task.

## Historical December 7 inspection (superseded by current evidence above)

### Hosted continuation gate

Initial browser inspection was blocked by a rejected `browser` skill load. The lead subsequently confirmed loading that skill, explicitly authorized Chrome continuation, and supplied tab `1350855402`. That tab was successfully inspected through the browse tools. A second skill load in this child session remained rejected, but the supplied authenticated tab was accessible under the lead's explicit continuation instruction. Live dashboard reads verified TradeBase, project reference `rkwkthhdjbxkmypsvbic`, the Free plan, main branch, and PostgreSQL 17.12. The earlier offline/browser-blocker result is superseded by this live inspection.

Live catalog inspection confirms **no `supabase_migrations` schema and no `schema_migrations` table**. Candidate markers for each of 009, 010, 011 and 012 are absent, the gateway bucket is absent, and zero public tables lack RLS. Do not blindly replay 001–008 or mark 009–012 applied. Coordinate the cloud branch and deliberate migration-history repair with the lead before any mutation; this workspace currently reports branch `feature/account-multi-business`.

The live schema agrees with the repository's undeployed 009–012 status. The Edge Function deployment list was not independently inspected. Follow [the deployment record](HOSTED_DEVELOPMENT_DEPLOYMENT.md) and [gateway procedure](PRIVATE_ATTACHMENT_GATEWAY.md), including committed `verify_jwt=true` and an owner-reviewed exact browser origin allowlist. Recovery remains separate: the exact previously approved recipient, callback allowlist, inbox access and lead coordination must be established before the one authorized recovery email. No recovery request was attempted here.

## Live 001–008 reconciliation

A fresh local 001–008 baseline was created using the unchanged repository runner; all nine SQL suites passed twice in `tradebase_test_cf2d5bec58ea_1` and `_2`. Comparing the live dashboard SQL catalog against `_1` produced the following identical counts/fingerprints. Fingerprints are PostgreSQL MD5 comparison aids, not source SHA-256 deployment receipts.

| Catalog area | Count | Matching fingerprint |
| --- | --- | --- |
| Public tables, including RLS flags | 25 | `5cb09c0d329fe4d0f0d41591555d44d6` |
| Public columns, types, defaults and nullability | 259 | `1352fc88645d563e3c137860f1690d93` |
| Public constraints | 183 | `3ab37505798f46efdc947181d45994c9` |
| Public and TradeBase legacy Storage policies | 44 | `375c8be82d6294647b47b614e01f66f1` |
| Public/private function contracts and security/search-path properties | 61 | `9a070d7fba3fa51c69de287a6f414207` |
| Function grants to PUBLIC/anon/authenticated/service_role | 18 | `45142848f86ee0ef6fffd7727cfce618` |
| Public/private indexes | 72 | `4df2cad25d35d704b029a17f1bd5fe0f` |
| Private columns | 18 | `fc5a2fc5b9390a8587331583147e2859` |
| Private constraints | 15 | `968921f697b323632113014db1a67c7c` |
| Noninternal public/private triggers | 42 | `bed524b9e027a4be417f7e34544c3f1b` |
| Public function bodies, whitespace removed | 12 | `0035e6bb90f4bebb735d97b92d0a2593` |
| Private function bodies, whitespace removed | 49 | `aeaf2272181ccf88844eda831551a1be` |

Exact public function-definition hashes initially differed for `create_business`, `set_business_member` and `transfer_business_ownership`. Inspection of the hosted `create_business` body showed additional indentation/CRLF whitespace. All public/private bodies match after whitespace removal; this normalization is a comparison aid and is not a full SQL parser equivalence proof. Other public function exact definition hashes matched. The hosted public table-grant inventory contains 104 entries versus 29 locally: both have authenticated SELECT on 25 tables and INSERT on four; hosted additionally has service_role REFERENCES/TRIGGER/TRUNCATE on all 25 tables. These 75 service-only privileges explain the grant-count difference. No privilege change was made.

These results provide a concrete reconciliation inventory for the lead's review. **No history repair, migration application or function deployment has been performed.** Pending coordination is the cloud branch/history strategy and exact gateway browser origin allowlist. Temporary catalog queries are retained in `Temp/opencode/phase3e-catalog.sql` and `phase3e-catalog-extra.sql`; fresh baseline output is in `phase3e-001008.log`.

## Google and callback configuration

Live Auth Providers shows Email enabled and **Google disabled**. The Google configuration dialog has an empty Client IDs field and no OAuth client secret present. No provider toggle, credential, Google resource or hosted Auth setting was changed.

Live Auth URL Configuration has Site URL `http://localhost:3000` and **no redirect URLs**. Therefore neither the proposed exact localhost:8081 recovery callback nor a Google callback is currently allowlisted. Local callback variables were deliberately not set. The lead must coordinate the exact authorized callback update before recovery, and obtain separately approved Google configuration before Google sign-in can work. No email was sent.

## Source integrity

All **14 of 14** SHA-256 values in `HOSTED_DEVELOPMENT_DEPLOYMENT.md` match exact current `HEAD` Git blob bytes: migrations 001–008, candidates 009–012, and gateway `gateway.ts` / `index.ts`. This verifies repository source identity only; it proves neither deployed schema equivalence nor CLI history alignment.

## Private configuration availability

The approved private file `C:/Users/Uzair M.Umair/AppData/Local/Temp/opencode/phase3b-http-private.json` exists. Its `origin` matches the authorized project. Only property names and presence were inspected for reporting; no credentials, tokens, email addresses or private fixture values were emitted.

Its top-level key names are `origin`, `accounts`, `expiryCandidate`, `fixture`, `golden`, `storageDiagnostics`, `expansion`, and `contention`. A recursive property-name inspection found no public API key field. Thus **this file does not supply `CLOUD_HTTP_KEY` to the lead**. It contains private account/session fixture state and must stay outside Git.

The process environment initially had none of `CLOUD_HTTP_URL`, `CLOUD_HTTP_KEY`, `CLOUD_HTTP_PRIVATE_STATE`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, or `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. On the subsequent authorized dashboard pass, its **existing public publishable key** was transferred directly to ignored `.env.local`, without emitting its value or accessing/revealing a secret key. A one-use loopback receiver wrote the file with create-new semantics and exited. `git check-ignore .env.local` confirms exclusion. File read-back verified the exact project URL and public key shape using booleans only.

The file now exists and contains these variable names only: `EXPO_PUBLIC_CLOUD_ENABLED`, `EXPO_PUBLIC_CLOUD_ALLOW_HOSTED`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and `EXPO_PUBLIC_CLOUD_EMAIL_CODES_ENABLED`. Cloud/account public configuration is enabled for the authorized project; email-code UX remains disabled. No callback variables, bearer/session tokens, service-role keys or server secrets were placed in that file. The lead can read the publishable key privately from this ignored file for the HTTP harness; do not print it or copy it into documentation/commits. No Auth, Storage or gateway HTTP requests were sent by this task.

## Actual local verification

| Check | Actual result |
| --- | --- |
| Gateway handler, `node --test scripts/tests/private-attachment-gateway.check.mjs` | **36 passed, 0 failed, 0 skipped** |
| Complete fresh 001–012 schema, `check-cloud-phase3c.ps1` | **13 SQL suites passed twice**, 26 successful suite executions |
| Historical committed 001–003 fixture upgraded through 012, `check-cloud-upgrade.ps1 -Phase3C` | **13 SQL suites passed**, plus original financial row/field/count preservation, committed retry, cash attribution, exact stock/cash, new bank transfer and balanced trial balance |
| Lint, `npm run lint` | Failed at the time checked: two `import/no-unresolved` errors for `@/services/accountCoordinator` in `AccountAuthScreen.tsx` and `VerifyEmailScreen.tsx` |
| TypeScript, `npm run typecheck` | Failed at the time checked: missing `expo-web-browser` in `src/cloud/runtime.ts` and `@/services/accountCoordinator` in `AccountAuthScreen.tsx` |

Lint/typecheck were sampled during parallel application work. Those files are outside this task's ownership; the lead should rerun after integration. The gateway runner emitted Node's `MODULE_TYPELESS_PACKAGE_JSON` warning; it did not cause a test failure. Native SQL and stubbed handler results do not verify hosted Auth, Edge Functions, Storage HTTP, recovery or revocation acceptance.

## Local runtime and retained fixtures

The approved PostgreSQL 17.12 runtime at `Temp/opencode/phase3a-pg17-a85c46b3d8ff` initially returned no response on loopback port 55432. One bounded `pg_ctl start` attempt timed out after reporting another server might be running. Its new `phase3e-postgres.log` shows the server entered crash recovery/data-directory fsync. No PID file was removed, no process was killed, and no original database was reset. Recovery may continue independently; this task did not wait or retry that runtime.

A separate synthetic cluster was initialized using the existing approved PostgreSQL binaries/password file, SCRAM authentication and loopback port **55441**. It is retained and left running for lead inspection at:

`C:/Users/Uzair M.Umair/AppData/Local/Temp/opencode/phase3e-pg-095ed533c2e0`

The successful test databases are:

- `tradebase_test_3c_e4be8e7ca57e_1`
- `tradebase_test_3c_e4be8e7ca57e_2`
- `tradebase_test_upgrade_68c86a982d18`

The initial full-schema attempt also retained `tradebase_test_3c_c5a8a6c0bbee_1`. It failed during bootstrap with duplicate `pg_authid_rolname_index` because the fresh-cluster full-schema and upgrade runners were launched concurrently and both attempted to create shared roles. The upgrade completed successfully; rerunning the full-schema runner sequentially in new databases resolved the collision. This was a harness scheduling failure, not a migration acceptance failure. Bootstrap runners sharing a cluster must run sequentially.

Historical upgrade output is retained at `C:/Users/Uzair M.Umair/AppData/Local/Temp/opencode/phase3e-upgrade.log`. Runtime location is also recorded privately in `Temp/opencode/phase3e-runtime-path.txt`. Existing database fixtures were preserved; no cleanup/drop/reset was performed.

## Current app validation and Firebase follow-up — December 7, 2026

The Firebase project now has a registered **TradeBase Web** app. Firebase Email/Password and Google sign-in were observed enabled in Firebase Authentication. The public web app configuration is in ignored `.env.local`; no Firebase Admin/service credential or user token was added to the client or Git. This is Firebase configuration only: Supabase Google remains disabled per the earlier live check, and the app still uses its existing Supabase Auth client.

The Expo SDK 58 production web export completed. Current local checks pass: **407 Jest tests across 34 suites**, `npm run typecheck`, and `npm run lint`. An oversized web SQLite filename was shortened using a compact account-scoped digest while native filenames were preserved. The rebuilt configured browser acceptance passed synthetic-account A/B password sign-in and membership-list requests, logout, signed-out route protection, and reload-to-sign-in; the browser reported zero JavaScript errors. See [the UI acceptance log](PHASE3E_UI_ACCEPTANCE.md#configured-production-web-follow-up--december-7-2026). No email was sent and no hosted mutation was made by this follow-up.

Firebase cannot be switched into the existing Supabase data path as a client-only change. Supabase's Firebase integration uses the Firebase UID as `sub` and requires text-based identity comparisons; `auth.uid()` casts it to UUID. TradeBase's deployed ownership, audit, RLS, RPC and attachment contracts use UUID identity and several `auth.users` references. A trusted identity mapping, Firebase role-claim provisioning, and additive backend changes are required before enabling Firebase-backed business access. Existing Supabase users must not be merged based only on matching email. See [Firebase integration status and safety gates](FIREBASE_AUTH_SETUP.md).
