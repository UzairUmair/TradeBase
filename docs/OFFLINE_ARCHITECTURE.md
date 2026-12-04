# Offline architecture

Local mode uses Expo SQLite as its source of truth and does not require a server or connectivity to initialize the database. Expo SQLite persists across native app restarts according to the SDK 58 documentation. In-process reads and writes share a queue to avoid unrelated queries joining an active transaction.

Bootstrap loads business-scoped SQLite datasets into a Zustand display cache. Connected forms commit through services and reload those datasets; selectors retain their historic `src/mock` location but operate on the loaded records. Browser checks have observed onboarding, catalog/stock persistence and CSV import across full page loads. Native airplane-mode operation is still unverified: install a native build with bundled JS and test complete workflows without Metro/network access before claiming it.

Future sync should export/snapshot the existing local SQLite model into server-owned PostgreSQL/PowerSync schema without directly connecting this Expo database to a cloud upload queue. Keep UUIDs, document numbers, history, business ownership and attachment manifests. Server-side constraints must reproduce SQLite/service rules before import becomes available.
