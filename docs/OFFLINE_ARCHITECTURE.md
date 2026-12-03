# Offline architecture

Native local mode uses Expo SQLite as its planned source of truth and does not require a server or connectivity to initialize the database. Expo SQLite persists across app restarts according to the SDK 58 documentation. In-process writes are serialized to avoid unrelated queries joining an active transaction.

Current caveat: existing screens and stores still read fictional in-memory fixtures, and their actions do not write to SQLite. Thus only the schema/business-service foundation is local; end-user operations are not yet demonstrably offline-capable. Do not claim airplane-mode operation until a native build with its bundled JS is installed and the complete workflows are tested without Metro/network access.

Future sync should export/snapshot the existing local SQLite model into server-owned PostgreSQL/PowerSync schema without directly connecting this Expo database to a cloud upload queue. Keep UUIDs, document numbers, history, business ownership and attachment manifests. Server-side constraints must reproduce SQLite/service rules before import becomes available.
