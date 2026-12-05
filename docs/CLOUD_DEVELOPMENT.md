# Optional cloud development foundation

Phase 2D's local software gate passed at `6320bf3`; `feature/cloud-infrastructure` starts from that exact commit. The default application continues to use the existing Expo SQLite engine. No cloud configuration, account, network connection or paid service is required to use local features.

This branch is for synthetic development data only. It must not be used to provision production, import a real workspace, activate PowerSync or replace the local accounting engine. Native release acceptance and live-database encryption remain open regardless of cloud test results.

## Development environments

The preferred complete environment is the official local Supabase stack. On Windows it requires a supported container runtime. CLI `3.5.0` was invoked during this phase: configuration parsed, then startup stopped because neither Docker nor Podman was available. With a supported runtime installed, run `npx --yes supabase@3.5.0 start` in this repository and apply migrations with `npx --yes supabase@3.5.0 db reset --local`. Reset is destructive to that local stack's database; use a dedicated synthetic project. No hosted-project reference is configured. Never use `--linked`, `db push`, hosted secrets or production credentials for this workflow.

`supabase/config.toml` enables local Auth and private Storage, uses PostgreSQL 17, disables anonymous sign-in and seed execution, and requires email confirmation. Local confirmation emails are handled by the local mail service; no external SMTP provider is configured. Copy only the local API URL and publishable/anon key into ignored local environment configuration after explicitly opting into development cloud access. Do not copy a service-role key into Expo environment variables.

The current Windows environment has no Docker runtime. A separate native PostgreSQL instance can establish SQL behavior, RLS, triggers, transactional command handling and independent-session locking. `supabase/tests/bootstrap-native.sql` supplies clearly identified test interfaces for service-owned `auth` and `storage` schemas. This file is a test harness, never a Supabase deployment migration. It does not emulate an Auth server, validate real JWT signatures, send email, store object bytes or implement Storage/PostgREST HTTP endpoints.

## Authorized hosted development target

On 2026-12-04 the owner explicitly authorized the existing **TradeBase** project (`rkwkthhdjbxkmypsvbic`) as disposable development with no real business data. This replaces the proposed `tradebase-dev` name for this session only. Chrome showed the owner's organization on the Free plan. A read-only database preflight returned PostgreSQL 17.12, zero public tables, zero Auth users, zero Storage buckets/objects, and no `supabase_migrations` schema. The dashboard's `main / Production` branch label is its default branch label; the owner's explicit development designation is recorded here and must not be inferred for other projects.

The lead applied migrations 001–008 through Chrome's Supabase SQL editor and verified successful execution, after final integrated acceptance of the additive migrations. A hosted catalog read found the lifecycle, attachment and category tables, report/reconciliation RPCs, and zero business-scoped tables missing RLS. The test-only bootstrap was never sent to Supabase. [Deployment record](HOSTED_DEVELOPMENT_DEPLOYMENT.md) identifies the exact source hashes and the migration-history reconciliation needed before future CLI deployment. Deployment does not establish full parity or Gate A acceptance. See [HTTP acceptance](CLOUD_HTTP_ACCEPTANCE.md) for actual service results and remaining prerequisites. No paid plan, compute change or PowerSync environment was provisioned.

## Native PostgreSQL SQL acceptance

Use a disposable PostgreSQL 17 server bound to `127.0.0.1` and a temporary SCRAM password file outside the repository. No Windows service or system-wide installation is required. After checking the official binary distribution checksum, initialize with `initdb --auth=scram-sha-256 --pwfile=<private-file>` and start with `pg_ctl -o "-h 127.0.0.1 -p 55432"`. Restrict the runtime directory to the current Windows user.

Run from the repository:

```powershell
./scripts/check-cloud.ps1 -PgBin '<portable-postgres>/pgsql/bin' -PasswordFile '<private-password-file>'
```

The runner connects only to loopback, creates two uniquely named `tradebase_test_` databases, applies the harness and migrations 001–008 transactionally, and requires all nine SQL acceptance suites in each. `-BaselineOnly` explicitly selects the original 001–003 boundary. It stops on the first error and retains the databases for inspection. It never resets an existing database. Session passwords are supplied through a temporary process environment and restored afterward; they are not printed or committed. The separate upgrade and lifecycle-concurrency runners are described in [Phase 3B PostgreSQL acceptance](POSTGRESQL_PHASE3B_ACCEPTANCE.md).

These dry runs are fresh-database migration tests, not proof that reapplying a migration is safe, that a hosted project's extensions match, or that existing production data can be upgraded. Application command idempotency is a separate test.

Run the permanent contention acceptance against one of the newly migrated test databases:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ./scripts/check-cloud-concurrency.ps1 -PgBin '<portable-postgres>/pgsql/bin' -PasswordFile '<private-password-file>' -Port 55432 -Database '<tradebase_test_database>'
```

This runner rejects non-test database names, creates fresh synthetic fixtures without resetting the database, and starts two independent `psql` workers. It observes actual backend blocking before releasing the first transaction. It verifies one competing sale commits while the other rejects insufficient stock, and identical operation retries return the same result with one operation/journal. Fixture counts, balances, stock, actor identity and rejected-write rollback are asserted afterward. It passed independently on the lead's final migrated database. No Auth/Storage HTTP service is involved.

## Remaining service acceptance

Before calling the complete Supabase integration verified, exercise signup, email confirmation, sign-in, server user verification, token refresh and rotation, expiry, logout, revoked membership, PostgREST RPC calls, and private Storage upload/download/deletion through the actual local services. Use two independent synthetic users and separate sessions. Verify that anonymous and removed users cannot access records or objects, including with stale access tokens. SQL role tests cannot replace these service checks.

Before any hosted development environment is used, explicitly authorize the isolated project, verify it contains no production records, and review project cost limits and configuration. No hosted environment is provisioned by this repository.

## Rollback and review

The local acceptance branch remains independently reviewable in [draft PR #1](https://github.com/UzairUmair/TradeBase/pull/1). Cloud migrations affect only the development PostgreSQL database. Disabling cloud configuration returns the application to local operation without transforming its SQLite file. Stopping the temporary PostgreSQL server uses its own `pg_ctl -D <data-directory> -m fast -w stop` command. Keep temporary credentials outside Git and remove only specifically identified runtime files after review.

See [PowerSync planning](FUTURE_CLOUD_SYNC_PLAN.md), [local acceptance](TEST_REPORT.md) and [native verification](NATIVE_VERIFICATION.md) for separate gates.
# Phase 3C development checkpoint

The optional cloud implementation now has additive 009–012 candidates and a gateway-only attachment adapter. These candidates are not deployed to the hosted development project. Read [Phase 3C acceptance](PHASE3C_ACCEPTANCE.md), [gateway deployment](PRIVATE_ATTACHMENT_GATEWAY.md), [recovery authorization](PASSWORD_RECOVERY_ACCEPTANCE.md) and [parity gaps](CLOUD_PARITY_MATRIX.md) before enabling any capability. Cloud remains disabled by default; sign-in neither imports nor replaces the authoritative local workspace. Gate A is open and PowerSync remains inactive. Historical setup instructions and Phase 3B evidence follow below.
