# Cloud recovery production checkpoint

17 December 2026 · feature/cloud-recovery-live · expense and hosted ledger checkpoint following 820c5d4.

## 18 December deployment and release checkpoint

- Deployed the ordered billing recovery, receipt, API, V2, replay and preview SQL chain in one transaction on production Neon. The prechange recovery point was 2026-12-18 13:21:55 UTC at WAL `0/46C0148`. The transaction committed at 13:21:58 UTC. Verify the deployed replay wrapper definition hash `34e78f52c7af3b9cddf4d393a2aa5eb4`. The Worker runtime cannot read device keys or call the old wrapper without possession.
- Deployed Worker version `303624d0-cea2-456a-9c25-66ffe5343ccb` to 100 percent. Verified HTTP 200 health. Version `78db5876-b591-496a-a1cd-73df634a79c1` is the prior Worker rollback version. Billing replacement V2 remains explicitly disabled in Worker configuration.
- The native PostgreSQL test expired the original bearer after dropping a committed response. The same installation recovered the exact receipt with a renewed session and a wrong possession key was denied. Proof enrollment commits with the transfer. SecureStore retains the key outside the SQLite intent.
- The hosted synthetic run repeated the handoff using the actual restricted Neon runtime login and genuine Firebase sessions. It verified proof rejection, receipt replay after a new login, old-device reservation denial, and one confirmed new invoice at the recovered range start. The public billing route stayed closed during the test.
- Published snapshots now stage download intents for verified private attachments in the same transaction. Recovery keeps the file out of the local attachment table until the existing adapter verifies bytes after persistence. The scheduler runs those downloads for the current authorized account. The hosted fixture recovered an attachment intent and separately verified owner byte access and foreign account denial. Automatic uploads and Android attachment presentation still need release acceptance.
- Build 16 integration testing depends on completing Expo device sign-in and verifying its Android signing identity. General rollout is still gated on Android acceptance, safe stale-snapshot refresh, and recovery coverage for historical records described below.

## Recovery coverage

The complete-workspace projection is fail-closed. Incomplete snapshots retain their valid cloud history when the application can display it. A business that passes the projection and identity checks gets a durable publication marker while the financial write gate stays in place. The authenticated owner can then request billing replacement from My Businesses. Exported claims are not used as authority. The verified transfer receipt supplies both ranges.

| Record family | Current recovery and limits |
| --- | --- |
| Business and membership | Verified membership, original business UUID and profile fields. Archived and unauthorized businesses are excluded from opening. |
| Business settings and invoice design | Supported business profile, tax, default payment, warehouse and document preferences project from storage. The default invoice design uses the existing authenticated settings endpoint. Per-document design overrides need separate coverage. |
| Business logo and product photos | R2 remains private. Full image and file recovery through normal screens still needs metadata and byte verification. A URI in a snapshot does not establish file recovery. |
| Customers, suppliers, categories, units, product and service catalog, variants and godowns | Supported canonical rows project with their original IDs and relationships. Unsupported archived units and variants or historical rows with missing evidence require reconciliation. |
| Stock | Stock movements, valuation and balances for supported invoices and purchases are checked against their lines and journals. Independent opening stock, stock adjustments, counts and warehouse transfers require equivalent projection coverage. |
| Invoices and purchase bills | Supported posted sales and purchases retain IDs, lines, document numbers, currency and stored terms. Unsupported corrections and missing terms can prevent normal workspace publication. |
| Payments and allocations | Supported customer receipts and supplier payments retain IDs, tender, allocations and their linked journals. Historical refunds, settlements and other excluded creation paths need parity verification before claiming full recovery. |
| Cash accounts, capital and accounting periods | Supported account types and defaults, owner contributions and withdrawals and supported closed periods project from authoritative rows. Opening balances and account transfers still need complete projection. |
| Expenses | New supported expenses preserve the original ID mapping, expense number, title, category, financial account, payee, description and amount. Projection verifies both journal lines. Historical expenses without the new authoritative fields still block publication and require reconciliation. Expense reversals remain outside this projection. |
| Journals and corrections | Supported trade, payment and capital journals are checked before publication. Historical cancellations and sales returns have dedicated server workflows. Their financial corrections still need full projection and reconciliation coverage. |
| Numbering and billing | Original posted invoice and purchase numbers are preserved. The V2 receipt applies new ranges and authority atomically. Session rotation after the server commits, old-phone release, and stale snapshot refresh still need installed-app acceptance. |
| Drafts and estimates | Complete cloud contract and recovery remain unverified. |
| Finalized PDFs, purchase documents, scans and expense attachments | Private R2 upload and retrieval gateway has synthetic tests. Metadata hydration and original file retrieval through the installed app remain unverified. |

## Hosted observations

- Neon project muddy-silence-62513061, branch production, database tradebase_live, PostgreSQL 18.7. Catalog inspection found the recovery snapshot wrapper. The journal-completion, financial-terms and expense-recovery migrations below are live. The new billing replacement and owner-preview wrappers are also present as described above.
- At the 17 December checkpoint, the selected account reported the previous Worker version serving 100% of traffic. Automatic device enrollment has value true with a 1970 provisioning cutoff. The V2 billing switch was absent. This verifies deployment configuration. It does not establish end-to-end ordinary-user acceptance.
- Two independent pre-existing Firebase QA accounts signed in, exchanged Worker sessions, listed memberships and fetched their own correctly scoped snapshots from that deployment. Both cross-account snapshot requests returned 403 and exposed zero rows. Missing and invalid Firebase bearer probes returned 401. A subsequent test used the same two independently authenticated QA accounts to create separate businesses, replay each creation, and verify automatic enrollment eligibility. Android offline upload was outside this smoke.
- Cloudflare returned one Worker in the target account. Only tradebase-pilot binds TRADEBASE_FILES to tradebase-pilot-files. The managed public domain is disabled and no custom domain is registered. The earlier businesses contained no eligible fixture attachment. The new hosted golden test exercised a separate synthetic attachment, with results below. Direct S3 credential inventories were outside this inspection.
- The original PKR 16,000 invoice is unconfirmed. The earlier same-amount test used a synthetic fixture. The available Android emulator does not identify the original phone or its account, business, operation and document evidence. No record was recreated, and no phone data was reset.

## Applied Neon SQL

| Source | UTC commit | Prechange WAL |
| --- | --- | --- |
| `api/neon/journal-completion.sql` | 2026-12-17 09:54:33 | `0/43EBDE8` |
| `api/neon/financial-terms.sql` | 2026-12-17 09:57:27 | `0/43ED418` |
| `api/neon/expense-recovery.sql` | 2026-12-17 10:01:25 | `0/4439AC8` |

Production branch had six hours of Neon history retention at deployment. Captured each UTC recovery point and WAL position. Each apply verified the expected live definition hashes and used a bounded lock timeout. The postconditions checked restricted runtime access and the new column definitions. The migrations leave existing document data and immutable receipts in place. The expense wire shape is enabled only in builds explicitly targeting the migrated backend via `EXPO_PUBLIC_TRADEBASE_RECOVERY_FIELDS_V1`. Retain the additive fields when applying forward corrections so later records keep their authoritative history.

## Hosted golden financial fixture

A synthetic business originated from an actual Firebase login and the deployed Cloudflare Worker. The test used the application's posting services, durable SQLite outbox, production adapter and hosted Neon receipts. The owner contribution, credit purchase, credit sale, incoming payment, supplier payment and expense each returned the original receipt on an identical retry. A second session recovered the snapshot into a separate SQLite installation and published the gated normal workspace. Reports matched the original workspace and expected PKR totals. Sales 12,000, cost of goods sold 8,000, operating expense 1,500, profit 2,500, cash 90,500, inventory 72,000, assets 162,500, liabilities 60,000 and equity 102,500. Stock was 90 units. Recovery retained the original invoice and expense numbers and created zero outbox entries. This exercised native SQLite with Node test bindings.

## Hosted private file verification

The fixture reserved an attachment using the server-provided object key, uploaded the bytes to R2, received HTTP 409 on replay, and finalized it. A new Firebase-authenticated Worker session for the owner downloaded the same bytes with the matching SHA-256. A different Firebase QA account received HTTP 403. This covers the hosted gateway and its private-file authorization. The Android app still needs automatic attachment metadata hydration and download integration after recovery.

The [opt-in harness](../scripts/hosted-recovery-golden.jest.cjs) uses application posting and SQLite services with native adapters for the test process. It creates a new synthetic business and attachment on the existing Worker. Set `TRADEBASE_RUN_HOSTED_GOLDEN=1`, `TRADEBASE_HOSTED_QA_CONFIG` to an absolute Firebase app config path, and `TRADEBASE_HOSTED_QA_OWNER` and `TRADEBASE_HOSTED_QA_FOREIGN` to two absolute dedicated fixture paths. Each fixture contains the dedicated QA email, password and canonical account ID. Keep these outside Git and logs. For the optional restricted Neon billing smoke, supply the existing runtime connection through `TRADEBASE_HOSTED_QA_BILLING_DATABASE` in a protected process environment. The harness accepts only the existing runtime role and database for this step. Run this from the repository root in test mode.

```powershell
$env:NODE_ENV = 'test'
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath scripts/hosted-recovery-golden.jest.cjs --testRegex 'hosted-recovery-golden\.jest\.cjs$' --config package.json
```

## Verification boundary

- Application Jest passed 718 tests in 60 suites, including atomic publication rollback, normal workspace opening with posting blocked, and resuming history from the saved page. Worker tests passed 16 cases. Six SQLite schema tests, TypeScript, Expo lint, web export, Wrangler dry run and Git whitespace checks passed.
- Isolated billing SQL V1 and V2 and both private attachment gateway passes succeeded. The native PostgreSQL 17 test used the same owner preview and confirmation call as the app, lost a replacement response, reopened SQLite, retried the original intent, then confirmed a new payment and invoice. Separate native concurrency proved one competing stock write and one result for duplicate operation delivery.
- The package installed on the available QA emulator is app.tradebase.mobile 0.1.0 (15) with read-only cloud recovery. The existing APK's SHA-256 is b100891f37b458e350849e75cf5d41e59aca154f3c7ec1962a29dc9aaa3222a9. See the [Build 15 record](evidence/build15/README.md) for its signer and deployed source at that checkpoint.
- Two-device Android recovery, a signed integration APK and a combined Claude Code APK remain open. EAS CLI reported that the Windows session is signed out. Build 15 remains the verified Android artifact. The preview-cloud candidate uses version code 16 and the migrated recovery fields. A matching EAS signing identity must be verified before initiating the build.

Release decision is NO-GO. The hosted golden fixture passes for newly recorded supported operations. Billing replacement now supports an installation-bound retry after session rotation. A stale published snapshot still needs a safe refresh implementation. Remaining record families include stock adjustments and transfers, corrections and returns, legacy history reconciliation, and on-device attachment hydration. Rehearse the resulting migration chain, establish a production recovery point and verify existing APK compatibility before enabling V2 on the existing Worker. Repeat the workflow using two authorized Firebase QA accounts and two Android installations, including offline numbering and private file denial across accounts.
