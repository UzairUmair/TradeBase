# TradeBase

A mobile-first Expo / React Native business-management **UI prototype**, with an emerald-and-white design system, tablet layouts, and fictional Pakistani business data.

## Run

Use Node 22 or newer and npm. Install with `npm ci`, then `npm start`. Open the web preview or use a compatible Expo development environment.

```sh
npm run typecheck
npm run lint
npm test -- --runInBand
npm run export:web
```

## Demo scope

Welcome and onboarding lead to simulated sign-in, email/password registration, password recovery, and Google sign-in. Use made-up credentials only: no accounts are created, passwords are not stored, and emails are not sent. `wrong@example.pk` demonstrates an error; verification code `123456` demonstrates success.

The workspace includes dashboard, sales, invoices, customers, products, inventory, purchases, suppliers, accounts, payments, expenses, returns, reporting, settings and backup/sync previews. Actions update in-memory Zustand data where implemented. Reloading restores fixtures. Never use this prototype for real business records.

English and Urdu foundations include translated shared controls, Urdu fonts and RTL layout. Some feature-screen text remains English. Native-device behavior, keyboard handling, and screen-reader support require device QA before release.

## Rebrand

Edit `src/config/brand.json` for the display name, tagline, logo geometry, asset paths and application identity. Screens and Expo configuration consume it. Run `node scripts/generate-brand-assets.mjs` to regenerate icon assets from the same logo geometry (requires Chrome; set `CHROME_PATH` if necessary).

## Documentation

- [Design system](docs/DESIGN_SYSTEM.md)
- [Screen inventory](docs/SCREEN_INVENTORY.md)
- [Feature coverage](docs/FEATURE_COVERAGE.md)
- [UI architecture](docs/UI_ARCHITECTURE.md)
- [Backend integration plan](docs/BACKEND_INTEGRATION_PLAN.md)
- [QA report](docs/QA_REPORT.md)
