# Hosted development deployment record

On 2026-12-04 the owner designated existing Supabase project **TradeBase**, reference `rkwkthhdjbxkmypsvbic`, as disposable development and authorized synthetic tests. Chrome verified the organization, Free plan, PostgreSQL 17.12, and empty application/Auth/Storage preflight. No paid resources were added.

The lead used Chrome's Supabase SQL editor to apply ordered repository migrations. Each source has its own transaction. The editor's generic “Run without RLS” confirmation means execute the supplied SQL unchanged; it does not remove the RLS statements in these migrations. Do not choose automatic schema rewrites as a substitute for the reviewed grants/policies.

| Migration | Source SHA-256 at deployment |
| --- | --- |
| `202612040001_ownership.sql` | `6e05541d6adf70ca805ca49e0be73109ec8275806c8ad1bf122ebf83b3b01e83` |
| `202612040002_financial.sql` | `b3cfc5ee84361b35ca922fe3f115e0834d3076408ba3c5b5153e1159eafe45ba` |
| `202612040003_storage.sql` | `32a1560119711650524a34df2aa6d0a6255635e7ff1e10e024fcaf9fc7fd7b5f` |
| `202612040004_lifecycle.sql` | `9f1b4cd9ed147217c2f891a96b04b63a9962cf404af92a2e7e2707d52ba0a053` |
| `202612040005_financial_expansion.sql` | `dd4b60a1fd22ebaadccbea7294c2e13241b208892993197f9ae87ddb636d3bea` |
| `202612040006_master_parity.sql` | `7a1f85dd33105222f4300977b395295199faa3cf3c9db266e1b56712e68c335f` |
| `202612040007_attachments.sql` | `c2a2ed2003e49a0a936b83445684bf50f4c4b629c86277e2610ce2aa2bde94bb` |
| `202612040008_reporting.sql` | `db8a551ddf9515c53a3f6cfde1534ab2d22442df36c5eae2d9a99342005487ec` |

These hashes identify source files; they are not a hash extracted from the hosted database. The test-only `supabase/tests/bootstrap-native.sql` was never sent to Supabase. No database password, service-role key, secret API key or management credential was copied into app configuration or this record.

All eight hashes were independently compared with the exact Git blob bytes at implementation checkpoint `525e3a7` and matched.

Each migration completed successfully in the SQL editor. A subsequent hosted catalog read found lifecycle/attachment/category tables and report/reconciliation functions, with zero business-scoped public tables missing RLS. For authentic expiry acceptance, the access-token lifetime was temporarily reduced from 3,600 to 60 seconds and a genuine 60-second token was captured. The original **3,600-second** lifetime was restored; a fresh Chrome dashboard read verified the persisted value on 2026-12-04.

SQL editor execution does not register CLI migration history. The preflight found no `supabase_migrations` schema. Before any future linked CLI deployment, an authorized operator must compare the deployed schema and these sources, then deliberately repair migration history as applied; do not blindly replay 001–008 or run a hosted reset. The repository remains unlinked to a hosted project.

Actual service results are maintained in [HTTP acceptance](CLOUD_HTTP_ACCEPTANCE.md); complete gate status is in [Phase 3B acceptance](PHASE3B_ACCEPTANCE.md). A successful migration statement is not proof of email recovery, HTTP authorization, byte transfer or sync readiness.
