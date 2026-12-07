# Beginner UX regression and acceptance limits

December 7, 2026, branch `feature/beginner-ux-v2`, based on `5966fc9`.

## Local automated verification

- Full Jest: **309 passing tests in 26 suites** (43.891 seconds).
- `npm run lint`: passed without warnings.
- `npm run typecheck`: passed.
- `npm run export:web`: passed; production assets exported successfully.
- Targeted startup, translation, commerce, finance and onboarding checks: 36 passing tests before the final full run.

Coverage includes existing accounting/inventory/database services plus experience persistence, setup validation, catalog opening entries, invoice payment planning/staged retries, report periods/balances and Urdu namespace/interpolation integrity. Bounded startup retry tests cover transient lock recovery, persistent-lock exhaustion, cancellation and refusal to retry a malformed database.

## Browser acceptance

See [BEGINNER_USABILITY_TESTS.md](BEGINNER_USABILITY_TESTS.md) for the latest actual observations, screenshots, errors, viewport dimensions and timing evidence. Browser automation uses a fresh synthetic profile and visible UI entry. No injected accounting records or developer-store hooks substitute for workflow acceptance.

The final run exits 0 with no captured browser errors, no finance text warnings and no manual transient-startup retries. It observes both persistent modes, Urdu rendering, a PKR 5 expense saved offline and found after reload, and a deliberate two-tab lock/recovery. 28 numbered captures include baseline, phone/tablet/desktop, tab shells and the scrolled Create sheet. Low-stock browser filtering and large-balance visual layouts remain untested.

The tested small browser fixture has two PKR 100 sales, PKR 80 aggregate product cost and PKR 10 expense: PKR 110 net profit before the extra offline expense. A separate customer receipt leaves its bill unpaid until explicit allocation, then settles it. It is not the larger historical accounting fixture (stock 92, net profit PKR 1,700), and the two must not be conflated.

## Open and unverified gates

- Automated Expo web checks do not establish native installed behavior, physical keyboard avoidance/touch, screen-reader quality, at-rest encryption, human comprehension or completion times.
- Offline browser save/reload observations apply only to the stated warm browser session and origin. Web SQLite OPFS supports exclusive access: another tab holding the file can still require closure and explicit retry. The new retry handles a brief unload race, not concurrent writers.
- Advanced routes retain some legacy English copy. Full Urdu/RTL parity across every advanced route, native font fallback and assistive reading order require further acceptance. Core commerce/finance resources have translation-key parity, but parity tests do not prove every visible string is localized.
- Browser captures at 320/360/390/430/768/1440 check document overflow; they cannot rule out every nested clipped label or offscreen control. Scrollable sheets require interaction evidence.
- The visible workflow covers the recorded fixture. Purchase/return/backup/restore variants and the full historical golden fixture require additional end-to-end acceptance; passing service tests is distinct evidence.
- Cloud deployment, schema/history verification, recovery email and installed native acceptance remain open. No cloud configuration/deployment or email was performed during this UX work. Existing Storage reused-URL revocation findings remain open. PowerSync is inactive and restricted employee roles remain unassignable.

No financial engines, migrations, hosted schema, keys or credentials are replaced by this UX work. Existing records stay authoritative in SQLite; mode controls presentation only.
