# Future PostgreSQL / PowerSync migration plan

Cloud infrastructure is intentionally absent. Do not configure Supabase, production PostgreSQL, Auth, PowerSync, remote backup, or online payment APIs in this phase.

1. Freeze and document the local schema/version, migration checksums, UUID and document sequence semantics.
2. Design PostgreSQL tables with business ownership and server-enforced authorization; map UUIDs without regeneration.
3. Build an explicit, versioned export/import format, including financial snapshots, posted journal history, stock movements, archived records and attachments.
4. Import into staging by stable ID, reject duplicate/conflicting ownership, reconcile row counts, journal balances, document sequence uniqueness, party control accounts, inventory quantity/value and file hashes.
5. Keep original local DB untouched until validation and user-confirmed cutover succeed. Provide rollback/recovery and repeatable idempotent import.
6. Integrate PowerSync managed storage through repository interfaces only after a separate migration design; do not assume its storage can be the current Expo SQLite file.
7. Reimplement/verify SQLite CHECKs, composite FKs, triggers, operation idempotency and transaction posting policy as PostgreSQL constraints/functions plus server authorization.

Conflict resolution for simultaneous multi-device edits, server-side numbering allocation, actor identity, tombstone retention, attachment transfer, and recovery are open design topics. The current `operations` table is local operation history, not a cloud outbox and never indicates successful synchronization.
