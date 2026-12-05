# PostgreSQL and PowerSync readiness

The accepted local baseline is `6320bf3` on `feature/local-functionality`. Phase 3A starts from that exact commit on `feature/cloud-infrastructure`. Cloud access is optional and disabled by default. No production provisioning, local-data migration, replication publication, sync stream or upload connector is activated.

## Authority and the write path

The existing Expo SQLite database remains authoritative for local work. Signing into a development cloud account must not attach, upload, overwrite or mark any local business as synchronized. The local `operations` table is committed operation history; it is not an upload queue.

Financial records need command synchronization. Uploading arbitrary row mutations to journals, balances, allocations or stock would bypass server controls. A future connector must send a versioned business command with a stable operation UUID, actor session and payload. The PostgreSQL command service must authenticate current membership, validate references, lock dependent state, calculate totals and post atomically. Complete an upload only after a committed response with the same operation UUID. A timeout leaves the command pending for an identical retry; a different payload with that UUID is a conflict.

Downloaded financial projections are read-only. They must not be replayed through the local posting services, which would duplicate stock and accounting effects. Local provisional commands and confirmed server projections need explicit reconciliation before enabling multiple devices. Server rejection must retain the user's pending command and show a repair action; it must not silently overwrite accounting history.

## Storage decision

Current PowerSync React Native documentation describes a separately managed SQLite database, normally through `@op-engineering/op-sqlite`, and a schema represented through views. Do not point it at TradeBase's existing Expo SQLite file. A later design must choose between a separate projection database behind repositories and explicitly supported raw-table integration. Neither approach is implemented here. Native development-build compatibility, schema constraints, transactions, encryption and restart recovery require a dedicated spike.

Preserve current UUIDs and integer minor-money/milli-quantity units. PostgreSQL `bigint` values must cross JSON without unsafe JavaScript integer conversion. Translate explicit nulls, dates, archival markers, operation outcomes and business-scoped foreign keys using a versioned schema contract. Avoid `real` for financial values. Document numbering needs server allocation or device ranges plus a uniqueness rule; local counters cannot safely allocate concurrently.

## Authorization and membership changes

Derive sync subscriptions from authenticated, active membership. A client-supplied business ID alone cannot authorize a stream. PostgreSQL RLS and PowerSync stream authorization are separate controls; neither replaces the other. Test removal, inactivity, owner transfer and token expiry while devices are online and offline. Plan cache clearing on logout/revocation and disclose that previously downloaded plaintext cannot be remotely erased from an offline device.

Service credentials and replication privileges belong only on infrastructure. The app must contain only a publishable client key. Do not replicate `auth` credentials, session secrets, PIN material, recovery keys, local-only preferences or private Storage credentials.

## Attachments and migration

Attachment bytes need an explicit resumable upload/download pipeline, private Storage authorization and hashes. Sync metadata only after content availability is confirmed; do not embed files in row sync. Preserve archived references and account for recovery copies before garbage collection. Signed links expire and must not become durable attachment identities.

A future import must be a user-approved, reversible cutover: export an encrypted workspace archive; preserve the original SQLite file; import into an isolated staging namespace by stable ID; validate membership ownership, row counts, journal balance, party controls, inventory quantity/value, document sequences and attachment hashes; then expose the staged business. Re-run imports idempotently and reject conflicting ownership. Keep exact source and destination schema versions, a migration manifest and rollback instructions. Phase 3A does not execute this import.

## Required acceptance before activation

Test duplicate/out-of-order delivery, simultaneous sale of the last unit, concurrent allocations, retries after period close, membership revocation during upload, stale costing, multi-device numbering, app kill during upload/activation, restored backups containing old operation IDs, schema upgrades and attachment interruption. Reconcile local/server reports and stock after each scenario, including all supported taxes, discounts, returns, advances and corrections. Current foundation evidence must not be presented as complete PowerSync or financial parity for every local feature.

Sources checked during Phase 3A planning:

- [PowerSync React Native and Expo](https://docs.powersync.com/client-sdk-references/react-native-and-expo)
- [PowerSync write-path options](https://docs.powersync.com/handling-writes/write-path/choosing-your-setup)
- [PowerSync raw tables](https://docs.powersync.com/client-sdks/advanced/raw-tables)

These are planning references. No PowerSync dependency or runtime connection is installed.
