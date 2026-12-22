# Cloud recovery production checkpoint

17 December 2026 · feature/cloud-recovery-live · expense and hosted ledger checkpoint following 820c5d4.

## Build 17 recovery acceptance

- The [signed Build 17 APK](https://expo.dev/accounts/uzairumair/projects/tradebase/builds/d68f4a24-076e-4736-abda-e30768151dda) uses source `694bb00`, package `app.tradebase.mobile`, version `0.1.0` code `17`. It is 113,407,759 bytes. APK SHA-256 is `aefc2644ca4b2f701fe52b82d54a3b91e71c7f4654599eef04569df30b7f881a`. Verified the same certificate as Build 16 and an in-place Android upgrade on the recovery QA emulator.
- Cleared TradeBase app data on the QA emulator. The same Firebase QA account restored its synthetic business into the normal workspace. In **Images and attachments**, the private R2 PDF appeared automatically. After disabling the network and verifying no default network, **Open or save** handed the recovered PDF to the Android share chooser.
- After sign-out and sign-in, Android displayed an account setup error. A cold restart recovered the signed-in account. The recovered business then prompted for billing transfer, which moved its writer from generation 1 to 2. With no active network, Android posted `INV-000130` for PKR 1,200 against the restored customer and product. Neon had no matching row before reconnect and one invoice and one confirmation receipt after reconnect. A cold restart preserved those counts. The original `INV-000001` remained present.
- Hosted synthetic recovery independently checks original financial amounts, document numbers, stock balances and the stored expense details. A second Firebase session received HTTP 403 on the previous snapshot and 200 after renewal with the same record set. The private R2 PDF passed byte-for-byte verification using the app download runner and file-backed SQLite before its metadata became available.
- All 718 application tests passed. TypeScript, Expo lint, web export, six SQLite schema checks, isolated PostgreSQL replacement and Git whitespace checks passed.
- Snapshot renewal currently covers an unchanged published workspace. When cloud records have changed, billing transfer stays gated while the saved workspace remains available. Full reconciliation of changed snapshots and unsupported historical families remains open.

## Android Build 16 billing acceptance and rollout

- On the dedicated API 36 receiver, installed signed Build 16 and cleared only TradeBase app data. Signed in with the same Firebase QA account that owned the hosted fixture. The original business opened as a normal workspace without importing a backup. The restored customer and product were available for selection in a new invoice.
- Confirmed billing transfer on Android with the Worker restricted to the synthetic pilot. Neon advanced writer generation 2 → 3 and issued the invoice range starting at `INV-000258`. The server still showed four documents before reconnect. Android displayed `INV-000258` for PKR 1,200 after saving with airplane mode on and no default network.
- After reconnect, Neon showed five documents, one `INV-000258` and one matching generation-3 operation receipt. A second offline cycle, cold app restart and reconnect left the row and receipt counts unchanged. Original invoice numbers `INV-000001` and `INV-000130` each remained present once.
- Promoted Worker version `d359efc2-f88b-421f-925e-b2606d71f717` to production with billing replacement V2 enabled and the temporary business scope removed. Health returned HTTP 200. A different eligible QA business returned 200 for its authenticated owner, 403 for a foreign Firebase account and 401 without a bearer. Scoped version `4c39a219-4b32-4e7d-9e78-a188a5c776b0` is the immediate rollback.
- The two older synthetic recovery-error fixtures were registration stubs. Neon recorded generation zero, no writer, no initialization receipt, two profile or membership feed rows and zero financial documents for each. No missing historical records or numbering authority were fabricated. The client source now offers **Open business** when a workspace is published while Cloud History is open. Installed Build 16 already opens the recovered workspace through **My businesses**.
- Signed Android package `app.tradebase.mobile` version `0.1.0` code `16`, 113,396,123 bytes. APK SHA-256 `6901d7dd58c4a100c2c7efc93b4c7a3390c0af61b3be7ee4e01cc37d96361f95`. Signing certificate SHA-256 `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`, matching Build 15. The [EAS job](https://expo.dev/accounts/uzairumair/projects/tradebase/builds/57fad953-0b68-4925-aea0-7c9c3c4baffe) built source `68ee104`.
- Release covers businesses with complete supported cloud projection, a current snapshot and verified numbering. Older incomplete workspaces still need authoritative reconciliation. The Android candidate and hosted checks used synthetic accounts.

## 18 December deployment and release checkpoint

- Deployed the ordered billing recovery, receipt, API, V2, replay and preview SQL chain in one transaction on production Neon. The prechange recovery point was 2026-12-18 13:21:55 UTC at WAL `0/46C0148`. The transaction committed at 13:21:58 UTC. Verify the deployed replay wrapper definition hash `34e78f52c7af3b9cddf4d393a2aa5eb4`. The Worker runtime cannot read device keys or call the old wrapper without possession.
- Deployed Worker version `303624d0-cea2-456a-9c25-66ffe5343ccb` to 100 percent. Verified HTTP 200 health. Version `78db5876-b591-496a-a1cd-73df634a79c1` is the prior Worker rollback version. Billing replacement V2 remains explicitly disabled in Worker configuration.
- The native PostgreSQL test expired the original bearer after dropping a committed response. The same installation recovered the exact receipt with a renewed session and a wrong possession key was denied. Proof enrollment commits with the transfer. SecureStore retains the key outside the SQLite intent.
- The hosted synthetic run repeated the handoff using the actual restricted Neon runtime login and genuine Firebase sessions. It verified proof rejection, receipt replay after a new login, old-device reservation denial, and one confirmed new invoice at the recovered range start. The public billing route stayed closed during the test.
- Published snapshots now stage download intents for verified private attachments in the same transaction. Recovery keeps the file out of the local attachment table until the existing adapter verifies bytes after persistence. The scheduler runs those downloads for the current authorized account. The hosted fixture recovered an attachment intent and separately verified owner byte access and foreign account denial. Automatic uploads and Android attachment presentation still need release acceptance.
- Expo authorization completed. The [Build 16 EAS job](https://expo.dev/accounts/uzairumair/projects/tradebase/builds/57fad953-0b68-4925-aea0-7c9c3c4baffe) uses source `68ee104`, the `preview-cloud` profile, and the same signing key as Build 15. General rollout is still gated on Android acceptance, safe stale-snapshot refresh, and recovery coverage for historical records described below.

## Recovery coverage

The complete-workspace projection is fail-closed. Incomplete snapshots retain their valid cloud history when the application can display it. A business that passes the projection and identity checks gets a durable publication marker while the financial write gate stays in place. The authenticated owner can then request billing replacement from My Businesses. Exported claims are not used as authority. The verified transfer receipt supplies both ranges.

| Record family | Current recovery and limits |
| --- | --- |
| Business and membership | Verified membership, original business UUID and profile fields. Archived and unauthorized businesses are excluded from opening. |
| Business settings and invoice design | Supported business profile, tax, default payment, warehouse and document preferences project from storage. The default invoice design uses the existing authenticated settings endpoint. Per-document design overrides need separate coverage. |
| Business logo and product photos | R2 remains private. Full image and file recovery through normal screens still needs metadata and byte verification. A URI in a snapshot does not establish file recovery. |
| Customers, suppliers, categories, units, product and service catalog, variants and godowns | Supported canonical rows project with their original IDs and relationships. Unsupported archived units and variants or historical rows with missing evidence require reconciliation. |
| Stock | Stock movements, valuation and balances for supported invoices and purchases are checked against their lines and journals. Build 18 validates standalone opening stock, adjustments, counts and paired warehouse transfers when the original cloud operation is present. The hosted fixture verified adjustments, counts and transfers. |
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

The fixture reserved an attachment using the server-provided object key, uploaded the bytes to R2, received HTTP 409 on replay, and finalized it. A new Firebase-authenticated Worker session for the owner downloaded the same bytes with the matching SHA-256. A different Firebase QA account received HTTP 403. The recovered workspace staged its download intent. Android verification still needs to confirm that the scheduler downloads the file and the app opens it from local storage.

The [opt-in harness](../scripts/hosted-recovery-golden.jest.cjs) uses application posting and SQLite services with native adapters for the test process. It creates a new synthetic business and attachment on the existing Worker. Set `TRADEBASE_RUN_HOSTED_GOLDEN=1`, `TRADEBASE_HOSTED_QA_CONFIG` to an absolute Firebase app config path, and `TRADEBASE_HOSTED_QA_OWNER` and `TRADEBASE_HOSTED_QA_FOREIGN` to two absolute dedicated fixture paths. Each fixture contains the dedicated QA email, password and canonical account ID. Keep these outside Git and logs. For the optional restricted Neon billing smoke, supply the existing runtime connection through `TRADEBASE_HOSTED_QA_BILLING_DATABASE` in a protected process environment. The harness accepts only the existing runtime role and database for this step. Run this from the repository root in test mode.

```powershell
$env:NODE_ENV = 'test'
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath scripts/hosted-recovery-golden.jest.cjs --testRegex 'hosted-recovery-golden\.jest\.cjs$' --config package.json
```

## Verification boundary

- Application Jest passed 718 tests in 60 suites, including atomic publication rollback, normal workspace opening with posting blocked, and resuming history from the saved page. Worker tests passed 16 cases. Six SQLite schema tests, TypeScript, Expo lint, web export, Wrangler dry run and Git whitespace checks passed.
- Isolated billing SQL V1 and V2 and both private attachment gateway passes succeeded. The native PostgreSQL 17 test used the same owner preview and confirmation call as the app, lost a replacement response, reopened SQLite, retried the original intent, then confirmed a new payment and invoice. Separate native concurrency proved one competing stock write and one result for duplicate operation delivery.
- The package installed on the available QA emulator is app.tradebase.mobile 0.1.0 (15) with read-only cloud recovery. The existing APK's SHA-256 is b100891f37b458e350849e75cf5d41e59aca154f3c7ec1962a29dc9aaa3222a9. See the [Build 15 record](evidence/build15/README.md) for its signer and deployed source at that checkpoint.
- Build 16 passed installed Android recovery and billing acceptance for the populated synthetic fixture. The `preview-cloud` candidate enables the migrated recovery fields.

Billing transfer is live for eligible, fully verified workspaces. Snapshot renewal now covers an unchanged workspace after session rotation or snapshot expiration. Remaining recovery work includes reconciliation when newer cloud records changed, writable restoration of corrections and returns, and historical rows with incomplete source evidence.

## Build 18 stock recovery and attachment delivery

The [Expo Build 18 job](https://expo.dev/accounts/uzairumair/projects/tradebase/builds/533b2246-ac29-4a35-ae62-3e1fc876fc33) uses source `4a34359`. Application Jest passed 721 tests, with 17 Worker tests, six SQLite schema checks, TypeScript, Expo lint and web export also passing.

The isolated PostgreSQL 17 test submitted stock adjustments, a warehouse transfer and an absolute stock count through the app's outbox. A separate SQLite installation restored both warehouse positions and values through the replacement snapshot reader. The hosted golden test repeated adjustment, transfer and count posting on Neon, retained the original invoice and expense numbers, published the normal workspace, and verified matching file bytes in R2. An unrelated Firebase account received HTTP 403 for the file.

The production stock snapshot change recorded the UTC recovery point 2026-12-19 13:32:24 and WAL `0/4FE5350`. The stock command gate was first scoped to a synthetic owner at 13:40:03 UTC, WAL `0/5069948`, then enabled for eligible writers at 13:41:54 UTC, WAL `0/511DC90`. Direct invocation of the internal gate remained revoked for the authenticated database role. The gate still requires a verified eligible billing device for financial writes. Stock recovery uses the operation already attached to each authorized snapshot row.

Returns and corrections are visible in Cloud History. A workspace with these entries still needs writable projection and journal validation. Older rows with missing source evidence also remain gated. Automatic upload applies to managed attachments with a captured upload intent and a confirmed parent on a verified billing device. Bytes held only on an old installation require that installation to upload or export them.

The signed Build 18 APK is available from [Expo](https://expo.dev/artifacts/eas/BUEqBtQ9SZIeUeE0g3Nk6nxWYjz-_BfyBzO-U7pF5-Y.apk). SHA-256 `d2cb64ec013be79d9296a7b85dda3d711f6932f92438f02c3b7b21635b585649`. It installed over Build 17 using the same signer. After clearing the dedicated Android QA installation, the same Firebase login restored the synthetic business to the normal workspace and displayed its existing PDF. Android transferred billing to generation 2. The Android file picker attached a second 596-byte synthetic PDF, which synced automatically. Neon recorded exactly one client-verified row for that filename. Build 18 has not yet repeated the second reset for the new PDF or the offline invoice reconnect verification completed on Build 17.

## Build 20 historical recovery

The [Build 20 job](https://expo.dev/accounts/uzairumair/projects/tradebase/builds/bc675c26-0156-471a-a370-d9d2494b1ab1) builds `185512a`. The independently signed Build 18 acceptance restored the automatically uploaded PDF after a second Android data clear. It posted cash invoice `INV-000258` offline and retained that number with exactly one Neon invoice, cash-sale operation, and device receipt after reconnect and another reconnect following a cold restart.

A synthetic production fixture for Build 20 posted a restocking invoice cancellation, a sales credit note and a legacy receipt without a stored tender. The Worker snapshot reconstructed the normal SQLite workspace with the original records, and the R2 test verified file bytes and denied the unrelated account. Return submission was scoped to the dedicated QA account and fixture business name while seeding this test. The original production posting rule was restored and its digest and database permissions were rechecked. Production billing transfer eligibility still requires verified workspace publication and the same writer validation.

Projection recognizes sale and purchase returns with complete original-line evidence and matching stock and journals. Invoice and purchase cancellations require a fully reversed journal and stock, with no live allocation. Sales returns and invoice cancellation passed hosted and isolated testing. Purchase return recovery and purchase cancellation lack their own end-to-end fixture. Refund and opening settlement histories and other correction types remain outside this acceptance. Payment amount, allocations and journal must pass the normal proof even when the older receipt shows that its tender was unrecorded.

### Build 20 installed Android acceptance

The [signed APK](https://expo.dev/artifacts/eas/CiOoA9wfo-u_GHhnlaRuiWZZscL8qEkFbCNH7WuFUeY.apk) is app.tradebase.mobile 0.1.0 (20), Expo source `185512a`, and SHA-256 `7552d33d3f491d2cbb725cdf006e6139e866fe6141c986673058aac1a052612f`. Its signer matches Build 18. The emulator's System UI displayed an unresponsive dialog during startup. After dismissing it, the same Firebase QA account signed in and recovered the earlier 596-byte uploaded PDF, which reached the Android share sheet offline. The combined fixture initially staged as Cloud History and published its full workspace after a later cold restart and sign-in.

Android recovered the original credit note SRN-000130 and cancelled invoice INV-000002, plus the legacy payment REC-000002 with its unrecorded-tender flag. Local recovery was ready after billing transfer to generation 2. The emulator had no active default network when it created INV-000131. Neon held zero rows for the new invoice and its operation and receipt before reconnect. It held one of each after reconnect and again after cold restart and a further reconnect. A separate restored business also retained one of each for INV-000386. Only the dedicated QA emulator and synthetic accounts and businesses were used.

Validation included 722 application tests, 17 Worker tests, six SQLite checks, both native PostgreSQL terms harness modes, TypeScript, Expo lint, web export and Git whitespace checks. The app package and source export were checked independently.

## Build 21 financial history recovery

The [Build 21 EAS job](https://expo.dev/accounts/uzairumair/projects/tradebase/builds/6ebeecc0-2f00-4acc-a454-0a5c8be379cb) uses source `b9dd2f9`. A disposable PostgreSQL instance posted and captured a purchase return, purchase cancellation, account refunds, opening receivable, opening supplier credit, a settlement and a noncash credit application. It also posted payment, expense and owner-capital reversals. Fresh SQLite projected their original IDs, trade states, payment history, stock balances and journal links. The application calculated the remaining opening balances as 225 and 140 minor units for the two synthetic parties. The isolated billing path then confirmed a new payment and invoice after recovery. Snapshots referencing the wrong opening or exceeding the opening balance were rejected.

The live source check found no existing purchase returns, opening settlement or refund records to exercise using a hosted account. The separate single-business hosted QA test used an actual Firebase session and the production Worker to restore a populated business with stock and a private attachment. The production posting allowlist and business records belonging to other users were not changed during these checks.

TypeScript, Expo lint, 724 app tests, 17 Worker tests, six SQLite checks, web export and source scans passed.

### Build 21 installed Android acceptance

The [signed APK](https://expo.dev/artifacts/eas/PAKs134eXSvg70oPokGQcamLBVNQdrnhg1c5oxFPuTI.apk) is app.tradebase.mobile 0.1.0 (21), SHA-256 `c3591bccdd1ed1ffbba94eff9055fec5eec8a0b5008cbb368a1dc196d6978d68`. The signing certificate matches Build 20. The APK installed over Build 20 on the dedicated recovery emulator. After clearing only that app installation, the same Firebase QA login opened the single restored business dashboard automatically. Android showed the restored business name, business dashboard and New invoice. No business selection or second sign-in was required. The Android fixture tests the production sign-in and automatic discovery and opening path. The purchase, settlement, refund and reversal types were tested on the separate historical PostgreSQL fixture, including billing transfer and a new confirmed posting.
