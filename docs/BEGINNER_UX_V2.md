# Beginner UX V2

Updated December 7, 2026. The integrated implementation uses the existing emerald design system and production local services. Browser evidence is in [BEGINNER_USABILITY_TESTS.md](BEGINNER_USABILITY_TESTS.md). These are automated web observations, not human or installed-native acceptance.

## Integrated experience

- SQLite-backed Simple Mode is the default. Advanced Mode and dismissed setup help persist in app settings and rehydrate after startup or portable-backup restore. Presentation never changes authorization or accounting data.
- Home shows today's net sales, profit and expenses, a primary Create New Bill action, six daily shortcuts, receivables/payables, relevant alerts and recent recorded activity. Large amounts allow wider cards; smaller figures share a row on 320px screens. Today's profit opens the report with today's period.
- Navigation reads Home, Bills, Create, Stock and More. Simple Bills opens the actual document list with the root header and tab-safe spacing. The Create sheet uses seven daily actions in Simple Mode; professional features remain reachable through Advanced Mode, reports and settings.
- More groups everyday business, reports, catalogue and app/data destinations. Demo reset and design previews are removed from ordinary flows and guarded at execution. SQLite remains authoritative and optional cloud remains disabled by default.
- Bill entry separates customer, items and payment. Inline product/service creation retains the mounted cart. Paid, part-paid and pay-later choices preserve existing posting validation; unpaid walk-in bills are rejected. Payment matching remains explicit, and retries retain stable operation IDs and completed posting stages.
- Product creation offers selling price, cost and opening quantity, with optional SKU/unit details. Purchases retain their existing service and show totals beside the save action. Payment and expense forms progressively reveal optional details; reports explain profit versus cash and distinguish period activity from closing balances.
- English and Urdu commerce/finance resources are registered centrally. Fast Refresh updates the existing i18next singleton, including new namespaces; warm previews no longer keep raw translation keys. Foundation resources update in place too.

## UI corrections verified during integration

The compact root header uses the brand mark so action buttons cannot cover the wordmark. Missing city/owner fields no longer display a stray separator, and the profile avatar falls back to the business initials. Low-stock alerts consume their route filter and include zero-stock items. The bill's empty state explains how to add the first item. Empty finance/inventory strings render as null/false instead of invalid text children inside a View.

Browser reload can briefly retain the previous page's OPFS file handle. Startup retries that specific failed open up to three times (150, 400 and 900 ms), before any business loading/posting; persistent contention shows bilingual instructions and a retry action. Other failures, including a malformed database, are not retried. This does not enable concurrent web database access or delete/reset any data.

## Phase 3D: first-launch foundation

The welcome screen shows the existing brand logo, English / اردو selection, Get started, and Restore existing business. Get started opens the business form directly; the existing introduction route remains available but is no longer a required step. Restore uses the existing `/backup/restore` flow and its existing preview and replacement confirmation.

New business creation initially asks for business name and currency only (PKR selected by default, with USD, AED, SAR and GBP available). Contact details and invoice/tax settings expand on request. Empty optional defaults use INV, 0% tax and January 1. Edit mode opens both sections and preserves the existing immutable currency behavior. The primary save action stays in the keyboard-aware screen footer.

Creation still calls the existing atomic `createBusiness` service, then loads and installs the committed dataset before selecting the business and opening the dashboard. A failed load keeps the saved business reference for retry, locks the form, and offers Open saved business; retry cannot create a second business. This foundation component preserves the existing financial engine.

English and Urdu first-launch resources live in `src/components/onboarding/foundation.ts` and are registered under `onboarding:foundation` through the existing i18next instance. Language selection calls the existing app-store action; root layout continues to synchronize i18next, persist preferences, and apply reading direction.

### Dashboard setup help

Simple Home mounts `<GettingStartedChecklist />`. Its actions appear in this order: add the first product or service, create the first bill, then optionally add a customer. A product or service catalog entry completes the first step; an invoice completes the bill step. Once both exist, the reminder disappears even when there is no customer or business-profile detail. Profile completion is never a checklist requirement. Maybe later uses `useExperienceStore.dismissHint` with `setup:<business-id>` to persist dismissal for that business. Failed persistence leaves the card visible with a retry message. Nothing in the checklist gates creating records or dashboard access.

### Verification

Focused behavior tests cover minimal creation, selected currency, optional details retained across collapse, validation before commit, empty optional defaults, duplicate-tap protection, post-commit load retry, direct welcome actions, Urdu resources, and per-business checklist dismissal. Baseline and after screenshots are coordinated by the lead; native visual/keyboard checks remain part of the lead's device review.
