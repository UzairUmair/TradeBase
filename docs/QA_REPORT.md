# QA report

## 14 December — production preflight and Build 15 repeat

Read-only CLI checks confirmed production/tradebase_live (PostgreSQL 18.7), Worker version 78db5876-b591-496a-a1cd-73df634a79c1 and TRADEBASE_FILES / tradebase-pilot-files. The database lacks the two financial terms columns and private billing replacement function. All eight terms patch anchors matched once and both receipt collector anchors were present. This is not full definition, permissions, recovery point or deployment acceptance. No hosted writes.

Build 15, emulator-5562: Android reported cold launch 37,503 ms, wait 55,476 ms, PSS 138,298 KiB. Phone and System UI ANRs, high system load; not a settled baseline. Bringing the existing task forward took 280 ms wait (UNKNOWN launch state, not a warm launch). Web preview rendered English and switched to Urdu at 320 px but reported account access unavailable. No claim of installed acceptance for ffe5116. Screenshots(1).zip was unavailable. Route classifications and 23 snapshot families are source inventories only.

## 14 December 2026 — recovery checkpoint, NO-GO

- CLOUD-01 (P1, scheduler, c826b8b): arm a long delayed retry then commit eligible work. The timer blocked the new wake (one pump instead of two). Earliest-deadline scheduling in 6f41012 passed the worker regression. Not installed.
- RECOVERY-01 (P0, financial projection): distinct due dates and tender were replaced by transaction date and `other`. Synthetic SQLite tests now retain explicit values and reject an unknown tender. Older payments without evidence remain a blocker; do not infer cash from account type.
- RECOVERY-02 (P1, identity): a recovered UUID lacked a confirmed local operation. Schema 14 separates snapshot provenance from receipts. Local lookup is not proof of successful hosted posting. Three backup upgrade tests initially failed; the corrected suite passed (650 tests, 52 suites).
- PERFORMANCE-01 (investigation, not an attributed app crash): emulator-5562, Android 16/API 36, 420×860 override, 160 dpi. Build 15 installed SHA-256 matched b100891f37b458e350849e75cf5d41e59aca154f3c7ec1962a29dc9aaa3222a9. First successful cold launch after boot took 14,887 ms; PSS 148,479 KiB. Android logged ANRs for System UI and four Google processes, none for TradeBase in that sample. Choosing Wait and opening cloud history displayed a synthetic customer and the view-only notice. No writable acceptance.
- Worker tradebase-pilot deployment lookup: 78db5876-b591-496a-a1cd-73df634a79c1 at 100%. No live Neon inspection, hosted mutation, owner invoice finding, R2 acceptance or new APK in this checkpoint. Device A/B and full screen acceptance remain outstanding.

## Verified in this workspace

- TypeScript: `npx tsc --noEmit` passed.
- Unit tests: `npm test -- --runInBand` passed (41 tests across two suites), including fixture-consistency and inventory-session tests.
- Lint: `npx expo lint` completed with zero errors and five warnings (existing import/unused-variable warnings in root layout, localization and mock fixtures).
- Web bundle: `npm run export:web` completed and generated `dist/`.
- Managed web preview: ready with HTTP 200 and no reported console errors or uncaught exceptions.
- Browser flow: submitted fictional demo credentials on sign-in and reached the home dashboard. No real credentials were used.

## Not verified

No iOS or Android simulator/device build was exercised in this pass. Screen-reader, keyboard, native safe-area, visual regression, and full Urdu/RTL coverage require additional QA. This prototype is not suitable for production data, transactions or authentication.
