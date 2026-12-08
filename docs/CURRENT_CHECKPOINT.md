# Current development checkpoint

Updated December 8, 2026. Continue on `feature/account-multi-business`, based on UX
head `bd0180f1c33568a9b99ba01d36159c37e8c7b465`. Preserve the existing stacked draft
PRs #1/#2/#3; no merge, default-branch push, reset or destructive cleanup is authorized.

Firebase is now the sole active interactive provider. Missing config fails closed.
Ordinary signup/login/restoration accepts unverified email, sends no automatic
verification email and never presents verification/manual-link/callback-paste gates.
The real verification flag is preserved. Protected legacy linking requires verified
email and recent proof of both identities; no email-based ownership lookup exists.
Supabase remains the UUID/RLS financial backend, SQLite holds local workspaces, and
PowerSync remains inactive. Cloud metadata does not hydrate historical financial
data on a new device.

The connected Chrome Supabase dashboard was used to deploy the reviewed
`firebase-session` update to existing Free project `rkwkthhdjbxkmypsvbic`. Bundle
SHA-256: `6f990b438d1d51ed5babb4c5f3adad72da1e8b16fd44c24b3c7bdfec7c60d61e`.
Firebase project stays `tradebase-5a52c`; no paid resources were enabled.
Hosted catalog markers show Firebase identity/revocation functions and a migration
history schema; gateway/009–012 markers remain absent and zero public tables lack
RLS. Do not blindly replay migration history or claim gateway deployment.
The live history has exactly `20261207150513 firebase_identity_bridge` and
`20261207152128 firebase_session_revocation`; reconcile these dashboard-generated
versions with local `202612070013`/`202612070014` before a CLI push.

Actual live evidence: fresh unverified Firebase signup and password login → stable
canonical UUID → My Businesses → durable cloud business → rendered local dashboard
→ PKR 15 SQLite expense. Also passed reload restoration, second business isolation,
switch-back expense persistence, logout and signed-out deep links. An independent
Firebase account receives a different UUID, sees none of the first account's
businesses through hosted RLS and cannot open its SQLite workspace. Twelve final
browser checks passed with zero JavaScript errors and zero email requests. See
`docs/evidence/phase3e/verification-free/signup-report.json` and `live-report.json`.

Email incident: the first live run reached a stale Metro bundle and made one
unintended verification-email request to a synthetic address. It remains recorded
in `stale-server-report.json`. Metro was stopped and replaced with the current
export. The live runner now aborts all email-action requests; all corrected-build
runs made zero requests. Firebase recovery still needs a specifically authorized
recipient and inbox workflow; do not send test emails to resolve that gate.

Validation: 463 application tests / 37 suites; TypeScript; Expo lint; production web
export; 24 bridge/header checks; 36 gateway handler checks; six hosted bridge
negative/preflight checks; six synthetic Google browser checks with the real return
iframe. All pass. All 14 SQL suites with migrations 001–014 passed in isolated retained
database `tradebase_test_firebase_482872fd307d`; the retained local cluster restarted
on port 5432 (its former launch used 55441).

The production SQLite golden fixture passes reopen/account isolation and exact PKR
balances: stock 92, inventory 73,600, net sales 9,600, COGS 6,400, gross profit 3,200,
expenses 1,500, net profit 1,700, cash 88,100, receivables 0, payables 60,000, assets
161,700, liabilities 60,000 and equity 101,700. Browser expense acceptance is separate
and must not be described as the complete golden fixture's UI acceptance.

Preview: `http://localhost:8081` serves the current production export. Restart with
`npm run export:web`, then `node scripts/serve-web.mjs 8081` after stopping only the
existing TradeBase listener. Development: `npm start -- --port 8081`; omit `CI=1`
when editing because Metro otherwise disables reloads. Auth documents permit the
Firebase popup/iframe; full navigation to isolated `/businesses` precedes SQLite.
Ignored `.env.local` contains public config only; private fixtures stay in the
approved `Temp/opencode` directory outside Git.

Remaining gates: actual Google selection/consent-to-dashboard; specifically
authorized Firebase recovery delivery/reset; native Google/platform/device/offline
acceptance; hosted 009–012/history/gateway reconciliation and HTTP acceptance.
Native offline policy has unit/service coverage but no device proof. Encrypted
backup and protected legacy workspace policies retain their existing limitations.
No real financial history upload, billing change, signing-key rotation, database
replacement, restricted-role activation or native release was performed.

Published implementation commit `b0b4934` to `origin/feature/account-multi-business`.
Separate authentication [draft PR #4](https://github.com/UzairUmair/TradeBase/pull/4)
targets `feature/beginner-ux-v2`. Existing PRs #1/#2/#3 remain open drafts and unmerged.
The PR describes the current behavior, live versus synthetic evidence, outstanding
release gates, hosted migration history and stale-server email incident. This
checkpoint/publication receipt follows in a separate documentation commit.
Full prospective tracked-file Gitleaks 8.30.1 scan passed with zero leaks; only the
two exact deliberately unsigned role-test JWT fixture lines have inline allowances.
The post-review client test rerun passed 77 tests, plus TypeScript, lint and whitespace
checks. See `docs/PHASE3E_DELIVERY_STATUS.md` for the A–M delivery matrix and
`docs/evidence/phase3e/verification-free/validation-receipt.json` for check counts.
