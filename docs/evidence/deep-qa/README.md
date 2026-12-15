# TradeBase deep QA — 13 December 2026

## Release decision

**NO-GO for public release.** The signed internal APK can be used for controlled owner testing. The original phone's upload queue, a second authorized installation, and usable Android UI automation are still needed to confirm current hosted behavior.

## Baseline and inventory

- Baseline APK 0.1.0 (13), source 4ff81ef. The feature branch and remote matched at 31ff24a before this pass.
- Android 16, API 36, x86-64 emulator serial emulator-5554. The QA installation reported code 10. Updated it in place to 13 at 320 × 640 and 160 dpi. Android reported app launch success in 8,529 ms. This is one launch observation. It did not establish time to first usable screen.
- Android System UI hung repeatedly with both software and host graphics, including while the system launcher was visible. Logcat identified com.android.systemui. Tried dismissing the dialog, restarting the app and using a larger display. [Observed launcher and Android dialog](android-system-ui.png).
- [180 route files](route-files.txt) establish the screen inventory from source. This includes route aliases and special-purpose files. The list does not establish that 180 distinct screens or all their actions were reached.

## Findings and regressions

| Priority | Finding | Result |
| --- | --- | --- |
| P0 | Missing original invoice cloud copy | Prior Neon check found only business setup and catalog receipts for the active match. Original device queue is still required to identify the failing command. Leave its app data intact. |
| P0 | Fresh authorized recovery and billing transfer | The emulator failed during interactive verification. An additional browser QA sign-in attempt was blocked by automatic execution review on the step that would load stored credentials. Owner sign-in and recovery remain open. |
| P1 | Android QA unavailable intermittently | Reproduced the Android System UI hang on the QA AVD. No confirmed TradeBase crash was established by this reproduction. |
| P2 | Raw document status in localized detail | Reused the translated status badge from document lists. Detail now distinguishes walk-in sales from a named customer whose record is unavailable. Retest English and Urdu detail screens when login is available. |

## Financial acceptance

The exact six-step fixture now asserts the dashboard and both khata projections as well as the SQLite report. Tested before the existing sales-return and refund scenario. The return scenario still checks close and reopen.

| Metric | Verified value |
| --- | ---: |
| Stock | 90 units |
| Inventory | PKR 72,000 |
| Sales | PKR 12,000 |
| Cash received from customer | PKR 12,000 |
| Cost of goods sold | PKR 8,000 |
| Gross profit | PKR 4,000 |
| Operating expenses | PKR 1,500 |
| Net profit | PKR 2,500 |
| Cash | PKR 90,500 |
| Receivables | PKR 0 |
| Payables | PKR 60,000 |
| Assets | PKR 162,500 |
| Liabilities | PKR 60,000 |
| Equity | PKR 102,500 |

The separate PKR 16,000 walk-in regression checks one receipt, one revenue effect, balanced journals, 20 → 4 stock and preparation of upload commands. Both fixtures are local SQLite evidence. Neon and recovered-device parity for these exact runs remains outstanding.

## Documents and security

All ten invoice templates rendered offline in Chromium. Each produced a parseable one-page PDF and a PNG. Each document displayed the original synthetic number, PKR 19,000 total and PKR 14,000 balance. [Urdu-English output](invoice-urdu.png). All-template native PDF/image export and WhatsApp handoff remain open.

Ten Worker tests passed, including bounded account-scoped reads, invalid file handling, interrupted uploads, checksum verification and access changes. These use synthetic test doubles. Live signed-in R2 upload, readback, cross-account isolation and revocation remain open. No original user records were used to create new test data.

## Remaining device checks

1. Capture the original phone pending category and support code from Home → Check upload. Trace the oldest pending command through the authoritative receipt path.
2. On a responsive disposable Android installation sign in, provision a synthetic business, post offline, reconnect twice and compare invoice numbers, journals, stock and payments. Sign in on a fresh installation and compare confirmed data. Verify second-account isolation and billing handover.
3. Complete the route-by-route UI and accessibility audit, native sharing, live R2 and physical launcher tests. Reproduce cold launch timings and memory on a stable device.

Cloudflare readback showed Worker version 78db5876-b591-496a-a1cd-73df634a79c1 at 100%, automatic device enrollment enabled and the tradebase-pilot-files binding. The managed R2 public URL was disabled and there were zero custom domains. Enrollment configuration and R2 exposure were verified independently of actual signed-in workflows.

Baseline regression passed 644/644. One concurrent run with the Android AVD timed out in the backup integration suite and finished 640/644. The first 5-second timeout left asynchronous fixture cleanup in flight. Subsequent failures included missing temporary attachment bytes and changed account generation. Treat the concurrent run as failed and use a quiet rerun for release evidence.

## Build 14 artifact

Application 0.1.0 (14), app.tradebase.mobile, arm64-v8a and x86_64. Source 2346016. Built with the locally staged Expo SDK 58 and Gradle release variant. The local internal signing certificate matches Build 13.

- Path: %LOCALAPPDATA%/TradeBaseBuild/artifacts/TradeBase-0.1.0-qa-build14.apk
- Size: 68,747,862 bytes
- APK SHA-256: 35bc1c49ca89ffa9f4f1880f7c5091fe4684b29ffd0a02a8ba33b42c23ca4718
- Certificate SHA-256: fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c
- Native JavaScript bundle contains the configured workers.dev endpoint. Targeted credential-pattern scans across the source delta, web export and native generated assets found no matches.
- TypeScript, Expo lint, six SQLite schema checks, ten Worker checks and targeted exact-value fixture passed. Production web export succeeded on the baseline. An isolated PostgreSQL migration suite was unavailable in this run.

Final Build 14 source regression ran with the emulator off. All 52 suites and 644 tests passed in 76.869 seconds. The golden test used the exact expected values above. The backup suite passed on this quiet rerun.

## Installed Build 14 acceptance

Android upgraded the disposable owner QA installation from 13 to 14 using install -r. Activity Manager reported cold launch success in 10,242 ms. A System UI dialog delayed interaction. After dismissing it, the app showed the retained account and opened the local workspace. [Dashboard](android-dashboard.png) · [Localized status badge](android-bill.png).

The separate read-only synthetic cloud history showed the original invoice numbers INV-000001 and INV-000002, the cancelled label, payment REC-000001 and three units of stock. Manual refresh failed and the previous confirmed copy stayed visible. This was a retained installation and the local snapshot may predate the upgrade. The cause of the hosted refresh failure was not established. [Invoices](android-invoices.png) · [Refresh result](android-refresh.png) · [Payment](android-payments.png) · [Stock](android-stock.png).

With airplane mode enabled and Wi-Fi disabled, Corporate Blue invoice INV-000001 rendered, created its PDF and supplied an image to the Android share chooser. The WhatsApp image action reached the chooser. No message was sent. Restored emulator networking afterwards. [PDF chooser](android-pdf-result.png) · [Image chooser](android-image-final.png).
