# Cloud recovery production checkpoint

17 December 2026 · feature/cloud-recovery-live · based on reviewed integration commit 03cfb45.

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
| Expenses | Financial command delivery exists. Normal-workspace recovery has no authoritative expense projection yet. This blocks the requested hosted golden fixture from passing end to end. The expense command sends the local title as the reason. The snapshot carries the document and journal, while its allowlist excludes the original operation payload. A recovery contract has to reconcile the stored command evidence and account for historic fields that never reached the cloud. |
| Journals and corrections | Supported trade, payment and capital journals are checked before publication. Historical cancellations and sales returns have dedicated server workflows. Their financial corrections still need full projection and reconciliation coverage. |
| Numbering and billing | Original posted invoice and purchase numbers are preserved. The V2 receipt applies new ranges and authority atomically. Session rotation after the server commits, old-phone release, and stale snapshot refresh still need installed-app acceptance. |
| Drafts and estimates | Complete cloud contract and recovery remain unverified. |
| Finalized PDFs, purchase documents, scans and expense attachments | Private R2 upload and retrieval gateway has synthetic tests. Metadata hydration and original file retrieval through the installed app remain unverified. |

## Hosted observations

- Neon project muddy-silence-62513061, branch production, database tradebase_live, PostgreSQL 18.7. Catalog inspection found the recovery snapshot wrapper. Financial document due-date storage, billing replacement V2 and its owner-preview wrapper were absent.
- The explicitly selected Cloudflare account reports tradebase-pilot version 78db5876-b591-496a-a1cd-73df634a79c1 serving 100% of traffic. Automatic device enrollment has value true with a 1970 provisioning cutoff. The V2 billing switch was absent. This verifies deployment configuration. It does not establish end-to-end ordinary-user acceptance.
- Two independent pre-existing Firebase QA accounts signed in, exchanged Worker sessions, listed memberships and fetched their own correctly scoped snapshots from that deployment. Both cross-account snapshot requests returned 403 and exposed zero rows. Missing and invalid Firebase bearer probes returned 401. New business provisioning and offline financial upload were outside this hosted smoke.
- Cloudflare returned one Worker in the target account. Only tradebase-pilot binds TRADEBASE_FILES to tradebase-pilot-files. The managed public domain is disabled and no custom domain is registered. The two QA snapshots contained no eligible fixture attachment in the inspected pages, so hosted file download and foreign-file denial remain unverified. Direct S3 credential inventories were outside this inspection.
- The original PKR 16,000 invoice is unconfirmed. The earlier same-amount test used a synthetic fixture. The available Android emulator does not identify the original phone or its account, business, operation and document evidence. No record was recreated, and no phone data was reset.

## Verification boundary

- Application Jest passed 718 tests in 60 suites, including atomic publication rollback, normal workspace opening with posting blocked, and resuming history from the saved page. Worker tests passed 16 cases. Six SQLite schema tests, TypeScript, Expo lint, web export, Wrangler dry run and Git whitespace checks passed.
- Isolated billing SQL V1 and V2 and both private attachment gateway passes succeeded. The native PostgreSQL 17 test used the same owner preview and confirmation call as the app, lost a replacement response, reopened SQLite, retried the original intent, then confirmed a new payment and invoice. Separate native concurrency proved one competing stock write and one result for duplicate operation delivery.
- The package installed on the available QA emulator is app.tradebase.mobile 0.1.0 (15) with read-only cloud recovery. The existing APK's SHA-256 is b100891f37b458e350849e75cf5d41e59aca154f3c7ec1962a29dc9aaa3222a9. See the [Build 15 record](evidence/build15/README.md) for its signer and deployed source at that checkpoint.
- Two-device automatic synchronization, the hosted golden ledger, a signed integration APK and a combined Claude Code APK remain open.

Release decision is NO-GO. Next implement authoritative recovery for the golden fixture's expense, then verify the entire fixture from original SQLite through the restricted PostgreSQL runtime into recovered SQLite. Follow with corrections, remaining record families and a session-rotation-safe receipt replay and stale-snapshot refresh. Rehearse the resulting migration chain, establish a production recovery point and verify existing APK compatibility before enabling V2 on the existing Worker. Repeat the workflow using two authorized Firebase QA accounts and two Android installations, including offline numbering and private file denial across accounts.
