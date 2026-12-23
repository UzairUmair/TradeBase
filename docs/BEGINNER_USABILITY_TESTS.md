# Beginner usability browser evidence

Baseline source is detached commit `5966fc9`, exported from an isolated worktree under Temp/opencode and served on port 8082. Dependencies were shared through a node_modules junction; nothing was installed. Three baseline screenshots and 25 final/supplemental screenshots are included. No product source files were changed by this QA task. The owned baseline server has been stopped after evidence capture.

Run: 2026-12-07T10:46:23.190Z

Mode: baseline; origin: http://127.0.0.1:8082. Fresh isolated browser profile: C:\Users\Uzair M.Umair\AppData\Local\Temp\opencode\phase3d-browser-YquomS. Browser automation timings are machine observations, never human usability results. Records named Synthetic UX are test fixtures entered through the visible application. No stores, engines, database calls or developer hooks are injected.

## Observations

- Baseline business created through actual onboarding: **observed**

## Captures

- [01-baseline-welcome-390](evidence/phase3d/01-baseline-welcome-390.png): 390×844, /welcome, horizontal document overflow: false
- [02-baseline-setup-390](evidence/phase3d/02-baseline-setup-390.png): 390×844, /business-profile, horizontal document overflow: false
- [03-baseline-dashboard-390](evidence/phase3d/03-baseline-dashboard-390.png): 390×844, /, horizontal document overflow: false

## Machine click timings

- Get started → Skip to local setup: 391 ms
- Skip to local setup → click dispatch only: 30 ms
- Create local workspace → Synthetic UX Baseline: 522 ms

## Browser errors

None captured.

## Limits

Acceptance remains incomplete until every workflow and requested viewport has been exercised against the finished changes. Screenshots approximate Expo web rendering; they do not verify native keyboard, physical touch, screen readers, human completion times, comprehension or satisfaction. Document overflow does not detect every clipped nested element. Offline testing must use actual browser network-offline mode; it cannot establish cold-start native reliability.

---

# Beginner usability browser evidence

Run: 2026-12-07T11:07:37.738Z

Mode: acceptance; origin: http://127.0.0.1:8081. Fresh isolated browser profile: C:\Users\Uzair M.Umair\AppData\Local\Temp\opencode\phase3d-browser-cI5os3. Browser automation timings are machine observations, never human usability results. Records named Synthetic UX are test fixtures entered through the visible application. No stores, engines, database calls or developer hooks are injected.

Latest full run: **exit code 0, browser errors 0, finance text-node warnings 0, manual transient-startup retries 0**. All scripted workflows completed after the latest fixes, including the optional genuine two-tab lock test. The only Try again click in this run belongs to that deliberate lock test, after closing the original tab.

The earlier Urdu/offline failure was an automation synchronization issue: clicking Urdu originally waited only for click dispatch, then immediately performed a full navigation. The script now waits for the actual **اردو ✓** selected state. This strengthens the condition instead of weakening the Urdu assertion. The latest run observed Arabic-script dashboard content, filled the Urdu-labelled expense fields with PKR 5 while `navigator.onLine` was false, saved successfully, then found the record after an online reload. There were no browser errors during that sequence.

The fixture gives sales PKR 200, cost 80, expense 10 and profit 110 before the later offline expense. Both display modes persisted after reload. Clicking Home's profit metric preserved `period=today`. Stock-alert filter navigation remains **not run** because the fixture has eight units remaining and no alert is shown.

At 320px, visual review confirms the compact logo mark, both profit/expense cards, and all six quick actions are clear on Home. Bills and More were reached using the actual tabs. The Create sheet initially places its last row below the fold; a supplemental real mouse-wheel check in the same synthetic profile revealed Add product, Add customer and Buy stock fully inside the viewport (top 694, bottom 812 of 844px). Screenshot 28 records this scroll result. This supplemental check is separate from the timed full run above. These checks do not establish layouts for large balances or every possible translated string.

Reproduce the full run with PowerShell: `$env:UX_READY='1'; node scripts/browser/check-beginner-ux.mjs acceptance --two-tabs`. Normal acceptance uses a fresh isolated browser profile. The two-tab test uses that same profile intentionally, holds the workspace in one tab, confirms the second tab's lock message persists for two seconds after it appears, closes the original tab, then recovers through visible Try again.

## Observations

- First business opens a real empty dashboard: **observed** — Your business is ready
- Paid bill has zero remaining balance: **observed** — Balance due: PKR 0
- Credit bill retains unpaid balance: **observed** — Balance due: PKR 100
- Separate payment does not silently allocate: **observed** — Balance due: PKR 100
- Explicit allocation settles credit bill: **observed** — Balance due: PKR 0
- Customer remains available after allocation: **observed** — Outstanding balance
- Profit report explains cash versus profit: **observed** — Profit is not cash in hand
- Profit report reflects fixture result: **observed** — 110
- Home profit drilldown uses today: **observed** — Today
- Stock alert filter navigation: **not run** — Fixture has 8 units remaining and does not show a low-stock alert; filter behavior is not claimed
- Advanced mode persists after reload: **observed** — Advanced ✓
- Simple mode persists after reload: **observed** — Simple ✓
- Urdu rendered through language setting: **observed** — Arabic-script visible text
- Browser network offline: **observed**
- Offline expense saved through Urdu UI: **observed** — Loaded app saves PKR 5 with navigator.onLine false
- Offline expense persists after online reload: **observed** — Synthetic UX Offline
- Genuine second-tab lock remains visible after bounded startup retries: **observed**
- Second tab recovers after original tab closes: **observed**
- Supplemental Create-sheet scroll at 320px: **observed** — all three lower actions fit after scrolling.

## Captures

- [04-welcome-320](evidence/phase3d/04-welcome-320.png): 320×844, /welcome, horizontal document overflow: false
- [05-welcome-430](evidence/phase3d/05-welcome-430.png): 430×844, /welcome, horizontal document overflow: false
- [06-setup-360](evidence/phase3d/06-setup-360.png): 360×844, /business-profile, horizontal document overflow: false
- [07-empty-dashboard-390](evidence/phase3d/07-empty-dashboard-390.png): 390×844, /, horizontal document overflow: false
- [08-quick-product-390](evidence/phase3d/08-quick-product-390.png): 390×844, /invoices/new, horizontal document overflow: false
- [09-paid-bill-composer-390](evidence/phase3d/09-paid-bill-composer-390.png): 390×844, /invoices/new, horizontal document overflow: false
- [10-paid-bill-390](evidence/phase3d/10-paid-bill-390.png): 390×844, /invoices/e9af2ebb-4a98-49bb-9c51-5f4c8c2517a8, horizontal document overflow: false
- [11-expense-saved-390](evidence/phase3d/11-expense-saved-390.png): 390×844, /expenses/new, horizontal document overflow: false
- [12-credit-bill-composer-360](evidence/phase3d/12-credit-bill-composer-360.png): 360×844, /invoices/new, horizontal document overflow: false
- [13-payment-credit-390](evidence/phase3d/13-payment-credit-390.png): 390×844, /payments/7b1a62e6-dd14-42a8-9e42-25fcee2e1739, horizontal document overflow: false
- [14-allocation-390](evidence/phase3d/14-allocation-390.png): 390×844, /payments/allocate, horizontal document overflow: false
- [15-profit-report-390](evidence/phase3d/15-profit-report-390.png): 390×844, /reports/profit-loss, horizontal document overflow: false
- [23-home-320](evidence/phase3d/23-home-320.png): 320×844, /, horizontal document overflow: false
- [24-today-profit-drilldown-320](evidence/phase3d/24-today-profit-drilldown-320.png): 320×844, /reports/profit-loss, horizontal document overflow: false
- [25-bills-tab-320](evidence/phase3d/25-bills-tab-320.png): 320×844, /sales, horizontal document overflow: false
- [26-more-tab-320](evidence/phase3d/26-more-tab-320.png): 320×844, /more, horizontal document overflow: false
- [27-create-sheet-320](evidence/phase3d/27-create-sheet-320.png): 320×844, /more, horizontal document overflow: false
- [16-dashboard-tablet-768](evidence/phase3d/16-dashboard-tablet-768.png): 768×1024, /, horizontal document overflow: false
- [17-dashboard-desktop-1440](evidence/phase3d/17-dashboard-desktop-1440.png): 1440×1000, /, horizontal document overflow: false
- [18-dashboard-urdu-430](evidence/phase3d/18-dashboard-urdu-430.png): 430×844, /, horizontal document overflow: false
- [19-offline-urdu-expense-320](evidence/phase3d/19-offline-urdu-expense-320.png): 320×844, /expenses/new, horizontal document overflow: false
- [20-offline-saved-urdu-320](evidence/phase3d/20-offline-saved-urdu-320.png): 320×844, /expenses/new, horizontal document overflow: false
- [21-two-tabs-busy-390](evidence/phase3d/21-two-tabs-busy-390.png): 390×844, /, horizontal document overflow: false
- [22-two-tabs-recovered-390](evidence/phase3d/22-two-tabs-recovered-390.png): 390×844, /, horizontal document overflow: false
- [28-create-sheet-scrolled-320](evidence/phase3d/28-create-sheet-scrolled-320.png): 320×844, supplemental visible mouse-wheel scroll check in /more; Add product, Add customer and Buy stock are fully within the viewport.

## Machine click timings

- Get started → Business name: 283 ms
- Create business → Synthetic UX Shop: 1301 ms
- Create New Bill → New product or service: 265 ms
- New product or service → Selling price: 382 ms
- Save item on this device → Add Synthetic UX Tea: 442 ms
- Add Synthetic UX Tea → click dispatch only: 119 ms
- Paid in full · cash → click dispatch only: 306 ms
- Save bill → Invoice created: 584 ms
- View invoice → Balance due:: 288 ms
- Save record → Record saved: 291 ms
- Save customer → Outstanding balance: 280 ms
- Walk-in customer → Find customer: 100 ms
- Synthetic UX Customer → click dispatch only: 65 ms
- Add Synthetic UX Tea → click dispatch only: 94 ms
- Pay later → click dispatch only: 248 ms
- Save bill → Invoice created: 334 ms
- View invoice → Balance due:: 99 ms
- Save record → Record saved: 130 ms
- View records → Search records: 107 ms
- PAY-0000022026-12-07 · Received · cash · completedPKR 100 → Match payment to a bill: 153 ms
- PAY-0000022026-12-07 · Received · cash · completedPKR 100 → Match payment to a bill: 86 ms
- Match payment to a bill → Which bill does this payment cover?: 83 ms
- Match payment to a bill → Record saved: 186 ms
- Today's net profit → Profit after expenses: 105 ms
- Bills → INV-000002: 98 ms
- More → Settings: 180 ms
- Create → Start a new record: 98 ms
- Close → click dispatch only: 54 ms
- Advanced → Advanced ✓: 108 ms
- Simple → Simple ✓: 76 ms
- اردو → اردو ✓: 69 ms
- ریکارڈ محفوظ کریں → ریکارڈ محفوظ ہو گیا: 154 ms
- Try again → Synthetic UX Shop: 647 ms

## Browser errors

None captured.

## Limits

All explicitly observed workflows above completed; stock-alert filtering remains unverified. Screenshots approximate Expo web rendering; they do not verify native keyboard, physical touch, screen readers, human completion times, comprehension or satisfaction. Document overflow does not detect every clipped nested element. Offline saving covers a loaded web app and does not establish cold offline startup or native reliability. No human usability sessions were conducted.

Exit code 0 means the exercised browser checks completed without recorded browser/startup errors. Exit code 1 denotes a blocked workflow; exit code 2 denotes recorded browser/startup issues. This is not a claim that untested workflows pass.
