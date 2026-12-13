# Build 13 · internal test only · 13 December 2026

Source 4ff81ef on feature/sync-foundation. Release blocked pending original-device queue diagnosis, writable recovery and multi-device acceptance. No changes to cloud data, billing grants or hosted code. Keep the original app installed and its data intact.

## Defect register

The numbers refer to the 14 Android screenshots in filename order. Owner images and identifiers stay outside Git.

| Screen | Finding and disposition |
| --- | --- |
| 01 Business · /businesses · P0 | The wording predates Build 12. The picker distinguishes local workspaces from read-only history. A completed download could stay stale indefinitely. Added explicit refresh, staging and guarded atomic replacement. Billing transfer remains blocked. |
| 02 Settings · /settings · P2 | Advanced links remain dense. Grouping and translation need further work. |
| 03 Profile · /settings/business-edit · P1 | Removed the blanket local-save message. No implied confirmation for files. |
| 04 Logo · /settings/business-edit · P1 | File extension matching rejected opaque provider names. Use inspected bytes and retain decoding, re-encoding and size limits. The exact provider failure and R2 round trip remain unverified. |
| 05 Catalog · /settings/catalog · P2 | Replaced the long introduction and permanent reload action with localized controls and conditional retry. Secondary actions still need translation. |
| 06 Preferences · /settings/invoice · P2 | Multiple destinations for numbering and tax remain. |
| 07 Customers · /customers · P2 | Added missing All translation in both languages. Empty-state polish remains. |
| 08 Suppliers · /suppliers · P2 | Inconsistent add action and empty state remain. |
| 09 New invoice · /invoices/new · P1 | Payment and stock posting regression tested locally. Keyboard and layout checks still needed. |
| 10 Bills · /invoices · P1 | Added missing document search, filter and empty state translations. |
| 11 Detail · /invoices/[id] · P2 | Omit zero adjustments, localize totals and expose the preview and sharing route. |
| 12 Cancellation · /invoices/[id] · P1 | Paid bills show payment guidance. Other corrections require opening the action first. Original financial restrictions retained. |
| 13 Quotations · /quotations · P1 | Added search, drafts and empty-state translations. |
| 14 Dashboard · /(tabs) · P0 | Added Received translations, visible storage status, pending count and support code. Check upload wakes the scheduler without skipping checks. |

## Read-only investigation

Worker health responded with version 1. Cloudflare reported deployment 78db5876-b591-496a-a1cd-73df634a79c1 at 100%, automatic enrollment enabled, provisioning cutoff 1970, R2 binding TRADEBASE_FILES and managed public domain disabled. Database connection secrets were not read. Neon default production branch, tradebase_live, contained the session, snapshot, enrollment and financial objects. No authoritative schema version was established. This does not prove the Worker secret points to this branch.

The two name matches each had an active owner membership, identity mapping, one catalog item and two command receipts. One was archived. Neither had financial documents, payments, stock movements, journal entries, attachments or number claims. Name matching alone cannot prove device identity. The active match had a billing grant, two reservations and only business_init and catalog_create receipts. The queue processes the oldest outstanding parent first. Inspect its category and error before attributing a missing invoice to a specific failure. Never recreate financial records from a screenshot.

## Acceptance still required

1. Update in place. On the original phone inspect Home and Check upload. Keep pending data on the phone. Record only the category, count and support code.
2. On a disposable business verify an opening stock receipt followed by a numbered cash sale. Reconnect twice. Compare invoice ID, original number, allocations, stock and journal balances.
3. Sign in on a fresh installation, refresh history and verify matching records. Test billing handover only after full hydration, numbering and old-device fencing. Check another user cannot read or export these records.
4. Verify logo processing, private upload, download and replacement. Test all ten templates, shared files, RTL, control sizes, slow paths and hardware launchers. Capture each outstanding route on synthetic data.

## Validation

- Android 0.1.0 (13), app.tradebase.mobile, arm64-v8a and x86_64. Gradle release variant signed with the prior internal debug certificate. APK at %LOCALAPPDATA%/TradeBaseBuild/artifacts/TradeBase-0.1.0-recovery-build13.apk, 68,747,774 bytes.
- SHA-256 db02ce4aa9db27e021832a8021ab88f02c65b6ae4cbabd4f385fa0b2b7012e6c. Certificate SHA-256 fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c. Native bundle contains the intended workers.dev endpoint.
- Standard Jest run 644/644 across 52 suites in 179.92 s. The prior invocation using production environment overrides failed 166 tests, including React act and account mocks. The production web export was checked separately. TypeScript, Expo lint, Git whitespace, 6 SQLite checks and 10 Worker tests passed. Targeted secret patterns found no matches in changes or export assets. No isolated PostgreSQL migration run.
- A simulated lost second page kept the old confirmed cache readable, then completed on retry. No device authority or outgoing posts appeared in recovery. Local cash sale repeated the same operation, with PKR 16,000 cash and revenue, 9,600 cost, 6,400 profit and four units left. Command preparation succeeded using controlled mappings. The existing broader ledger fixture checks profit PKR 1,700 and cash PKR 88,100 after returns. No claim of hosted receipt validation for either fixture.
- Web sign-in, registration and reset had no horizontal document overflow from 320 to 768 px across five widths per language. [English](web-sign-in-390.png) · [Urdu](ur-sign-in-390.png). Screenshots here use synthetic data. The full set of paired owner-screen retests remains outstanding.
- Android 36 disposable receiver, 320 × 640. adb install -r reported Success, package changed 12 → 13. No reset. [Splash](launch.png) and [sign-in](picker.png) rendered without Metro. Cold start am start -W timed out at 14,378 ms before sign-in rendered. Repeated com.android.systemui ANR on the emulator prevented reliable QA sign-in. Session retention, Google sign-in, end-to-end recovery and performance acceptance remain open.
