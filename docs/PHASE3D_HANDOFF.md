# Phase 3D beginner UX V2 handoff

## A — Delivered experience

Simple Mode is the default. Direct business setup asks for name and currency, Home prioritizes today's results and everyday actions, Bills retains the root shell, Create groups seven simple actions, and More/settings group the wider app. Advanced Mode uses the same records and services. See [feature map](BEGINNER_FEATURE_MAP.md).

## B — Visible UI corrections

The compact header avoids wordmark/action overlap at 320px; optional profile fields no longer leave separators; avatars fall back to business initials. Dashboard labels wrap, financial figures fit available space, and large figures use wider tiles. Bill entry offers an actionable empty state. Stock alerts filter low and zero stock. Today's profit opens the same period in its report. Finance/inventory empty strings no longer cause invalid View text warnings.

## C — Everyday workflows

The integrated browser fixture enters a business, inline product/opening stock, paid bill, expense, customer, credit bill, receipt and explicit allocation through visible UI. Partial-payment validation and staged retries preserve existing posting safeguards. Purchase, return and restore variants remain subject to the acceptance limits below.

## D — Local records and finance

SQLite remains authoritative. Existing invoice, purchase, payment, expense, stock and report services remain in use. A separate receipt does not silently settle a bill; explicit matching does. The browser fixture's pre-offline-expense net profit is PKR 110. This is distinct from the larger historical golden fixture. Full service regression passes.

## E — Persistence and recovery

Experience and dismissed hints persist separately in SQLite and rehydrate after restore. Browser startup retries only a short-lived OPFS open conflict before record loading; persistent contention receives bilingual recovery guidance. No automatic deletion or reset occurs.

## F — Language and accessibility

Core beginner/commerce/finance labels have English and Urdu resources; required payment-plan errors translate, and currency placeholders remain intact. The warm-preview translation registry updates during Fast Refresh. Urdu Home evidence exists. Full native screen-reader, keyboard, font scaling and advanced-route language acceptance remains open.

## G — Actual visual evidence

[Usability evidence](BEGINNER_USABILITY_TESTS.md) links the actual baseline and finished-app captures at phone, tablet and desktop sizes. Representative captures include [320px Home](evidence/phase3d/23-home-320.png), [320px Bills](evidence/phase3d/25-bills-tab-320.png), [Urdu Home](evidence/phase3d/18-dashboard-urdu-430.png) and [Create sheet](evidence/phase3d/27-create-sheet-320.png). Screenshots and automated timings do not constitute human usability acceptance.

## H — Verification

309 tests pass across 26 suites. Lint, TypeScript and production web export pass. Targeted tests cover persistent experience, first-launch validation, payment posting stages, report presentation, Urdu resources and bounded startup recovery. The usability report records browser observations and failures separately.

## I — Separate acceptance gates

Local automated code checks pass. Final browser acceptance exits 0 with zero browser errors, zero finance warnings and no manual transient-startup retries. Urdu offline save/reload and genuine two-tab lock recovery were observed. Stock-alert filtering was not exercised; the fixture has no low-stock alert. Human beginner sessions, installed native workflows and live encryption remain unverified. Hosted schema/history, deployment, recovery and Storage revocation findings remain open. See [regression and limitations](BEGINNER_REGRESSION_AND_LIMITATIONS.md).

## J — Branch and hosted boundaries

The UX branch is `feature/beginner-ux-v2`, based on cloud checkpoint `5966fc9`, with [draft PR #3](https://github.com/UzairUmair/TradeBase/pull/3) targeting `feature/cloud-infrastructure`. Product commit `05c6554` and evidence commit `9a9689d` are pushed. Existing PRs #1/#2 stay unmerged. Cloud is optional and disabled by default; PowerSync remains inactive and restricted roles stay unassignable. No hosted changes or recovery emails were sent during this UX work.

## K — Remaining work

Complete stock-alert browser filtering, large-balance layouts, human/native acceptance and the unexercised purchase/return/backup variants. Resume authorized cloud work only after the hosted browser connection allows schema/history verification. The one-email recovery authorization remains unused. Continue from [CURRENT_CHECKPOINT.md](CURRENT_CHECKPOINT.md).
