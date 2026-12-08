# Authentication and multi-business delivery status

December 8, 2026. This A–M matrix separates implementation, live acceptance and
remaining release work. A passing local or mocked check does not prove a hosted
workflow or native device behavior.

| Item | Delivery area | Status and evidence |
| --- | --- | --- |
| A | Firebase-only authentication | Implemented. Runtime fails closed without configuration; no Supabase login fallback. |
| B | Immediate signup and password login | Passed live with unverified accounts. No automatic verification request or verification gate in the corrected build. |
| C | Canonical UUID and legacy ownership | Automatic provisioning passed live; project/UID mapping, reserved UUID retries, protected linking and removed-provider rejection pass handler/SQL tests. Existing ownership is never inferred from email. No live legacy-link migration is claimed. |
| D | Google sign-in | Official web SDK popup implemented. Real return iframe/cancellation and synthetic successful return pass browser checks. Actual Google account-selection/consent-to-dashboard and native Google remain unverified. |
| E | Hosted password recovery | Firebase email action and hosted reset instructions implemented. UI/service coverage passes. Delivery and reset remain blocked on explicit recipient/inbox authorization; no recovery email sent. |
| F | Restoration, cancellation and logout | Passed live on web, including restored account/membership, persisted credential deletion and signed-out financial deep links. Race/cancellation tests pass. Native-device proof remains open. |
| G | Durable business creation | Real cloud RPC ownership and local initialization passed live. Retry/canonical initialization tests pass. Cloud-only historical businesses require reviewed restore/sync before financial access. |
| H | Business switching | Two live businesses keep separate local records; switching back restores the first expense. One account-scoped SQLite file contains business-scoped rows. |
| I | Account isolation and RLS | Independent Firebase accounts receive distinct UUIDs. Live hosted RLS returns zero first-account businesses to the second account; local workspace access is denied. Production SQLite/storage and stale-epoch tests pass. |
| J | Financial preservation | All 463 application tests pass, including actual production SQLite golden results and reopen isolation. All 14 PostgreSQL suites pass in a fresh isolated database. Live UI acceptance posts one PKR 15 local expense; the complete golden fixture is service-level acceptance. |
| K | Offline, legacy and backup protections | Existing workspaces remain protected; account envelope/backup isolation and offline policy tests pass. Installed-device offline unlock, native encryption behavior and broader recovery acceptance remain release gates. PowerSync is inactive. |
| L | Mobile UI, Urdu and evidence | Actual 320px/390px auth/recovery screenshots, Urdu login, business creation, dashboard, expense and switching screenshots captured. Full screen-reader/native/RTL acceptance remains open. |
| M | Deployment and review delivery | Reviewed Firebase bridge deployed through Chrome on existing Free Supabase project. TypeScript/lint/export, handler/header/gateway tests and hosted negative checks pass. Implementation commit `b0b4934` pushed; [draft PR #4](https://github.com/UzairUmair/TradeBase/pull/4) targets the UX branch. Hosted 009–012/gateway and migration-version reconciliation remain separate gates. |

The production SQLite golden fixture gives exact PKR balances: stock 92, valuation
73,600, net sales 9,600, COGS 6,400, gross profit 3,200, expenses 1,500, net profit
1,700, cash 88,100, receivables 0, payables 60,000, assets 161,700, liabilities
60,000 and equity 101,700.

See [current checkpoint](CURRENT_CHECKPOINT.md), [live UI acceptance](PHASE3E_UI_ACCEPTANCE.md)
and [cloud reconciliation](PHASE3E_CLOUD_STATUS.md). The stale-server email incident
is preserved in the evidence; corrected-build runs made zero email-action requests.
