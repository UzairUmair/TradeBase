# PowerSync architecture contract

> Phase 4 decision, December 8: use the existing SQLite command outbox and
> controlled transport for the implemented foundation. No PowerSync package or
> service is connected. The projection design below is retained as a historical
> proposal for future download review; see [current decision](AUTOMATIC_SYNC_ARCHITECTURE.md).

Status: researched 2026-12-04; future technical decision, **NOT IMPLEMENTED / NOT ACCEPTED**. [Phase 4A](PRODUCTION_RELEASE_BLOCKERS.md) requires cloud service acceptance plus explicit owner authorization of a specific PowerSync environment before implementation or connection.

## Storage and authority

Prefer a **separate PowerSync projection database**. Preserve the existing `expo-sqlite` workspace, migrations, repositories, accounting engine and local-only operation. Never point PowerSync at the existing workspace filename or let its schema views/triggers take ownership of current tables. PowerSync normally manages schema through JSON-backed views; raw tables require separate migration ownership and are not a drop-in reuse of this schema.

| Store/path | Future responsibility | Boundary |
| --- | --- | --- |
| Existing Expo SQLite workspace | Current local engine; future durable pending intent and outbox | Local posting is not server acceptance. Existing history is not automatically queued. |
| Separate PowerSync database, isolated by environment/Auth subject | Downloaded authorized cloud projections and operation receipts | Rebuildable only after preserving pending intent. No raw ledger/stock uploads. One managed instance per file. |
| Authenticated Supabase command RPC | Server validation, current membership/role, idempotent financial effects and receipt in one transaction | Server is authoritative for shared financial state. No client-calculated ledger authority. |
| Private Storage API | Authorized attachment metadata/bytes workflow | PowerSync row downloads do not transfer or authorize file bytes. |

Future write path: local command capture → authenticated domain RPC → PostgreSQL effects/receipt → PowerSync projection download → receipt/entity reconciliation. A durable outbox entry and its local provisional effect must commit in **one transaction in the existing SQLite database**. This outbox is not implemented. Two database commits cannot supply this invariant; never dual-write a PowerSync CRUD queue and the current engine as if atomic. A separate dispatcher can deliver the existing-DB outbox directly to the RPC; PowerSync remains the download path. See [protocol](SYNC_COMMAND_PROTOCOL.md) and [lifecycle](OFFLINE_COMMAND_LIFECYCLE.md).

Before enabling shared writes, implement explicit local-only versus cloud-linked business provenance and a read-model boundary. Do not sum a local provisional posting and its downloaded server equivalent. Pending overlays need operation-ID correlation; acknowledged intent remains pending reconciliation until the corresponding authorized server outcome is observed. Reports must identify provisional versus reconciled data and initial-sync completeness. A cloud-linked business cannot remain an independently writable second accounting authority. Existing local data requires the separate [migration contract](LOCAL_TO_CLOUD_MIGRATION.md).

## Native compatibility decision

Installed versions are Expo `~58.1.1`, React Native `0.88.1`, `expo-sqlite ~58.0.18`; no PowerSync/OP-SQLite dependency is present in the inspected package manifest. Current official RN guidance uses `@powersync/react-native` plus direct `@op-engineering/op-sqlite` (documented minimum OP-SQLite 1.17.0, not proof that every later combination works). Exact dependency versions and service compatibility must be pinned and tested after the gate. Current docs use an authenticator/mutation-uploader API; do not copy older connector examples without matching the selected SDK version.

The native adapter needs a custom native build. The documented SQL.js Expo Go alternative is not native acceptance. Expo uses HTTP streaming by default in current PowerSync docs; background execution is OS-constrained, so restart/resume delivery must work without continuous background connectivity.

SQLCipher support is adapter-specific: Expo SQLite uses its `useSQLCipher` build plugin; OP-SQLite uses `op-sqlite.sqlcipher` in package configuration and PowerSync's `database.sqliteOptions.encryptionKey`. Neither enables the other. OP-SQLite explicitly lists `expo-sqlite` as a potential SQLite linking conflict, especially on iOS. Separate files do **not** resolve duplicate symbols, library selection or incompatible build flags. `iosSqlite` is incompatible with OP-SQLite SQLCipher and disables extension loading; it is not an approved workaround. No exact Expo 58 + both adapters + SQLCipher binary compatibility has been demonstrated here.

Keep the separate-projection design preferred but blocked on Android/iOS link, extension-load, cipher-version and open/read/write/reopen tests for both adapters in the same binary. If coexistence fails, return a reviewed adapter/build decision; do not remove the current database engine or migrate real files to force integration. CNG fixes belong in reviewed config plugins, never hand-edited generated projects. See [native verification](NATIVE_VERIFICATION.md).

## Official sources checked

- [Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/) and [SQLite/SQLCipher](https://docs.expo.dev/versions/v58.0.0/sdk/sqlite/).
- [PowerSync RN/Expo](https://docs.powersync.com/client-sdks/reference/react-native-and-expo.md), [RN README](https://github.com/powersync-ja/powersync-js/blob/main/packages/react-native/README.md), [client architecture](https://docs.powersync.com/architecture/client-architecture.md).
- [Data encryption](https://docs.powersync.com/client-sdks/advanced/data-encryption.md) and [OP-SQLite configuration/conflicts](https://op-engineering.github.io/op-sqlite/docs/installation/).
- [Sync Streams](https://docs.powersync.com/sync/streams/overview.md), [Supabase RLS distinction](https://docs.powersync.com/integrations/supabase/rls-and-sync-streams.md), [atomic RPC versus per-row PostgREST writes](https://docs.powersync.com/handling-writes/write-path/supabase-postgrest.md).

These are current documentation observations, not an installed SDK compatibility certificate. Acceptance cases and execution status are in [SYNC_TEST_REPORT](SYNC_TEST_REPORT.md).
