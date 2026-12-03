# Feature coverage

| Area | Status | Evidence / limitation |
|---|---|---|
| Existing premium UI and route inventory | Present, preserved | See `SCREEN_INVENTORY.md`; route presence is not functional coverage. |
| Local SQLite initialization and schema v1 | Implemented, not native-runtime verified | `src/database/client.ts`, `migrations.ts`; migration SQL passes Python SQLite schema tests. |
| Business UUID/profile bootstrap | Partial | `createBusiness` transaction creates defaults; not yet connected to onboarding or business switcher. |
| Pure money/discount/tax calculations | Implemented with unit tests | `src/domain/money`; display forms not yet integrated. |
| Weighted-average cost math | Implemented with unit tests | Movement and posting repositories incomplete. |
| Journal balance/immutable rules | Domain + SQLite trigger foundation | Posting workflow set incomplete. |
| Owner contribution and journal reversal | Service implementation, SQLite integration tested | Atomic operation/audit/numbering; not connected to UI. |
| Party/catalog CRUD | Schema only | Existing screens remain mock/session-backed. |
| Invoice, purchase, quotation, payments, expenses, returns | Schema and workflow contract only | Not yet posting through SQLite. |
| Dashboard/ledgers/reports/PDF | Prototype/mock | Not suitable for real bookkeeping. |
| Import/export, backup/restore, PIN/encryption | Deferred | Preview UI is not a real service. |
| Offline native execution | Unverified | Requires installed development/release binary with bundled JS and network disabled. |
| Cloud synchronization | Not configured by design | No fake successful sync; future plan documented. |

The project is a partial Phase 2 foundation, not a completed financial application. Do not use it for real business records yet.
