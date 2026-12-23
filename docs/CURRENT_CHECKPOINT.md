# Current development checkpoint

## Build 29 UI and recovery integration

On feature/cloud-recovery-live, 441467d merges aaf2325 and feature/ui-ux-qa-final f06362e. Resolved 11 conflicts, retaining cloud upload state, billing safeguards and the redesigned dashboard, account, commerce and settings screens. The only subsequent code change (23b9915) lets the numbering fixture follow the worker's multi-business batch continuation during setup. No hosted changes.

Local verification passed for typecheck, Expo lint, web export, 777 Jest tests across 69 suites, 17 Worker tests, 62 bridge, gateway and header tests, six SQLite checks and 41 PostgreSQL migration and regression checks. Isolated billing V1/V2, five SQL suites for financial terms, sessions, enrollment, files and template defaults, and synthetic backup and restore passed. The native sync harness passed all eight scenarios over two complementary runs, including restart, offline invoice numbering, replay and duplicate rejection. Git whitespace and secret marker checks passed.

Internal EAS APK a78e65aa-57b1-4f33-89ab-0b4a244f956a from 441467d, version code 29. Verified Android Debug signature and SHA-256 f20c74b5458e07d0ade81fe5e44bf747100cda4a8f4e29eacfcbc715b6cabf6c. Installed over Build 28 on a read-only QA emulator. A cached QA dashboard opened on upgrade. After clearing the temporary copy offline, checked signed-out startup, empty login and registration validation and a cold restart. No Google login, hosted recovery, live billing transfer or physical-device verification in this run. Next verify payment display references through a clean signed-in restore and repeat device transfer and offline invoice replay before public release.

## Repository organization after Build 28

Branch `feature/cloud-recovery-live`, based on f493cee. Backend checks now live in [api/scripts](../api/scripts/), with browser and provider checks in [scripts](../scripts/README.md). The [documentation index](README.md) groups the existing guides without changing their URLs. Keep local worktrees and test captures out of source discovery and build uploads.

Verified 761 Jest tests, 17 Worker tests, 24 Firebase bridge tests, six SQLite checks, isolated PostgreSQL billing fixtures V1 and V2, lint, typecheck and web export. No runtime changes or new APK. The next recovery task remains preserving payment display references across a clean restore.

## Build 28 payment matching and emulator recovery

On feature/cloud-recovery-live after 9a98598. Applied api/neon/payment-allocation.sql after recovery-session-continuity.sql with owner approval following isolated billing V1 and V2 passes. The new command matches one existing payment to one document, posts a separate noncash journal and returns replayable evidence. Migration 17 requeues only unsupported, unprepared matches with a posted local journal. Build 27 drained the blocked queue on upgrade. Build 28 also preserves the selected stock item and warehouse in the adjustment form.

EAS internal Android APK 63646c95-7e4f-4830-9f28-3b8f0f5b4b02, Android Debug certificate verified, SHA-256 a0f373d10aef0f54d22a5addcc6307d86bc4acb34d095b8e3b93b481b014c7ce. Two emulator app-data clears and Google logins reopened the synthetic workspace automatically. Checked cash and credit sales, cancellation, credit purchase, customer and supplier payment matches, balances, expense, owner changes, bank account, opening stock, adjustment, count and transfer. Warehouse values were PKR 60 and 16. Generation 4 reserved INV-000386. Created it without a network, confirmed absence on server before reconnect, then one invoice, cash-sale receipt, invoice journal, payment and allocation after reconnect and again after cold restart and clean recovery. Final cash PKR 55. Payment labels use server references after recovery. Device preferences reset to Simple.

761 Jest tests, typecheck, lint, web export, six SQLite checks, isolated PGlite V1/V2, clean SQLite projection and APK asset marker scan passed. No physical phone pass. Next work is preserving payment display references and testing additional commands in isolation before requesting any expansion of the hosted pilot. Sales returns, account transfers, opening settlements, periods and other corrections were outside this hosted test. Refund and purchase-return creation remain outside initial scope.

## Production recovery session continuity

Applied `api/neon/recovery-session-continuity.sql` to Neon production after isolated tests and owner approval. This follows stock-recovery.sql. The billing device can prove possession after logout deletes its old session. The current owner must authenticate with a newer live Worker session and the same Firebase identity, device key and active generation. The four-reader limit now counts unfinished downloads. Existing billing enrollment, receipt replay, stock projection and financial rows are unchanged.

Build 25 on a disposable Android API 36 emulator passed five consecutive clear, sign-in and automatic dashboard recoveries. The synthetic business transferred to generation 4 with invoice range starting at 386. Logout removed the device session. Signing in again rebound the original installation without another transfer. Created INV-000386 without a default network. After reconnect, cold restart and another clean login, Sales showed the original three invoices and INV-000386 exactly once. Two read-only checks returned one document, cash sale, matching receipt and journal. The previously blocked reader limit was exceeded with six completed QA readers. No physical-device retest of this server change.

Passed 758 Jest tests, typecheck, lint, web export, six SQLite schema tests and isolated PGlite 0.6.4 billing fixtures V1 and V2 including logout, rejected invalid proof, valid rebind and incomplete reader quota. Next task is to verify the pending queue on an original installation before any destructive reset. Server recovery cannot recreate local-only data. The feature branch contains the native checkpoint and this server change.

## Build 25 native cold restart

Source `ff8fc4c` on `feature/cloud-recovery-live`. [EAS build](https://expo.dev/accounts/uzairumair/projects/tradebase/builds/2d7c0577-f818-42db-a955-3fef571ffd33) and [signed preview-cloud APK](https://expo.dev/artifacts/eas/Z_Z43r5BTs5m_PX-kNHCCCtX77NhBYyxiNCuyJqI74E.apk). Package `app.tradebase.mobile`, version code 25, same signer as Build 24. SHA-256 `6247C511CEBC6744A7D72F026989BBDE3D6AB27C3C2979B78E89ACC8E00A26B6`.

Cold startup retries a temporary Worker-backed credential restore once and offers retry after an outage when offline unlock is unavailable. It opens the saved active business through the normal workspace checks after verifying membership. Archived and missing selections fall back to the picker. Passed 758 tests in 67 suites including two test-only cases added after build submission, typecheck, Expo lint, web export, six SQLite checks, both isolated PGlite billing API fixtures and Git whitespace checks. Scanned the source diff, web output and APK assets for common secret markers.

On a physical Xiaomi in an isolated Android profile, Build 24 stopped at My businesses on restart. Build 25 reopened the same QA business after upgrade and again after clearing QA app data, signing in and force-stopping. Billing transferred to generation 3. Its receipt reserved invoice numbers 258 through 321. With no default network the device issued INV-000258. Wi-Fi was restored. After reconnect and cold restart, Sales showed one matching invoice. A second clean Android emulator recovered the same business and one matching invoice. Repeated read-only Neon checks found one invoice, one cash-sale operation, one matching receipt and one journal.

The next physical QA data clear reached the four-live-reader cap and showed a generic connection error. Production follow-up should distinguish capacity errors, retry after expiry and address enrollment for existing local operations without bypassing number or receipt verification. Never clear a workspace with unconfirmed records.

## Build 24 Firebase connection retry

Android and other native Firebase clients retry a temporary password sign-in or account lookup failure once. Invalid credentials, rate limiting and account creation retain their existing behavior. Cancellation during the retry delay prevents a stale request. The original Build 23 network failure was intermittent and its root cause remains unconfirmed.

Passed 753 Jest tests across 67 suites, typecheck, Expo lint, web export, six SQLite checks and the synthetic billing recovery API fixtures on local PostgreSQL 17. Both transfer versions replayed the original response and the repeated invoice command retained its receipt and number. [Build 24 Android signing job](https://expo.dev/accounts/uzairumair/projects/tradebase/builds/f1c76021-2463-4509-810b-372d606fd073). [Signed Build 24 APK](https://expo.dev/artifacts/eas/kXFTr-lw2Wkvy9RksgJyhRqCsNY4C3FFKORfRVKnhOo.apk) matches the Build 23 signing certificate. SHA-256 is `8B12E0C7B74BC7FC9B2C0060BC8AFC52712C5547EA16959029E2D51B068F872F`. Source checkpoint `133116d`.

Two disposable Android API 36 emulator installations recovered the same single-business QA account after clearing app data and signing in. The first opened the dashboard on the first sign-in submission. Billing transferred to generation 2. With no default network, the writer issued INV-000130. After reconnect and cold restart, the writer requested sign-in again. After sign-in, Sales returned one matching row. A separate clean installation restored one matching invoice. A read-only Neon check found one financial document, one parent cash-sale operation, one sync receipt with matching document number and one invoice journal. A further offline and online cycle preserved the same counts. Physical phone verification remains pending because ADB listed only the two emulators. The next check is the same flow on a USB-authorized physical QA phone, including sign-in behavior after restarting.

## Build 23 integrated redesign

[Design and test report](UI_REDESIGN.md). Based on Build 21 at `e5485b0` on `feature/cloud-recovery-live`. The combined source passed 748 Jest tests, six SQLite checks, 41 isolated PostgreSQL suites, lint, typecheck and both Expo exports. [Signed Android candidate](https://expo.dev/accounts/uzairumair/projects/tradebase/builds/8bd0b907-6027-43ba-b2e5-e6e992934e0e) is complete. [Download Build 23](https://expo.dev/artifacts/eas/41nfW9uaE364FYerNxA9Buea7wS08sJLkIKW7LZblfM.apk). The tested source is committed as `b0c6386`. The signed APK passed emulator upgrade and clean recovery after a network retry. Physical Android acceptance remains outstanding. No production rollout.

## Build 21 historical financial recovery

The recovery plan now accepts verified historical purchase returns and cancellations, customer and supplier refunds, party opening balances and settlements, and supported payment, expense and owner-capital reversals. Reversed payments retain their old allocations alongside replacements, with both journals preserved. The isolated PostgreSQL snapshot restored the original identifiers, stock and payment effects and passed billing transfer. Single-business accounts automatically open a newly published workspace after sign-in. On the dedicated Android emulator, clearing app data and signing in to a single-business Firebase QA account opened the restored cloud dashboard without tapping a business. The [signed Build 21 APK](https://expo.dev/artifacts/eas/PAKs134eXSvg70oPokGQcamLBVNQdrnhg1c5oxFPuTI.apk) passed that test. The new financial history variants passed the separate isolated PostgreSQL and SQLite round trip.

## Build 20 Android recovery verification

Older cloud payments with verified financial effects can restore without recorded tender. SQLite preserves the absence separately from its existing payment-method enum, and payment lists and reports display Method not recorded. Reissuing a cancelled invoice's payment still requires the actual source tender. Schema 15 backups upgrade through the existing validation path.

The [signed Build 20 APK](https://expo.dev/artifacts/eas/CiOoA9wfo-u_GHhnlaRuiWZZscL8qEkFbCNH7WuFUeY.apk) passed the dedicated Android reset and recovery test. The previously uploaded PDF opened in Android sharing with networking disabled. The combined history business initially opened in Cloud History and published on the subsequent sign-in. Android restored credit note SRN-000130, cancelled invoice INV-000002 and legacy receipt REC-000002, then transferred billing and issued offline invoice INV-000131. Neon held one invoice, one cash-sale operation and one receipt after reconnect and another reconnect following a cold restart. See the [release evidence](CLOUD_RECOVERY_LIVE.md).

## Build 19 recovery candidate

The recovery projection verifies original document and line links, stock effects and return credit journals before publishing supported sales and purchase returns. It restores invoice and purchase cancellations when the original unpaid document, exact reversal journal and any reversing stock agree. The isolated PostgreSQL and clean SQLite test confirmed a posted credit note and invoice cancellation, followed by a new posting after billing transfer. Other correction types and historical payment rows without recorded tender remain gated.

Build 18 passed another clean Android reset. The original synthetic PDF and the PDF automatically uploaded from the previous installation restored. After billing transfer, offline cash invoice INV-000258 kept its number, with one invoice, one parent operation and one receipt after reconnect, cold restart and another reconnect.

## Build 18 recovery verification

The production recovery snapshot adds immutable operation evidence to authorized inventory rows. The client checks opening stock, adjustments, counts, paired warehouse transfers and their financial effects before publishing a writable candidate. Returns and corrections now appear in Cloud History. Full writable projection of return and correction effects and legacy records without authoritative evidence still require coverage.

The attachment scheduler now uploads new managed files from a verified billing device after confirming their parent records. Firebase sign-in retries one transient cloud session failure during the exchange or account lookup. The signed Build 18 APK installed over Build 17. After clearing the dedicated Android QA installation, the same Firebase sign-in opened the normally published synthetic workspace. Android transferred billing to generation 2 and automatically uploaded one managed PDF, which Neon recorded as client_verified. Full writable recovery of corrections, returns and older unsupported rows remains open. See [deployment and test evidence](CLOUD_RECOVERY_LIVE.md).

## Build 17 recovery verification

Billing transfer can renew published snapshot evidence after the original reader session expires. The replacement snapshot must match the saved records and frontier. A single SQLite transaction validates the previous gated workspace, replaces scoped recovery evidence, and validates it again. Local financial rows, attachment download intents, and billing activation history remain intact. If newer cloud records differ, the app keeps the workspace available and shows why billing transfer needs reconciliation.

The signed [Build 17 APK](https://expo.dev/accounts/uzairumair/projects/tradebase/builds/d68f4a24-076e-4736-abda-e30768151dda) passed a clean Android QA restore, private PDF handoff to the offline Android share chooser, and posting after billing transfer. One re-sign-in showed an account setup error that cleared after restarting the app. Automatic uploads and projection of historical stock changes, corrections, and other unsupported records remain open. See the [release and coverage record](CLOUD_RECOVERY_LIVE.md).

## Production Android billing acceptance

Build 16 restored a populated business after clearing data on the second dedicated Android QA installation and signing in with the same Firebase account. Android confirmed billing transfer and created offline invoice `INV-000258`. Neon recorded one matching invoice and receipt after reconnect and retained both counts across a cold restart and another reconnect. Production Worker `d359efc2-f88b-421f-925e-b2606d71f717` enables billing transfer for eligible owners. [Deployment and Android evidence](CLOUD_RECOVERY_LIVE.md).

The next recovery work is safe refresh of a published snapshot and authoritative reconciliation for incomplete historical workspaces. The two older QA registrations had no initialization receipts or confirmed financial documents.

## Billing receipt recovery checkpoint · 18 December 2026

Production Neon billing replacement functions are present and the matching Cloudflare Worker serves production with the public replacement route disabled. Native PostgreSQL verifies the exact receipt after Firebase bearer expiry. Confirmed file references now stage downloads during workspace publication. See [deployment and acceptance evidence](CLOUD_RECOVERY_LIVE.md). General release remains gated on installed Android testing and remaining recovery cases.

## Hosted financial recovery checkpoint · 17 December 2026

Production Neon now includes journal completion, financial terms and expense capture. Genuine Firebase QA verified ordinary provisioning and a six-transaction hosted golden ledger through the Worker into a fresh SQLite workspace. Billing V2 remains disabled at Worker version 78db5876 and Android Build 15 remains the latest installed verification. See the [deployment and coverage record](CLOUD_RECOVERY_LIVE.md) for exact changes, recovery points, remaining release gates and the next engineering task.

## Cloud recovery task branch · 17 December 2026

See the [cloud recovery checkpoint and coverage matrix](CLOUD_RECOVERY_LIVE.md). The feature/cloud-recovery-live branch starts at reviewed integration commit 03cfb45. It adds resumable history staging, transactional read-workspace publication and a session-scoped Neon billing preview for explicit owner confirmation. Production remains at the previously deployed recovery capability. Hosted writable recovery and the release APK require the outstanding acceptance steps in the linked checkpoint.

## Backend directory layout · 15 December 2026

The Worker lives in `api/worker/`, Neon SQL and its tests in `api/neon/`, and the shared PostgreSQL migration chain and legacy Supabase tooling in `api/supabase/`. Expo routes and client code stay in `app/` and `src/`. See [backend setup](../api/README.md). Existing migrations and Worker deployment configuration retain their contents.

Verified 717 app tests, 15 Worker tests, 36 private gateway tests, six local SQLite checks, isolated PostgreSQL billing recovery V1 and V2, typecheck, Expo lint, web export, Wrangler dry run and Git whitespace. No hosted deployment or rebuilt APK. The writable recovery acceptance task in the previous checkpoint remains open.

## Local activation — feature/sync-foundation through 65f8e55 (NO-GO)

2748bc8 adds schema 15, immutable replacement intent, V2 validation, staged device proof and atomic receipt, authority, counters and ranges. 65f8e55 fixes the deferred journal check without runtime table grants. Native PostgreSQL 17 replacement harness passed after losing the response and reopening SQLite. The recovered writer confirmed a payment against a restored invoice and a new invoice using its reservation. Replaying activation preserved consumed counters. Synthetic auth and native storage substitutes; not live Neon or Android. Jest 717/717, Worker 15, SQLite 6, types, lint, web export and whitespace checks passed.

Run scripts/terms-roundtrip.cjs with the PostgreSQL 17 bin directory and --replacement. The app still needs to connect explicit owner confirmation to the validated activation service, source the prior writer identity from authoritative evidence and publish only complete workspaces. No hosted changes or APK. Build 15 remains read-only. Existing untracked tools and screenshots preserved.

## 14 December — feature/sync-foundation through 8b7ee20 (NO-GO)

678473c: private screenshot register and focused UI fixes. dbc9a18: disabled V2 Worker/client and restricted operation binding (PGlite replay and 15 Worker checks passed). 8b7ee20: read-only projection validation, 29 recovery tests. Native legacy round trip passed; --replacement failed BEFORE transfer on the first invoice: deferred financial_journal_complete cannot read journal_entries under tradebase_runtime_api. Production 18.7 catalog also reports an invoker trigger without runtime SELECT, not proof of live failure. No terms columns or replacement functions on production. No deployment; Build 15 unchanged.

Reproduce with scripts/terms-roundtrip.cjs and the PostgreSQL 17 bin directory plus --replacement. Rehearse a narrowly scoped deferred integrity check without broad table access. SQLite activation, migration, backup and validator edits were denied, not applied; no writer enabled. Only the authenticated V2 transport exists on the client. Recovered billing and native concurrency unverified.

## 14 December — feature/sync-foundation through f569988 (NO-GO)

5d1e7fe: native disposable PostgreSQL 17 through 042 + terms, synthetic auth. Run node scripts/terms-roundtrip.cjs with the absolute PostgreSQL bin directory. Real posting, receipt replay and clean SQLite projection passed after accepting server-derived child and walk-in IDs. Only the original writer posted the next payment. Reader returned WORKSPACE_RECOVERY_REQUIRED. 91e9338 gives eligible businesses turns across batches. f569988 adds disabled Worker route, session-scoped SQL wrapper and receipt validation, not activation. Local PGlite replay/rollback passed. Jest 704 passed; 28 recovery tests rerun after fixture changes. Worker 14, SQLite 6, TypeScript, lint and web export passed; export scan found no privileged key markers. Build 15 remains unchanged. See QA_REPORT.md for read-only production checks. No deployment. Existing untracked tools and evidence preserved.

Next: bind replacement outcome to the authenticated account, prior device and snapshot, including lost-response replay. Verify complete projection and persist authority, evidence and both ranges atomically before opening for billing. Historical tender, corrections and attachment evidence remain unresolved. No Device B billing acceptance.

## 14 December 2026 — feature/sync-foundation

Financial terms 3d0c09b: opt-in defaults off. Disposable PostgreSQL 17 exercised legacy receipts and new terms at migration 042 followed by 043–046. No hosted rollout. Check against the complete installed Neon definitions before opt-in; unknown historical tender remains unresolved. Next: compare a freshly issued command against its actual snapshot and recovered SQLite rows, including cash-sale child IDs.

Earlier checkpoint through 7b9f398 (receipt constraints), including eac6499 (SQLite recovery) and 6f41012 (delayed upload wake). 652 Jest tests, TypeScript and Expo lint passed. Six SQLite checks and ten Worker tests passed; local PGlite exercised enrollment, retry, grants and immutable receipts. Apply billing-recovery-receipts.sql after billing-recovery.sql in disposable rehearsals. No native PostgreSQL concurrency evidence. Schema 14 provenance, backup upgrade, historical field projection and additive billing receipt checks are development work, not installed or deployed. See [QA report](QA_REPORT.md) for Build 15 and test boundaries. No change to reader quotas, release gates or owner data. NO-GO.

Before enabling writes, verify authoritative payment method and due-date retention end to end, reconcile missing historical evidence, complete family projection and validate both number ranges with a retryable authenticated transfer. Verify live Neon target before any deployment. The owner's missing invoice needs original-phone diagnostics and a scoped hosted check. Existing untracked tools and screenshots remain outside the commits.

## Writable cloud recovery development · 13 December 2026

Source 13f23dd on feature/sync-foundation. Recovery tests now preserve fully settled walk-in invoices and untracked goods without projecting the synthetic cloud customer, recording duplicate stock movements or creating an outbox command. The original number, receipt allocation and balanced ledger survive SQLite reopen. Missing walk-in settlement blocks the entire projection.

646 Jest tests and 24 focused recovery tests passed. TypeScript, Expo lint, web export, six SQLite schema checks and isolated PostgreSQL session and enrollment tests also passed. Build 15 remains the latest APK. The production app continues to expose read-only history.

Before offering writable recovery, preserve the remaining financial and file records and the original transaction fields. The current adapter rejects nonmatching invoice due dates and noncash receipts on supported delivery paths, and partial projection uses fallback values. Establish cloud identity provenance without inventing outbox receipts, validate initial number ranges, and connect the verified snapshot and explicit owner handoff to a retryable activation transaction. Then verify the next offline invoice and one authoritative confirmation from a fresh installed device. Billing recovery remains gated.

## Build 15 · 13 December 2026

App source 6cf240e, deployed Neon recovery migration ae56e8d. [QA evidence and APK identity](evidence/build15/README.md).
Verified Android upgrade 14 → 15. The stale reader quota caused the synthetic refresh failure. After migration, the real Worker returned a new snapshot and the same installation displayed both original invoice numbers with cancellation preserved.
On a second QA emulator, clearing the app data and signing in again recovered both business listings and the confirmed customer, catalog, invoices, cancellation, purchase, payment and stock in read-only history. Next trace the original phone's pending upload and verify writable handover, all-user acceptance and private files.

## Build 14 · 13 December 2026

Source 2346016 on feature/sync-foundation. Internal QA only. [QA evidence and APK identity](evidence/deep-qa/README.md).
Verified same-signer Android upgrade 13 → 14, existing business opening, read-only snapshot records, offline Corporate Blue PDF and image chooser, exact local golden ledger values and 644 tests.
Live manual refresh failed with the stored snapshot retained. Public release remains blocked on original-device upload diagnosis, fresh hosted recovery, writable handover and signed-in file and isolation checks.

## Build 13 · 13 December 2026

Internal only, release blocked. Source 4ff81ef on feature/sync-foundation.
[Defect register, evidence and acceptance checklist](evidence/build13/README.md).
APK upgraded 12 → 13, launched to sign-in, emulator System UI blocked account verification.
Next, obtain the original phone's first pending category and support code,
then trace opening stock and invoice delivery through authoritative receipts.
Do not reset local storage. Verify fresh recovery separately from billing handover.

## Build 12 · 12 December 2026

Source e7c913c on feature/sync-foundation. [Checks and screenshots](evidence/build12/README.md).
Android API 36 upgraded from 11 with retained read-only history. PDF and image
choosers opened offline. No cloud, database or posting changes. Internal only.
Next, validate the writable flows and remaining dialogs on a synthetic billing
device, including larger type, error recovery and RTL. Check the cold-start gap.

## Build 11 interface and loading checkpoint · 12 December 2026

Source 777ce7d on feature/sync-foundation. This is an internal test APK.
The shared controls, daily screens, contact filters, inventory, settings, sign-in,
invoice gallery and progress states have a first redesign pass. Action-specific
progress prevents unrelated controls looking busy during account, business,
lock, backup, import and export work. The original mutual exclusion remains.
No financial service, billing permissions, account storage or cloud deployment changed.

[Android and web evidence](evidence/ui-redesign/README.md)

Next, complete the remaining route and dialog audit with a writable synthetic
business. Test large fonts, tablets, RTL details, transaction entry, recovery,
screen readers and physical launchers. The receiver has read-only history.
Do not infer billing access, complete synchronization or a full UX pass.

## Cloud invoice template defaults

The new authenticated Worker settings endpoint reads and updates the default
invoice template in the live Neon `tradebase_live` database. Build 10 stores
the pending choice and confirmed revision in account-scoped SQLite. The
business owner can publish a choice, and authorized members can recover it
independently of billing-device authority. Existing per-invoice overrides
are stored locally.

The production Worker deployment is `78db5876-b591-496a-a1cd-73df634a79c1`.
A smoke test used the existing synthetic Android QA business to save a
default, retry with the same operation ID, and recover the same revision
from a second Firebase session. The disposable PostgreSQL suite also
checked business scoping and stale-write rejection. The file-backed SQLite
integration checked app reopen while offline, a lost server response, a
second local edit, and a fresh SQLite installation recovering the result
and reopening offline.

The signed Build 10 APK was installed in place on the API 36 Android
emulator. The app loaded the live Urdu / English default, reopened the
original Cloud History invoice in airplane mode with Wi-Fi disabled, and
generated its image in the Android share sheet. The APK SHA-256 is
`3ab7790105ddf14473a4a0e865c9216e3bcbcbe2817529ecc774af16690a4ee4`.
The implementation is in `e9950da`. Jest passed 642 tests across 52 suites.
Expo lint, TypeScript, the web export, Worker tests, and the local SQLite
schema checks passed. The staged code and release exports passed their
credential scans.

### Build 10 two-installation acceptance

Two separate Android API 36 emulators ran the signed Build 10 APK. On the
first emulator, the owner created a synthetic business, saved Corporate
Blue in Invoice Templates, and posted invoice INV-000001 for PKR 1,250.00.
The first app showed the confirmed setting and the live snapshot contained
the original invoice. After clearing only the TradeBase package data on the
second emulator, the same Firebase login recovered Corporate Blue and the
original invoice through Cloud History. With airplane mode on and Wi-Fi
disabled, the second app reopened the invoice and saved its PNG to Gallery.
The PDF share action opened Android's chooser, and the Print target saved
a single-page PDF locally. The PDF and PNG both showed Corporate Blue, the
original invoice number and the same amount. The receiver's network
setting was restored. Physical phones were unavailable for this run.

## Invoice presentation and export

Version code 9 adds ten invoice templates, invoice preview, per-business
and per-invoice local choices, PDF export, Android page images, and system
share and print options. Cloud History can open confirmed invoice snapshots
read-only. Changes are confined to presentation and local preferences.
See [Invoice preview and export](INVOICE_EXPORT.md) for the workflow and
platform details.

Chromium and Poppler verified one-page and three-page synthetic specimens
for every design. The full Jest run passed 640 tests across 52 suites.
A focused SQLite and renderer rerun passed 51 tests, including business
preference isolation and verifying that exporting data creates no financial
operation. The Python SQLite schema suite passed all six checks. Expo lint,
typecheck and the web export passed. The application checkpoint is
`ec581c4` on `feature/sync-foundation`.

The signed version-code-9 APK upgraded the Android API 36 test emulator.
It opened a cached Cloud History invoice and performed one-page image share,
Gallery save and PDF share with airplane mode on and Wi-Fi off. Physical-device
WhatsApp recipient selection and installed multipage handoff remain unverified.

## Posted invoice cancellation

The live Neon `tradebase_live` database now accepts cancellation of an unpaid
posted invoice through the existing authenticated, device-scoped command route.
It preserves the invoice and its number, reverses the journal and stock when
applicable, and seals one correction receipt per operation. The live Worker
returned the same receipt on retry. A fresh Firebase session recovered the
original invoice and this single correction in the snapshot. Rollback tests
also rejected the retired billing device.

Android version code 8 captures the correction evidence in the same SQLite
transaction and validates its reference to the original cloud invoice and
journal before marking the outbox operation confirmed. Cloud History displays
the cancellation on a downloaded snapshot. Paid-invoice settlement reversal
and writable recovery are still pending. The server billing handoff remains
private while writable recovery is incomplete.

The isolated SQLite-to-PostgreSQL pilot harness verified that the existing
billing installation keeps reserved document numbers when posting offline,
reopening its database and reconnecting after losing an invoice response.
That test exercised session rebind for the same installation. The separate
installation transfer has rollback SQL coverage. Expo lint, typecheck and
web export passed. In the full Jest run 617 tests passed and one unrelated
backup test timed out during the Android build. All 15 backup tests passed
on rerun with a longer timeout.

## Cloud history and archive preview

The local SQLite recovery verifier now reconciles supported purchases,
inventory sales, stock movements, stock balances, ordinary receipts,
supplier payments, and payment allocations. It verifies journal effects
against the documents and verifies stock balances against the movements.
The file-backed integration test rejects an incorrect stock balance and
restores a confirmed purchase, receipt, stock position and original
invoice after reopen with no new outbox intent. Unsupported financial
histories still gate writes. The Cloud History screen can list purchases,
payments and stock from the verified snapshot.

An owner or admin can archive an inactive local business through the
existing cloud lifecycle API after pending commands and attachments have
synced. The account workspace retains archived memberships and records
while blocking posting to the archived business. A remote archive closes
the active workspace on membership refresh. Archive and restore are
reversible. Permanent deletion remains open.

`api/neon/business-lifecycle.sql` is active on `tradebase_live`. It admits
only the existing audited archive/restore transition from a verified owner
or administrator session. Ordinary business settings and financial writes
still require billing device authority. Rollback tests verified authority
stays with the same device and an archived business cannot reserve numbers.
A live synthetic business was archived and restored via the Worker API.

The live Worker returned a synthetic business, invoice, purchase, receipt
and stock position with their original confirmed values. The signed Build 7 APK
showed those records before and after clearing app data on the Android emulator
and reusing the same Firebase login. Android also passed cloud archive and restore
for that fixture. See [native verification](NATIVE_VERIFICATION.md). Full writable
recovery, billing transfer rollout and the Android offline-post/reconnect test
remain open. Jest passed 617 tests, with a separate repeat of the 21-test recovery
suite after adding the new tabs. Lint, typecheck, web export, SQLite schema and
the affected PostgreSQL checks passed.

## Billing recovery checkpoint

`api/neon/billing-recovery.sql` stages a private PostgreSQL operation
for replacing the billing installation of a recovered business. It
requires a verified owner session, a fully delivered snapshot at the
current revision, and explicit confirmation of the previous device. It
moves the billing generation atomically, preserves existing reservations
and claims, and allocates both initial number ranges in the same transaction.
It returns the same receipt and ranges when the installation retries the
same handoff, including after the snapshot is cleaned up. Worker roles
cannot execute the operation. Production has not applied this migration.

The rollback-only enrollment suite passed on disposable local PostgreSQL
and against the live Neon schema. Each of two synthetic owners posted an
invoice, downloaded the business on a different registration, transferred
billing, and posted at the first safe number beyond all prior reservations.
The original number stayed intact and retry returned the same receipt with
exactly one new invoice. The old device could not reserve again, and the
replacement could not reuse the old device's range. The old installation
could not submit a previously unsubmitted number after the handoff. The
range-allocation failure test preserved the previous writer. The Neon
rehearsal rolled back the migration and all fixtures.

The local recovery projector now handles posted credit invoices for
services with captured line names and SKU, plus the corresponding journal.
The file-backed SQLite test reopens the account database and verifies the
original number, item snapshot and customer receivable. A wrong journal
customer blocks the whole projection. The recovery creates no outbox intent.
Jest passed 613 tests, with a separate rerun of the recovery suite after
indexing journal lines in memory. Expo lint, typecheck, web export, the
SQLite schema checks and the isolated production-sync SQL suite passed.

Build 6 remains the signed read-only recovery APK. Next implement and verify
the full account-scoped SQLite projection for financial documents, stock,
payments and identity mappings, including numbering reconciliation. The
installed app must confirm the previous-device handoff, then demonstrate
posting and retry on the recovered workspace before release.

## Fresh production rollout

The Android version-code-6 candidate now downloads confirmed cloud history
automatically after login for cloud-only businesses. The account screen
opens a read-only snapshot view with customer names, products and services,
and original invoice numbers. Snapshot pages use the existing SQLite
validation and account/business scope. No posting intent, billing device
proof, or numbering reservation is created during recovery. Full writable
workspace hydration, attachment browsing and billing transfer remain open.

The live Worker and Neon API passed a fresh Firebase sign-in that fetched
a synthetic business, customer, product and exactly one invoice with its
original number across multiple snapshot pages. The app's file-backed SQLite
regression passed the same record classes after database reopen. Jest passed
612 tests, Expo lint and typecheck passed, and the web export built with the
live Worker endpoint. The signed build-6 APK also passed the live scenario
on a disposable API 36 Android emulator before and after clearing app data
and signing in again with the same Firebase account. See [native
verification](NATIVE_VERIFICATION.md) for the artifact and checksum.

On 11 December 2026 the owner selected a fresh start. Cloudflare serves
`tradebase-pilot` version `89540305-2884-471e-a3db-57fa2ffdba9f` at 100%.
It connects to the new database `tradebase_live` on the primary Neon
`production` branch. All three database connections use separate restricted
roles. The private `TRADEBASE_FILES` binding still points to
`tradebase-pilot-files`. The old data copy in `neondb` and the pilot
database are outside the active application path. The fresh database has
no membership or attachment metadata granting access to old objects.

The fresh database has enrollment enabled. The Worker allows each verified
Firebase email/password or Google identity to establish a fresh canonical
account without an allowlist. Two independent temporary Firebase accounts
passed exchange through the live Worker, reopened the same account on
re-exchange, and returned empty business lists. Their test identities and
Neon account rows were removed. Rollback-only checks on `tradebase_live`
passed business creation, first-installation activation, and invoice and
purchase range reservation. App-level second-phone recovery and transfer
and the physical Android offline-reconnect acceptance are still pending.

The existing version-code-5 APK already targets this Worker hostname.
No Android build was released for the backend switch. Earlier sections
record the historical migration and pilot work before the fresh start.

## Neon and Cloudflare migration preparation

A consistent source snapshot from the Supabase SQL Editor was imported
atomically into the primary Neon branch on 11 December 2026. All 43 imported
relations matched the source snapshot, including 8 account IDs, 5 Firebase
mappings, 15 businesses, 17 membership rows, 18 financial documents, 96
journal lines and 1 attachment metadata row. All 5 invoice numbers were
retained. The import verified posted journal balance, preserved existing
financial sequences and feed cursors, and copied no Supabase credentials or
sessions. PostgreSQL foreign keys remained enforced during import.

The original attachment was copied into private R2 under its unchanged
object key. The source bytes and R2 readback both matched the recorded length
and SHA-256. The Worker candidate verifies the full bytes for legacy objects
that lack a native R2 SHA-256, then rechecks download authorization. The
export and guarded importer are under `api/neon`. Customer data and object
bytes are kept in local application data outside the repository.
The imported attachment's business has no active member with a verified
Firebase mapping, so authenticated app retrieval cannot yet be exercised
for this object. The R2 readback and the Worker authorization tests passed.
The exporter and importer also passed a synthetic PostgreSQL rehearsal
that verified rollback left the target empty.

The Neon pilot snapshot was merged into production after a rollback-only
rehearsal. A separate production connection verified 19 businesses, 12
Firebase mappings, 3 devices, 5 number reservations and 3 command receipts.
The merge preserved the devices' original generations and reservation
ranges. The source had no backing session or possession proof for any of
the three active device IDs. None was created during import, and no bearer
tokens were copied. A verified owner must use controlled recovery to attach
a replacement billing device without recycling assigned ranges.

Four active legacy businesses belong to one distinct account with a
confirmed Supabase email and password sign-in. The source audit found zero
verified Firebase issuer records, Firebase provisioning records, or linked
legacy Google identities for this owner. The existing bridge requires
recent proof of both the legacy sign-in and the verified Firebase identity
before recording a link to the original UUID.

The staged source write fence waits for in-flight mutations before pausing
the affected application tables, identity creation, numbering and TradeBase
Storage writes. Disposable PostgreSQL verified its inactive behavior, the
financial/numbering/identity/Storage mutation checks, and concurrent writer
drain. The fence has not been installed on the live sources. Before
switching the Worker, verify the remaining link, exercise controlled billing
recovery for imported financial history, fence old writes and reconcile the
last changes from both sources. Production enrollment remains closed.

The app build now requires `EXPO_PUBLIC_TRADEBASE_WORKER_URL` for cloud
access. It ignores legacy Supabase build settings. The previously persisted
account origin is retained as a SQLite and credential namespace. The Expo
web export pointed at the deployed Worker and the artifact scan confirmed
the old publishable key is absent. The Firebase public client key was the
only scan finding. Jest passed 611 tests, the Worker passed 8 tests, and
Expo lint and TypeScript checks passed.

The primary Neon `production` branch (`br-holy-morning-bifczdtf`) now has
the bootstrap, migrations 001–046, and Neon session, RPC, file, enrollment
and recovery SQL. A rollback-only rehearsal passed before the atomic
deployment. A separate connection confirmed the schema after commit.
The Cloudflare Worker still serves the existing isolated pilot branch and
private R2 bucket.

On 11 December 2026, the Supabase dashboard returned 5 active Firebase
identity mappings, 0 revoked mappings, 15 businesses, 15 active memberships,
18 financial documents, 0 sync command receipts and 1 Storage object. The
Neon pilot branch independently returned 8 active mappings, 4 businesses and
0 financial documents. These aggregate counts do not establish account
equivalence. The source still has financial history to preserve. Before
general rollout, capture and reconcile source and destination by stable IDs,
verify references and file checksums, and fence older writers for each
migrated business before enabling it on the replacement backend.

The second-installation recovery candidate adds a bounded authenticated
snapshot route for initialized, Worker-origin businesses. Each reader uses
its own session and installation ID. The read authorization exists only
inside the snapshot transaction. Disposable PostgreSQL and rollback-only
hosted Neon fixtures cover a separate sign-in, pinned-page resume,
cross-business denial, capacity limits, billing-transfer denial and
number-reservation denial. The candidate has no installed app entry point.
The current deployment still runs automatic first-device enrollment for
mapped accounts. General cutover, app recovery, and a successful controlled
writer handoff remain pending. Only the Android emulator was attached for
this checkpoint.

The SQLite/loopback pilot regression also passed on this checkpoint. An
offline invoice survived database reopen, reconnect woke the scheduler, and
a simulated lost cloud response was reconciled to the original receipt.
Both posted document numbers matched their local assignments. This exercised
disposable PostgreSQL through the application scheduler and did not use two
physical phones.

The hosted replacement targets Neon PostgreSQL, a Cloudflare Worker and private
R2 object storage. Firebase remains the sign-in provider and SQLite remains
the mobile store for offline financial posting and its durable outbox.
`api/neon/bootstrap.sql` prepares the database interfaces used by the existing
migrations. The Neon CLI is linked to the target production branch. The
Cloudflare pilot Worker has a `TRADEBASE_FILES` binding to the private Standard
`tradebase-pilot-files` bucket. The Worker still serves starter code.
The Neon bootstrap and existing migration set applied on disposable PostgreSQL
and the isolated hosted branch `tradebase-migration-pilot`. The hosted branch
also has the session, RPC and attachment SQL. Its rollback-only session/RPC
suite passed with synthetic identities, scoped role membership, an enrolled
device, number reservation and receipt replay. The default Neon branch did
not receive schema changes.

The Worker routes and opt-in app endpoint are in the working tree. Cloudflare
deployed the Worker after authorizing Workers Scripts access. Its private R2
binding was retained and its restricted database login points at the isolated
Neon pilot branch. A hosted smoke test resolved a synthetic Neon session and
verified missing bearer, unsupported operation, and logged-out session denial.
The Worker also exchanged a real Firebase email/password token for the
expected canonical account in an isolated synthetic fixture. The earlier
exchange failure was resolved by opting into redirect rejection in the Worker
runtime. The deployed Worker version after configuring the pilot identity is
`7cd1d2cf-349f-4a04-b011-9442ef73eb6a`.
Separately, a hosted synthetic PDF passed upload, duplicate rejection,
finalization, SHA-256 comparison and cross-account denial. The hosted SQL
fixture also passed enrolled-device file authorization and finalization.
The public Worker endpoint also passed synthetic pilot enrollment, financial
initialization, exact receipt replay and stable invoice range reservation.
The designated tester's canonical account was copied by Firebase UID after
verifying the active source mapping and zero owned businesses or active
memberships. Its Worker session can attest for enrollment. The phone must
still create its pilot workspace and report its installation for approval.
Source data import for other accounts, mobile file delivery, recovery and
Android cutover remain pending.

The signed version-code-5 pilot APK built from `2d19e7d` upgraded and cold
launched on the API 36 emulator. See [native verification](NATIVE_VERIFICATION.md)
for artifact and backend versions. The designated tester's physical phone
still needs to sign in, create the workspace and complete enrollment before
the offline invoice test.

The hosted Neon smoke suite now also verifies that a second signed-in
session for the same owner cannot reuse invoice reservations or enroll a
different installation without transfer. Another account cannot use the
reservation either. These checks ran in a rollback-only transaction on the
isolated branch. General enrollment and controlled replacement-device
authorization remain release requirements for multi-phone use.

The ordinary-user enrollment candidate adds a cutover-time gate for creating
new canonical accounts. Older Firebase identities still need their existing
mapping. The candidate stages the first installation for newly created Worker
businesses using the authenticated owner, immutable creation operation and a
verified session. It leaves existing businesses and historical pilot records
outside automatic staging. The readiness row and Worker enrollment setting
are active on `tradebase-migration-pilot`, Worker version
`8091ffd0-b80a-4902-a2ab-5ad0d16c7345`. Two mapped Firebase fixtures passed
the live Worker exchange, first installation enrollment, business
initialization and invoice and purchase reservation without device-specific
operator configuration. Unmapped Firebase identities still fail closed.
The new-account provisioning cutoff is disabled pending identity migration.

Two independent synthetic accounts passed automatic first-device enrollment
in disposable PostgreSQL and in a rollback-only hosted Neon test. The local
suite also initialized each business and reserved both document number types.
The phase-046 loopback integration passed SQLite reopen/reconnect and invoice
receipt replay. For automatically enrolled businesses, the seven-day window
now limits first enrollment. The enrolled device retains write authority
after that window while it remains the active, unreleased device with an
unrevoked grant. The original installation can retry an expired intake.
Temporary pilot grants retain their original time limit. The enrollment suite
verified expiry, retry, revocation and numbering for two synthetic accounts
in a rollback-only hosted Neon transaction. Migrated identities, second-device
recovery and transfers remain open before general rollout.
Keep the existing deployment available during migration. Acceptance requires an
installed phone to save an offline invoice, reopen, reconnect and produce one
cloud receipt with the original number.

## Hosted phone pilot deployment

The Supabase Dashboard deployed migrations 009–012 and 015–046 as one
transaction on the TradeBase Free project. The first attempt stopped at a
function-definition anchor and the read-only audit confirmed rollback.
The retry preserved LF inside the reviewed SQL. After it committed, the
Dashboard reported the enrollment route and phone nomination table present,
zero pilot grants, zero devices, and zero public tables without RLS.
The existing migration-history rows were preserved.

The Dashboard then deployed the reviewed `firebase-session` source as one
bundled entry point. The preceding function ZIP was downloaded beforehand.
The bundle SHA-256 is
`eb470075b21528bfdbbe99578878072dbdee2aefa13afd53a704ae26acd30c34`.
Hosted unauthenticated exchange and enrollment both
returned HTTP 401. No Firebase account has been selected for the pilot yet.
Phone verification requires the designated test identity, its empty
workspace, an attested installation and reserved document numbers.

Migration 046 lets a selected empty test business report its phone's
installation ID after a verified Firebase session. Recording the ID leaves
financial access closed. Only the operator's exact intake nomination can
activate that device. The isolated test confirmed candidate reporting produced
no device row before approval and preserved the original invoice number and
receipt after reconnect.

## Automatic cloud saving

The active scope is automatic SQLite-to-Supabase synchronization and authorized
cloud recovery. The existing operator backup code remains separate. No backup
credential, scheduled job, manual file import, or sync control participates in
the financial worker.

The hosted dashboard recheck found two migration-history rows, no versioned
sync RPCs, two Uzair Fashion records and zero financial documents under those
records. Direct PostgreSQL authentication was rejected. The dashboard remained
available for catalog inspection.

Migration 045 closes the initial registration boundary. An unapproved
registration previously could create a device row and engage the legacy-write
fence. The application now checks the same account, business, installation,
and canonical original operation against a server-approved intake. It wakes the
worker automatically once the initial device and proof are established. The
intake is empty by default. The candidate scope is one pre-approved synthetic
business. Broader enrollment, replacement-device reading, full financial
hydration and hosted private attachments still need implementation or
acceptance. See the [hosted deployment candidate](HOSTED_PILOT_CANDIDATE.md).

The isolated migration-045 pilot rejected unapproved registration without
creating a device row. It established a single device transfer. The app
scheduler uploaded an online commit and automatically caught up after
reopening SQLite and reconnecting. An invoice response was dropped after
commit. The worker retrieved the original receipt and PostgreSQL held one
operation for that ID. Invoice and purchase numbers and the financial
reports matched after session rebinding. The incomplete download remained
read-only. The hosted pilot still needs its real Firebase test identity,
reviewed scope and deployed database and bridge changes.

This checkpoint passed 609 app tests in 51 suites, 41 isolated SQL suites
plus the migration-045 pilot and atomic upgrade, six SQLite schema checks,
24 Firebase bridge checks and 36 local attachment gateway checks. TypeScript,
Expo lint, web export, and redacted source and web secret scans passed.
The signed version-code-4 APK from application commit `0026145` upgraded
the API 36 emulator in place and passed two offline cold launches.
See [native verification](NATIVE_VERIFICATION.md) for the exact artifact.

## Android internal build and Free-plan recovery

This work continues from `bba0a13` on `feature/sync-foundation` in draft PR #6.
The account security screen reports a failed SecureStore write and offers an
online retry. The verified session stays usable, and retry reuses the attached
account database. The signed version-code-3 APK built from `2289bb3` upgraded
an API 36 emulator and opened twice in airplane mode. The binary audit found
and corrected missing Google OAuth configuration in the build staging
environment. See [native verification](NATIVE_VERIFICATION.md) for the
binary checksum, signer, and actual installed test.

The 10 December checkpoint passed 607 Jest tests across 51 suites, 41
isolated PostgreSQL checks, seven broad financial scenarios, the migration
044 synthetic pilot, six SQLite schema checks, 24 Firebase bridge checks and
36 attachment gateway checks. TypeScript, Expo lint, web export, Git
whitespace and redacted source and web secret checks passed. The pilot
reopened SQLite with pending work, rebound its approved device, matched
document numbers and reports, and kept the incomplete downloaded financial
projection read-only. The pilot ran against disposable PostgreSQL.

The [operator backup guide](FREE_PLAN_OPERATOR_BACKUP.md) covers credential
setup, the daily Task Scheduler definition, and the disposable restore.
On 10 December 2026 at 16:05 Asia/Karachi, an 813,792-byte encrypted archive
of the synthetic migration 044 pilot restored into a fresh PostgreSQL
database. The rehearsal verified
ledger totals and metadata and decrypted one Storage object with a Unicode
path and verified its SHA-256. A subsequent missing-object run failed and
preserved the only successful recovery point. The owner Windows configuration,
protected archive folder, separate age identity, and PostgreSQL tools are
prepared. The PostgreSQL client reached the confirmed Supabase session
pooler's password challenge over verified TLS. Both masked credential prompts
were round-trip tested with synthetic values. The two actual credentials
must be entered locally before the first hosted export, isolated rehearsal,
off-machine copy, and daily task registration.

A read-only hosted query on 10 December 2026 found two business rows named
Uzair Fashion and zero operations and financial documents across them. The
bounded snapshot function was absent. The query covered those business
records, operations, documents, and snapshot route. A matching portable
backup or surviving device remains the source to check for missing documents.
Hosted delivery and the synthetic pilot still require the verified hosted
recovery point and the exact rollout approval in the
[pilot candidate](HOSTED_PILOT_CANDIDATE.md).

## Earlier account startup and snapshot download

The previous application source was `d7a8316` on `feature/sync-foundation`
in draft PR #6. The signed internal Android build and installed smoke
evidence are in [native verification](NATIVE_VERIFICATION.md).

Android cold startup verifies cloud membership before opening SQLite.
A temporary membership failure can use the same account's saved offline
grant after PIN or biometric unlock. SecureStore write failure preserves
verified online access. Online credential loss removes the offline receipt.

The scoped production transport can now download a frozen snapshot in
bounded batches. It saves the request ID before the first server call
and commits accepted pages with their cursors. It resumes after a lost
response or SQLite reopen. Partial projections remain read-only.
Connecting this path to the business list requires replacement-device
reader authorization and complete mapping of financial history and number
authority. Current device recovery and rollout status is tracked in
[release blockers](PRODUCTION_RELEASE_BLOCKERS.md).

The current pass covered 607 Jest tests across 51 suites, 41 isolated
PostgreSQL checks, 24 Firebase bridge tests, 36 attachment gateway checks
and six SQLite schema checks. TypeScript, Expo lint, web export and the
redacted source and web scans passed. Seven broader financial integration
scenarios passed. The migration 044 pilot also downloaded the existing
PostgreSQL snapshot into an empty SQLite cache with an already-approved
reader identity. The download created no outbox records and refused to
expose the unsupported financial projection as a usable business.

## Restore a business after clearing app data

The cloud membership can still appear after Android clears the local SQLite
workspace. A cloud-only business now offers **Restore from backup** from
the business list. The account restore screen previews the backup, checks
the canonical account and business memberships, and refreshes which
workspaces can open after the import. The workflow uses the existing
backup validation, billing gate and rollback checks.

Fresh-device cloud recovery still requires the deployed snapshot service and
complete financial projection. The [hosted pilot candidate](HOSTED_PILOT_CANDIDATE.md)
contains the reviewed source digests. Its migration order and both pilot
authorization suites passed in disposable PostgreSQL. The planned pilot
covers a synthetic empty business. Existing financial history needs a
separate recovery and numbering acceptance path.

## Remembered sign-in and reconnect

This checkpoint continues from `14b5f9a` on `feature/sync-foundation`.
The stacked review remains draft PR #6.

After an online sign-in, native TradeBase retains the Firebase refresh session in
platform secure storage. The offline authorization records the verified account,
project, and business memberships for seven days from the last online check. An
open workspace keeps its SQLite connection and unsaved forms during a temporary
network or service outage. When reopened offline, the user unlocks locally with
the configured PIN or biometrics before the account database attaches.

On reconnect the active app verifies the same account and memberships without
reopening the business. Financial changes continue to use the existing atomic
SQLite and outbox transaction. Once the server approves a pilot installation,
its device proof is kept in SecureStore and is required to bind a later attested
Firebase bridge session. Migration 044 leaves operation IDs, document number
reservations, device generation, and existing receipts intact during rebind.
The file-backed local pilot verified the session rotation and upload of an
offline invoice, purchase, two payments and an expense after reopening SQLite.
It confirmed both document numbers and reconciled stock and financial reports.
All 599 application tests in 51 suites, 41 isolated PostgreSQL suites, 24
Firebase bridge checks and six SQLite schema checks passed. TypeScript, Expo
lint and the web export also passed. Seven broader file-backed financial
scenarios through migration 042 and the scoped pilot through 044 passed.

The next activation step is to finish native acceptance and reconcile the exact
hosted pilot manifest against the deployed catalog and a verified backup restore
before obtaining approval for the deployment. Attachment uploads and general
hosted financial delivery remain gated.

## Internal Android build

The release-format Android build of `aa2696e` succeeded for
`arm64-v8a` and `x86_64`. The 67,581,726-byte APK uses the Android
Debug certificate and is saved in the local TradeBase build artifacts
directory. The package, signature, backup setting and bundled Expo SQLite
libraries were verified. An Android 36 x86_64 emulator displayed the
sign-in screen offline after installation, force-stop, and guest reboot.
See [native build evidence](NATIVE_VERIFICATION.md) for the exact command,
artifact name and checksum.

## Scoped hosted financial pilot

The checkpoint following `b32e602` on `feature/sync-foundation` adds
migration 043 and connects the existing outbox scheduler to a server-approved
financial pilot. Eligibility is limited to one approved account, an empty
business, its initial billing device, and an exact initialization operation.
The server requires separate verified invoice and purchase ranges before
normal financial delivery. Attachment delivery remains disabled.

Same-device backup restore preserves the pending operation IDs and issued
numbers. An account-bound backup restored on a different installation cannot
inherit device authority or number ranges and opens read-only for review.

Validation passed with 581 Jest tests in 49 suites, 40 isolated PostgreSQL
suites through migration 043, seven file-backed SQLite/PostgreSQL scenarios
through 042, one file-backed pilot scenario through 043, six SQLite schema
checks, TypeScript, Expo lint and web export. The new pilot scenario uses
the app's provisioning helper, worker, receipts and number reservations.
It confirms an online deposit, then an offline purchase, invoice, supplier
payment, customer payment and expense after reopening SQLite. Both
document numbers match the server. Stock, cash, accounts and report totals
match the essential financial scenario.

The [hosted catalog evidence and pilot prerequisites](HOSTED_SYNTHETIC_PILOT.md)
record the deployed state and verified Free-plan usage. The scoped catalog
comparison matched nine routines after normalizing whitespace in business
creation and signed-in access checks. Hosted activation remains pending
definition reconciliation, a verified restore, exact pilot scope and owner
approval.
Migration 044 implements local pilot device possession across Firebase bridge
session rotation. Writable recovery, native acceptance, and hosted verification
remain open.

## Strict document preference revisions

Migration 042 adds a versioned standalone preference command. Local edits
freeze which prior operation supplied each setting. Preparation uses the
exact scoped, confirmed predecessor receipts to compare the four row IDs
and versions on PostgreSQL. Two sequential offline edits can use the first
edit's authoritative result without predicting server versions. An intervening
change that returns to the original values sends the stale edit to review.
Already prepared requests keep their original protocol. Older unprepared
edits without revision evidence need review. The compatibility server route
still uses profile comparison for its legacy requests.

This strict check covers standalone document preferences. Warehouse, catalog
and other profile-only commands still need authoritative revision protection.
The essential financial fixture was published at `6ae9a21` and checks the
original 90-unit, PKR 72,000 stock position and PKR 2,500 profit in SQLite and
PostgreSQL before extending the scenario with historical return effects.

Through 042, 576 application tests in 48 suites, 39 isolated SQL suites,
and seven file-backed SQLite-to-PostgreSQL scenarios passed. The new
fixture checked sequential offline edits, lost-response replay, and rejection
after settings changed and returned to their original values. TypeScript,
Expo lint and web export passed.

## Accounting period recovery

Migration 041 records server event times on accounting period transitions
and retains the existing period receipt effects. The SQLite snapshot
projection imports known server period boundaries, status, reason and actor
after it posts the historical journals inside the same transaction. The
projection keeps the recovered business read-only. A period with unknown
historical timestamps stays staged for reconciliation.

Portable backup preview and restore now require preservation of the write
restriction for partially recovered businesses. The fixture verified that a
backup missing the restriction is rejected. Standalone document preferences
were published at `9772d7d`.

Through 041, 574 Jest tests in 48 suites, 38 isolated PostgreSQL suites and
seven SQLite-to-PostgreSQL scenarios passed. The server fixture verified
close, reopen and re-close feed timestamps and immutable receipt replay.
TypeScript, Expo lint and web export passed. Full financial projection,
incremental application and writable recovery remain pending.

## Standalone document preferences

SQLite captures the previous and saved shared preferences in the same
transaction as the change and outbox. Migration 040 synchronizes invoice
and purchase prefixes, default tax and default payment method. It compares
the captured original preferences before writing, preserves existing invoice
text and checks the four authoritative settings in the sealed receipt.
Other document prefixes are device-local. Old ranges keep their prefixes and
new ranges use the confirmed settings. The recovery projection accepts the
new purchase prefix while retaining its write gate.

The preferences fixture verified lost-response replay, preserved existing
ranges, issued ranges using both updated prefixes and checked that financial
row counts were unchanged. Independent review covered the adapter and SQL,
including the purchase prefix in recovery. Historical queued preferences
without the captured profile remain in review. An intervening edit that
returns to the exact original profile requires the strict revision work.

Through migration 040, 571 Jest tests in 48 suites, 37 isolated PostgreSQL
suites, seven SQLite-to-PostgreSQL scenarios, six SQLite schema checks,
TypeScript, Expo lint and web export passed.

App numbering was published at `5c28585`. Hosted synchronization and
writable recovery remain gated. Continue with the remaining essential command
coverage and strict revision protection before activating hosted delivery.

## Application-side authoritative numbering

Starting from the GitHub checkpoint `1ed9889`, SQLite migration 12 and
PostgreSQL migration 039 connect billing to device-scoped number reservations.
The application freezes issuance in an empty-history workspace before a
trusted operator approves the server cutover. Approval and the first ranges
are verified using the authenticated versioned contract. Local-only businesses
keep their existing sequences. Historical cutover still requires reconciliation.

Each invoice or purchase consumes a reserved number in the same SQLite
transaction as posting and the outbox. Cash-sale payments keep their separate
numbering. The adapter uploads the immutable claim, validates the displayed
number against the mapped record and sealed receipt, and preserves a discrepancy
on mismatch. The worker replenishes 64 numbers when availability falls to 15
or fewer. The existing range keeps its prefix after settings change.

The seven SQLite-to-PostgreSQL scenarios passed. The new one compared 66
exact mapped numbers across 64 offline invoices (including a cash sale) and
two purchases. It exercised 50 sequential invoices, concurrent writers,
restart, allocation and posting response loss, exact replay, rollback,
exhaustion, automatic replenishment, prefix changes, tampered receipts and
stale devices. All 568 Jest tests in 47 suites, 37 isolated SQL suites, six
SQLite schema checks, TypeScript, Expo lint and web export passed. Independent
review covered the server permission and receipt path and SQLite issuance and
restore protection.

Package startup keeps hosted synchronization disabled. The tested cutover
uses approved empty synthetic workspaces. The hosted pilot still requires an
approved enrollment, current-project reconciliation and a legacy portable
backup check for workspaces that predate numbering. Replacement devices still
need full verified financial recovery before getting usable numbering authority.
Next close the standalone document preferences path and remaining essential
commands, then project authoritative downloads into the financial tables.

## Invoice and purchase number reservations

Migration 037 adds private PostgreSQL allocation for bounded invoice and
purchase number ranges. The current billing device and generation own each
reservation. Exact retries return the original range and frozen prefix.
Businesses allocate independently. Cloud numbering stays above prior ranges
on transfer, including when an old device was lost.

Independent review covered range collisions and transfer. The isolated
reservation fixture verified 60-number allocation, exact retry, shared prefix
safety, business independence, exhaustion and old-generation rejection. All
36 SQL suites and six SQLite-to-PostgreSQL scenarios passed. The app code
remains at the checkpoint that passed 560 Jest tests and web export.

Migration 038 binds a reserved number to the exact server posting, including
the invoice child of a cash sale. The claim and the financial effects commit
together. The private posting function verifies the document number in the
sealed receipt. The expanded SQL fixture covered reserved purchases and cash
sales, exact receipt replay, duplicate-claim rejection and posting rollback.

The app still uses the existing SQLite number allocator. The reservation and
posting functions are private. Next connect verified local and cloud numbering
reconciliation, persist and consume verified ranges in SQLite, transport them
through delivery and check the exact number in the app's receipt validation.
Replacement-device number authority, full financial projection and hosted
pilot acceptance remain open.

## Warehouse, catalog lifecycle and business profile

Migrations 033–035 were published at `acec19b` after starting from
`2aa4455`. They extend
the existing executor to mapped warehouse edits, default selection, archive
and restore, category and catalog archive and restore, and shared business
profile edits. The Warehouse Settings screen now exposes restore. Default
selection checks the previously selected warehouse and updates the settings
row and the active default flag together.

Warehouse archival checks stock positions, movement totals, drafts and
default status. Catalog and category lifecycle preserves mapped identities
and historical document lines. The shared business profile includes contact
details, invoice prefix, invoice text and default tax. The server preserves
ownership, currency, cloud-only preferences and posted financial records.
Business logos and catalog images still need the private attachment path.
The separate document preferences command and document number authority
remain open.

Validation through 035 passed 560 application tests across 46 suites,
35 isolated SQL suites, six SQLite-to-PostgreSQL integration scenarios,
TypeScript, Expo lint and production web export. The integration fixtures
verified restart and lost-response recovery, conflict rejection, sealed
receipt replay, and preservation of inventory and financial history.

Warehouse, category, catalog and business settings use captured profile
comparisons. An authoritative change that returns to identical values is
outside that comparison. Historical queued edits without an original
profile still require review. Hosted delivery remains gated.

## Party profile updates

Migration 029 adds mapped customer and supplier edits. SQLite captures the
original and completed profiles in the same transaction as the change and
outbox entry. PostgreSQL compares the original normalized profile and
version under the business lock, applies only changed editable fields,
then seals the updated authoritative record. Receipts cross-check the
mapped identity, version and business. Conflicts retain the local intent
and sanitized expected and server version numbers. The current per-business
queue pauses later work in that business after a conflict. Older edits
without a frozen original profile require review.

The file-backed SQLite and isolated PostgreSQL harness passed four
scenarios. The party fixture confirmed two consecutive offline edits per
party across restart, checked versions 1 → 2 → 3, and recovered a lost
response with the original operation ID. A server-side conflict retained
the authoritative profile. Financial reports and posted journals were
unchanged. All 30 isolated PostgreSQL suites, 557 application tests across
46 suites, six SQLite checks, TypeScript, lint and web export passed.

The read-only Chrome audit confirmed the hosted Free project still lists
the two Firebase history rows and only the Firebase session Edge Function.
The inventory did not show versioned sync RPCs or a private attachment
gateway. The hosted rollout remains gated pending definition reconciliation,
security acceptance and synthetic pilot authorization.
[Hosted readiness evidence](PRE_SYNC_READINESS.md).

Migration 030 adds mapped category and unit edits. Migration 031 adds
catalog profile edits for products and services. Both compare a frozen
profile against the locked server record before updating. Lookups have no
local version, and catalog versions can differ after historical purchases,
so these commands use profile equality. A server edit that returns a
record to the same values is outside that comparison. Catalog images and
inventory tracking changes remain outside the profile edit adapter.

Migration 032 adds mapped customer and supplier archive and restore. It
compares the captured profile, version and lifecycle state. Archival
checks drafts, outstanding posted documents and ledger balances.
Original sealed receipts survive later lifecycle transitions.

Through migration 032, all four SQLite-to-PostgreSQL fixtures, 32 isolated
SQL suites and 559 application tests across 46 suites passed. The party
fixture verified four archive or restore transitions, blocked archival
with outstanding balances and replayed the original archive receipt after
restore. TypeScript, lint, web export and the staged source scan passed.

Migration 036 adds standalone customer and supplier category assignment
and clearing. It reuses the mapped contact profile and version check, with
a category-only patch and an active same-business category check for the
appropriate contact kind. Previously queued assignments that lack an
original profile require review.

Through 036, all 560 application tests, 35 isolated SQL suites and six
SQLite-to-PostgreSQL scenarios passed. The party fixture confirmed both
assignment and clearing for each contact kind. Independent review caught
an archived-category parity issue and the final SQL and integration runs
included the fix. TypeScript, lint and web export passed. The two web
export scan matches were the configured public Firebase API key and
Supabase publishable key.

## Inventory and opening delivery

The starting branch and remote matched `6c3688a`. Migrations 025–027
extend the existing receipt executor to inventory, opening balances,
warehouses, variants, categories and units. New stock captures freeze
the resulting inventory positions. PostgreSQL computes movements using
its own quantity and cost rules and rolls back when an expected movement
or position differs. Older stock captures compare movements and journals.
Historical variant creates that lack frozen product and link evidence and
zero-quantity inventory openings remain queued for review.

The three file-backed SQLite and isolated PostgreSQL integration fixtures
passed. The stock fixture confirmed five inventory commands with six
movement mappings. The two warehouse balances were 2,000 quantity milli
at 281 minor units and 750 at 105. The fixture covered independent variant
stock, mapped warehouse and lookup records, five rejected postings,
immutable replay and restart. The opening fixture confirmed eight opening
entries, two cash settlements and two advance applications. Its 12
posted journals, full trial balance and financial report totals agreed.
Both new fixtures recovered a lost response using the original operation ID.
The inventory and opening checkpoint was published as `27f5596`.

The financial receipt transport now enforces a 1 MiB decoded byte limit
while reading. It cancels the stream on overflow or account/attempt changes.
Eight focused tests cover bounded consumption. The application regression
passed 556 tests across 46 suites. TypeScript, Expo lint, web export, six
SQLite schema checks, and all 30 PostgreSQL suites through 027 passed.
The transport checkpoint was published as `21de695`.

Migration 028 adds accounting period close, reopen and re-close through
the existing sync worker. It checks the expected period ID before mutation.
The isolated fixture verified that the same period retains its identity
through all three transitions, a mismatched ID leaves the period reopened,
and the original close receipt remains sealed. All three integration
fixtures and all 30 SQL suites passed through 028.

The next command work is mapped master updates and lifecycle operations.
Start with customer and supplier edits. Capture the original row alongside
the completed row in the posting transaction so PostgreSQL can compare
the previous values before applying each immutable update.
Authoritative numbering, incremental production projection, writable
recovery, hosted attachment delivery, pilot authorization and native
acceptance remain open. Hosted eligibility stays disabled.

## Codex handover — December 9, 2026

The inherited worktree contained 48 tracked changes and 32 untracked files,
with no staged edits. Both `feature/sync-foundation` and its GitHub branch
pointed to `e43b566` at handover. The inherited application baseline
reproduced 538 passing tests across 43 suites. TypeScript, Expo lint, web
export, six SQLite schema checks, 12 Node revocation checks, and Git
whitespace checks passed.

Independent review and local regression work addressed these cases:

- Migration 021 selects the receipt line protocol from the immutable prepared
  bindings. The adapter also handles the legacy cash-sale child identity and
  the additive null column in already-issued v1 effects. Earlier migrations
  and sealed receipts remain part of the upgrade path.
- Purchase preparation derives line order from the original captured input.
  Unordered SQLite evidence cannot change the catalog price selected by a
  historical duplicate-line purchase.
- Incremental staging rejects cursor advancement past the last returned
  revision and cannot mix feed rows into an unfinished materialized snapshot.
  Switching into a partially recovered business and posting to it are gated
  across restart.
- Attachment downloads reserve workspace capacity before transport. The
  reservation survives restart, and manual additions share the quota.

The expanded application regression passed 547 tests across 44 suites. The
final recovery and attachment entry-point checks passed 66 tests across four
targeted suites. TypeScript, Expo lint and the web export passed after those
entry-point changes.

The disposable PostgreSQL 17.12 run passed 30 SQL suites through migration
021. This included 14 historical, three production synchronization, and 13
post-upgrade suites. The SQLite-to-PostgreSQL harness confirmed 15
operations and retained 67 identity mappings after restart. Financial reports
matched, response loss recovered using the original operation ID with one
post, and the deliberate receipt discrepancy stayed in review. The loopback
run used 47 RPCs over 10.36 seconds, with 27,705 request-body bytes and
222,020 response-body bytes. Gitleaks 8.30.1 found zero staged-source leaks.
Export detections matched Firebase and Supabase public client configuration.

The production runtime still reports local saving. Draft PR #6 targets
`feature/supabase-readiness`. Hosted migration reconciliation and authorized
pilot acceptance are required before activation. The private attachment path
also needs device-authorized metadata reservation and finalization under
the existing write fence. Receipt reads need a byte limit enforced during
consumption before low-memory mobile acceptance.

The handover checkpoint was published as `514f3df` to the existing feature
branch and draft PR #6. Migration 022 extends the same command executor to
owner deposits and withdrawals through the app's `owner.adjust` entry point.
The mapped cash account and exact journal lines reconcile. Owner notes are
preserved in the immutable command payload. The isolated parity harness
confirmed 17 operations and 71 mappings after restart. Cash and equity moved
by the exact expected amount, with profit unchanged. The rejection test for
insufficient funds left neither a journal nor a receipt. All 30 SQL suites
passed through 022, and 547 application tests, lint, typecheck and web export
passed. The command checkpoint was published as `d932181`.
Fresh-device projection still needs to restore owner notes and
distinguish drawings from contributed capital.

Financial delivery now reconciles a successful post from the sealed receipt
returned by the executor. The adapter still queries the original operation
ID before posting and uses that lookup to recover a lost response. The same
17-operation loopback scenario fell from 53 to 37 RPCs. Request bodies fell
from 30,392 to 26,888 bytes and response bodies from 236,631 to 126,988 bytes.
All 17 confirmations, 71 mappings, the retained discrepancy, and the lost
response check passed. This measurement covers local PostgreSQL and loopback
HTTP. The transport checkpoint was published as `9ba34a6`.

Migration 023 adds financial-account creation. The isolated harness creates
a bank account, persists its canonical mapping, and posts owner adjustments
to that account. The server bank balance and local financial reports agree.
Receipt validation cross-checks the account identity, scoped row and result
before saving its mapping. The application suite passed 548 tests across 45
suites. TypeScript, lint, web export and all 30 isolated SQL suites passed.
The loopback financial harness confirmed 18 operations and retained 73
identity mappings after restart.

The account creation checkpoint was published as `f0ee565`. Migration 024
also delivers account transfers between mapped accounts. The SQLite transfer
and its source journal map to the posted PostgreSQL journal. The loopback
fixture transfers 1,700 minor units from a newly mapped bank account, verifies
the resulting 2,300 bank balance, and preserves total cash, equity and profit
across the transfer. The exact debit and credit sides reconcile before local
confirmation. The migration 024 suite passed all 30 isolated PostgreSQL suites.
The loopback harness confirmed 19 operations and retained 76 mappings after
restart. It used 41 RPCs and preserved lost-response recovery and discrepancy
handling. The application suite passed 548 tests across 45 suites. The transfer
checkpoint was published as `c7722c1`.

The corrected 500-command loopback load passed on the migration 023
checkpoint. It issued 1,000 RPCs and transferred 667,984 request-body bytes and
2,684,148 response-body bytes in 290.3 seconds. The previously recorded
three-request path used 1,500 RPCs with the same command mix. The rerun
followed an initial harness timeout and corrected the expected distinct line
count for the extra invoices. The load evidence covers a disposable local
database. Hosted and mobile traffic measurements remain pending.

Continue with stock and opening-entry delivery. The next stock adapter should
start from the existing `stockService` outbox inputs, frozen stock movements,
and server `opening_stock` and `stock_adjust` commands. Document numbering
needs offline authority and consistent recovery. The existing incremental
feed still needs full financial projection.

| Release gate | Handover status |
| --- | --- |
| Local database | Locally verified with SQLite schema and posting tests |
| Essential command coverage | Incomplete across account, stock, opening and lifecycle commands |
| Document numbering | Incomplete. Local sequences work and cloud authority is pending |
| Financial reconciliation | Locally verified for the existing receipt adapter subset |
| Device authorization | Implemented in the migration and adapter. Hosted and native transfer are pending |
| Incremental downloads | Locally verified for transactional staging and cursor checks. Live projection is incomplete |
| Cloud recovery | Incomplete. The supported projection stays gated and read-only |
| Attachments | Locally verified scheduling and quota enforcement. Private hosted transfer is incomplete |
| Authentication | Existing hosted Firebase email sign-up and login evidence applies to Phase 3E. Genuine Google and password recovery acceptance are pending |
| Hosted security | Blocked pending administrative access, migration reconciliation and authorized pilot |
| Automatic synchronization | Incomplete. Runtime hosted delivery is disabled |
| Network optimization | Incomplete. Available measurements use loopback only |
| User experience | Implemented local saving status. Hosted saving, native accessibility and responsive acceptance are pending |
| Native encryption | Incomplete |
| Android | Blocked for installed-app acceptance on this host. No Android SDK or device was available |
| iOS | Blocked for installed-app acceptance. No Xcode or iOS device was available |
| Release | Incomplete |

Public plan limits checked December 9. Supabase Free lists a 500 MB database,
1 GB file storage, 5 GB egress, and 5 GB cached egress. Expo Free lists 15
Android and 15 iOS builds. Firebase offers the Spark plan without a payment
method. Current project quota usage was unavailable in this handover.
Public store enrollment costs US$25 once for Google Play and US$99 per
membership year for Apple's Developer Program.
[Supabase pricing](https://supabase.com/pricing) ·
[Expo pricing](https://expo.dev/pricing) ·
[Firebase pricing](https://firebase.google.com/pricing) ·
[Google Play registration](https://support.google.com/googleplay/android-developer/answer/6112435) ·
[Apple Developer enrollment](https://developer.apple.com/programs/enroll/).

## Phase 4C engineering checkpoint — December 9, 2026

### Initial-release creation scope

Ordinary creation of customer refunds, supplier purchase returns, and opening-advance
refunds is intentionally excluded from the initial release. The existing service,
historical data, correction/receipt formats, outbox commands and adapter compatibility
remain intact; no records or pending operations were rewritten or removed. The refund
creation route is removed, purchase returns are absent from the creation form
and navigation, and opening advances can only be applied to an existing invoice or
purchase. Supported sales returns remain available, including reducing outstanding
balances and producing correctly accounted customer credit.

Repeated compatible product/service selections in sales and purchases now consolidate
at entry by quantity. Same-item selections with incompatible price, discount, tax or
warehouse configuration fail clearly; variants remain independent. This changes only
new form entry, not stored lines, historical receipts or sync identity semantics.

December 9 validation: **538 tests / 43 suites**, TypeScript, Expo lint, production web export and Git
whitespace checks passed. A separate essential-scope SQLite fixture checks merged
purchase/invoice lines, an unpaid sales return, paid sales-return credit, balanced
reports and persistence after restart without a refund or purchase return. Historical
golden fixtures retain their original financial constants. No fresh browser/native
or hosted acceptance is claimed for these entry changes.

Current branch: `feature/sync-foundation`, based on Phase 3F `6dbf4ad`. Prior
draft PRs #1–#5 remain preserved. The SQLite outbox, frozen posting evidence,
prepared requests, stable mappings, bounded worker, production adapter, device/feed
SQL, download staging, attachment transfer module and passive English/Urdu save
status are implemented. Hosted financial sync eligibility is empty, and full
fresh-device recovery is read-only/incomplete. This is not completed automatic
cross-device sync.

Published [draft PR #6](https://github.com/UzairUmair/TradeBase/pull/6), targeting
`feature/supabase-readiness`. Implementation commits: `4a901d5`, `2b0060b`,
`d674446`; reports/evidence: `e627cb6`. See
[publication receipt](evidence/phase4/publication-receipt.json). All six PRs remain
drafts/unmerged; no default branch or hosted definitions were changed.

Read [Phase 4 A–O status](PHASE4_COMPLETION_REPORT.md),
[architecture](AUTOMATIC_SYNC_ARCHITECTURE.md),
[coverage](PHASE4_COMMAND_COVERAGE.md) and
[local test/performance evidence](PHASE4_SYNC_TEST_REPORT.md).
The latest synthetic harness passed through file-backed SQLite, the worker,
production adapter and isolated native PostgreSQL: 15 operations confirmed, 67
mappings persisted, and one intentionally tampered effect retained for review after
restart. Duplicate catalog lines in purchases and invoices received distinct line
identities. Sales and purchase returns bind each returned row to its original document
line; purchase-return costs are retained and applied sequentially for repeated catalog
items. A restocked sales return, customer refund from returned credit, cash-sale
descendants and exact local/PostgreSQL report parity also passed. A lost post response
recovered by querying the original operation ID without reposting the financial
command. The latest 47-request loopback run measured 27,705 request-body, 4,517
request-header, 221,944 response-body and 8,336 response-header bytes over 8.0
seconds. The separate
500-command synthetic load remains 1,500 RPCs over 270.6 seconds. These are neither
TLS nor hosted/mobile measurements.

Independent security review found authenticated legacy financial and master writes
bypassed device-generation checks. A second-party review then found and fixed
membership/ownership mutation bypasses, a Storage read-policy regression, enrollment
serialization, and helper ACL exposure in local migration 018. Updated isolated
PostgreSQL suites, historical/post-upgrade suites, lint and typecheck passed. The
review and limits are recorded in
[the device-fence review](evidence/phase4c/device-fence-review.md). Migrations 018–020
have not been deployed, so the hosted pilot remains ineligible. See also the initial
[security review](evidence/phase4b/security-review.md) and
[financial review](evidence/phase4b/financial-review.md).

The December 9 review corrections are now in the dirty local checkpoint: pending
device registrations no longer fence legacy writes until owner approval advances the
business generation; invoice and purchase-return moving-average allocation uses the
same client-line order locally and on the server; and the local return-cost migration
backfills only unambiguous historical stock matches, retaining unknown values as NULL.
Duplicate-purchase receipt replay now preserves the original receipt and newer catalog
price instead of reapplying the old purchase's last-line price. Added SQLite tests
cover fractional invoice cost ordering and conservative historical return-cost
backfill. The isolated PostgreSQL harness passed all 14 historical, 3 production-sync,
and 13 post-upgrade suites with migrations 015–020; all 30 checks passed. The repeat
purchase retry also preserves its immutable receipt and current catalog price. See
[review-correction validation evidence](evidence/phase4c/review-corrections-validation.json).
No hosted migration or traffic was used.

The ignored `.env.local` and generated web bundle were scanned without printing
credential values. The two Gitleaks bundle hits map only to `EXPO_PUBLIC_*` client
configuration; no privileged variable names were present. These are public client
settings, not proof of hosted synchronization acceptance.

Attachment intents now wake the existing scheduler after commit; rollback discards
the wakeup. Its attachment worker remains disabled by policy and a denied transport.
Accepted local test policies exercise bounded batch continuation, durable backoff,
idle without polling and interruption/restart. HTTP/body reads have 25-second
bounds; stop settles even for an abort-ignoring transport, and late completions
cannot progress or confirm. Runtime account/foreground/connection
transitions stop the old instance. Gateway acceptance and verified entity mappings
are still required before delivery can be enabled.

Next engineering: implement full financial recovery and document sequence authority;
complete the accepted attachment mapping/gateway policy; and reconcile hosted/Auth/gateway/native blockers. Preserve the
disabled hosted gate.

Phase 4C validation before the December 9 scope edits: **526 tests / 43 suites**, TypeScript, Expo lint, six Python
SQLite schema checks through migration 11, isolated SQL historical/production/post-upgrade
suites, and the updated duplicate-return production adapter harness pass. Earlier web export and 12 Node
revocation tests remain valid for their unchanged code. The browser smoke check
verified only signed-out deep-link protection. The Supabase dashboard requested
login; no hosted operation occurred. No Android or iOS synchronization acceptance is
claimed.

The remaining sections preserve the Phase 3F publication and recovery evidence.

Historical Phase 3F checkpoint, December 8, 2026: `feature/supabase-readiness`, created
from clean authentication checkpoint `447863c`. Preserve stacked draft PRs #1–#4.
No merge, default-branch push, reset, real-ledger upload or destructive cleanup is
authorized. The exact destructive manifest is empty; no deletion approval is needed
or requested for this audit-only result.

## Phase 3F current state

Published [draft PR #5](https://github.com/UzairUmair/TradeBase/pull/5) targets
`feature/account-multi-business`. Tooling commit `4cfb05d` and report/evidence commit
`faa8ef8` are pushed to `origin/feature/supabase-readiness`; this publication receipt
follows separately. PRs #1–#4 remain open drafts/unmerged. The final prospective
source scan includes 844 files and zero Gitleaks findings. No default branch was
changed. See [publication receipt](evidence/phase3f/publication-receipt.json).

Read [resource inventory](SUPABASE_RESOURCE_INVENTORY.md),
[cleanup/recovery report and A–O matrix](SUPABASE_CLEANUP_REPORT.md), and
[pre-sync readiness](PRE_SYNC_READINESS.md). Hosted Chrome inspection found 32
application tables, 65 routines, 207 constraints, 76 indexes, 42 application
triggers, 47 policies, 187 selected table grants and 890 dependency edges. Managed
objects are separately enumerated. All 25 public tables have RLS; the audit found
zero anonymous application-table privileges, direct client financial-write grants,
invalid indexes, unvalidated constraints or aggregate financial/ownership violations.

Retain all seven Auth accounts, four Firebase mappings/reservations, 15 businesses,
17 memberships, historical migrations, the private bucket and sole 68-byte object.
Four businesses have exact regression-fixture provenance; eleven lack equivalent
fixture provenance and remain protected. No safe cleanup candidate was established.
No hosted definitions, application records, memberships or Storage bytes changed.
Ordinary supported-API audit logins/downloads/reports and session logout occurred;
zero emails were sent. No new project, paid feature or billing change occurred.

Exact catalog and all 484 application records across 32 tables were encrypted with
current-user Windows DPAPI outside Git. All 65 routine digests verify against the
server; source comparison allows only reviewed indentation in nine 001 routines
and line endings. Recovery into new local PostgreSQL verified every row/field and
all application FKs. A second local rehearsal applied 009–012 to restored hosted
records and preserved every original field/FK: `tradebase_test_recovery_c0512d0e2171`.
The sole Storage object was downloaded through its API, encrypted and independently
decrypted/hash-checked. These are not full hosted Auth/Storage disaster recovery:
Auth consists only of ID/email stubs, Storage restore is unexecuted, configuration/
secret recreation and portable DPAPI recovery remain unverified. Keep the local
restored plaintext working databases behind the retained cluster's ACL/password.

Private folder: approved `Temp/opencode/phase3f-private`, protected ACL. Scripts
under `scripts/phase3f/` contain no captures. The owned loopback capture sink was
stopped and all five owned Chrome audit tabs closed. Restart only when needed. Capture exact result-cell
`textContent`, never `innerText` (which collapses definition whitespace).

Hosted migrations remain 001–008 + Firebase definitions with only the two
dashboard-generated history records described below. 009–012 and the gateway
remain undeployed. Do not blindly replay history. Historical 014 directly deletes
managed `auth.sessions`; it is now an explicit supported-API compliance blocker.
Preserve 014/tests; replace it in a new reviewed migration plus supported Auth
administrative orchestration before hosted revocation acceptance. No such managed
mutation was invoked during this audit.

Legacy Storage reused-URL revocation still has retained `strictRawFailure=true`;
the fixture/regression was preserved and not rerun through membership mutations.
The prospective protected-object gateway does not revoke previously downloaded
bytes. Restricted roles and PowerSync remain inactive. No sync implementation,
Gate A, native acceptance or pilot acceptance is claimed.

Fresh Phase 3F baseline checks: 463 tests/37 suites, TypeScript, Expo lint, web
export, all 14 native SQL suites (`tradebase_test_firebase_ce07459a3a35`), upgrade
runner, bridge/header checks and 36 gateway handler checks passed. Six fresh hosted
bridge denial/preflight checks passed. Fresh hosted golden report checks passed
exact financial constants, server reconciliation and account/anonymous denial;
see `docs/evidence/phase3f/hosted-financial-checks.json`. No financial command was
posted for that run. Native/Google/recovery acceptance remains open. Firebase
Console still denies current Google-account project access; recovery needs a
specifically authorized recipient/inbox before any email request.

Supabase usage shows Free, no exceeded quotas: dashboard 28.68 MB versus SQL
14,644,915 bytes (different scope/timing), application relations 1,835,008 bytes.
No exact duplicate indexes; 28 strict FK-index diagnostics need measured plans.
Zero disk released and zero cost savings claimed. Next work is supported Auth
recovery/revocation, reviewed history/gateway rollout, parity/transport contract
closure and genuine Google/native/device evidence within their existing gates.

## Phase 3E retained implementation and acceptance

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
