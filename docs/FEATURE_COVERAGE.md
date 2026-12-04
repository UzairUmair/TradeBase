# Feature coverage

| Area | Status | Evidence / limitation |
|---|---|---|
| Emerald-and-white UI / Expo Router | Preserved | Route presence alone is not functional coverage. |
| SQLite / additive schema v2 | Implemented | Node service integration and six Python schema checks pass; native bindings unverified. |
| Onboarding, business profiles / switching | Connected | Local bootstrap and business-scoped datasets; browser onboarding and full-load persistence observed. |
| Customers, suppliers, products, services | Create/update connected | Broader archive/edit/category/unit/variant workflows remain partial. CSV creates records only. |
| Purchases | Connected | Finalized receipts, moving-average stock, supplier liability, numbering, audit and retry protection. |
| Invoices / POS | Connected | Credit sale or atomic cash sale with journal, stock issue and cash allocation; product and service selection available. Draft editing/cancellation remains incomplete. |
| Quotations / conversion | Connected | Stored quote amounts, atomic single conversion; no stock/journal effect before conversion. |
| Payments / allocations / refunds | Connected | Dated funds/credit checks; refunds settle existing advances and cannot be allocated. |
| Expenses | Connected | Posted expenses immutable; expense corrections and recurrence scheduling unavailable. |
| Sales / purchase returns | Connected | Credit notes, stock/cost postings, split rounding, separate cash refunds. Supplier return cost variance posts to income/loss. |
| Financial accounts / owner adjustments | Connected | Account creation, transfers, contributions/drawings and journal-derived balances. |
| Inventory operations | Connected | Adjustment, atomic count reconciliation, value-conserving warehouse transfers and warehouse creation. Stock backdating before later movements rejected. |
| Dashboard / ledgers / reports | Connected | Journal snapshots drive cost/profit; includes other income and selected date ranges. Original acceptance inputs unavailable; representative scenario tested. |
| Documents / statements / report export | Connected | Native PDF via Expo Print/Sharing; web printable HTML and CSV. Native transport and printed appearance unverified. |
| CSV import/export | Connected | Four master-record import kinds; 2 MiB / 2,000-record cap, validation, atomic commit, duplicate rejection and retry protection. Text formula prefixes escaped. Not a full workspace migration format. |
| Workspace backup/restore | Connected | Whole-workspace unencrypted SQLite snapshot, 32 MiB cap, exact-schema and integrity validation, typed replacement confirmation. Node SQLite adapter tested; web download independently inspected; native transport unverified. |
| Preferences / reminders / audit | Connected | Display preferences and in-app read status persist. Reminders derive from local records; no scheduled system notifications. Audit is local, not tamper-proof. |
| Native PIN / biometric lock | Implemented, device QA pending | SecureStore salted PIN digest, persisted attempt throttling, strong biometric check, initial/inactivity/background lock. Mocked service tests pass; web explicitly unsupported. No database encryption. |
| Opening balances / full correction workflows | Incomplete | Businesses start at zero. Dedicated opening party/inventory migration, financial cancellation and broader master management remain outstanding. |
| Native offline operation | Unverified | No installed device build / app-kill / airplane-mode acceptance run. |
| Cloud / multi-user access | Not configured | No remote database, online identity or cloud sync. Employee roles are not enforced access controls. |

Phase 2 is incomplete. See `TEST_REPORT.md` for the distinction between SQLite integration, browser observations and native verification.
