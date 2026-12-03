# Screen inventory

The route tree contains the following primary flows. Secondary routes such as previews, statements, receipts, and edit forms are nested under their owning modules. Route presence does not imply complete production functionality; see [feature coverage](FEATURE_COVERAGE.md).

| Area | Main routes / screens | Prototype coverage |
|---|---|---|
| Onboarding & identity | Welcome, introduction, sign in, registration, recovery, verification, reset | Simulated forms and navigation; no identity provider |
| Setup | Business profile, invoice configuration, preferences, opening balances, checklist | Session preferences and sample workspace setup |
| Home & navigation | Dashboard, sales, inventory, products, reports, more | Business switching and quick actions |
| Sales documents | Invoices, quotations, POS, receipt, preview, activity | Session records and fictional totals |
| Parties | Customers and suppliers, profiles, ledgers, statements | Fictional balances and session-only changes |
| Catalog & stock | Products, services, categories, units, stock, valuation, adjustments, transfers, warehouses, batches | Session-only catalogue and stock flows |
| Purchasing | Purchase list, draft, detail and preview | Fictional supplier/purchase records |
| Finance | Payments, allocation, expenses, returns, accounts and transfers | Session-only records; not accounting advice |
| Insights | Sales, profit/loss, cash-flow, balance-sheet, inventory and party reports | Derived from sample business fixtures |
| Operations | Search, notifications, activity, import/export previews | Local filtering and sample states |
| Settings | Business, invoice, language, currency, privacy, notifications, help, security | Preferences and explicit simulations |
| Backup | Sync status/history, restore and conflict previews | No upload, download, or persistence |

Phone layouts use bottom navigation. Tablet layouts use a side rail and wider content where appropriate. English is the primary screen copy; Urdu directionality, fonts and shared translated controls are foundational, but module coverage is incomplete.
