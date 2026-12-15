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

These hashes identify source files; they are not a hash extracted from the hosted database. The test-only `api/supabase/tests/bootstrap-native.sql` was never sent to Supabase. No database password, service-role key, secret API key or management credential was copied into app configuration or this record.

All eight hashes were independently compared with the exact Git blob bytes at implementation checkpoint `525e3a7` and matched.

Each migration completed successfully in the SQL editor. A subsequent hosted catalog read found lifecycle/attachment/category tables and report/reconciliation functions, with zero business-scoped public tables missing RLS. For authentic expiry acceptance, the access-token lifetime was temporarily reduced from 3,600 to 60 seconds and a genuine 60-second token was captured. The original **3,600-second** lifetime was restored; a fresh Chrome dashboard read verified the persisted value on 2026-12-04.

SQL editor execution does not register CLI migration history. The preflight found no `supabase_migrations` schema. Before any future linked CLI deployment, an authorized operator must compare the deployed schema and these sources, then deliberately repair migration history as applied; do not blindly replay 001–008 or run a hosted reset. The repository remains unlinked to a hosted project.

Actual service results are maintained in [HTTP acceptance](CLOUD_HTTP_ACCEPTANCE.md); complete gate status is in [Phase 3B acceptance](PHASE3B_ACCEPTANCE.md). A successful migration statement is not proof of email recovery, HTTP authorization, byte transfer or sync readiness.
# Phase 3C deployment status

Migrations 009–012 and `api/supabase/functions/download-private-attachment` are reviewed local candidates. They have **not** been deployed to the authorized development project `rkwkthhdjbxkmypsvbic`. The authenticated dashboard connection was unavailable after the server restart. Real HTTP acceptance during Phase 3C therefore exercised deployed 001–008 only. The original eight files were compared byte-for-byte with `f5d7841` and remain unchanged.

Before deploying candidates, verify the dashboard/project reference, inspect its actual schema and migration catalog, compare the eight recorded source hashes below, and explicitly reconcile the SQL-editor deployment with CLI migration history. Never issue a blind linked `db push`, mark unapplied candidate versions as applied, or deploy the native test bootstrap. A migration-history repair is only appropriate after proving those exact migrations are already represented in the hosted schema. Preserve an inventory of the history comparison and resulting entries.

After that review, apply candidates in version order, deploy only `download-private-attachment` to this reference, and retain `verify_jwt=true` from the committed config. The function additionally verifies the exact bearer with Auth and current `auth.sessions`/membership through its service-only resolver. Its existing Supabase runtime environment supplies server credentials; no service credential belongs in an Expo variable, app bundle, test output or Git. Set only an owner-reviewed exact `ATTACHMENT_ALLOWED_ORIGINS` allowlist for browser callers; no wildcard. See the [gateway deployment and acceptance procedure](PRIVATE_ATTACHMENT_GATEWAY.md).

Do not enable recovery configuration, send an email, remove legacy objects, purge CDN caches, rotate keys, or activate restricted roles as a side effect of this deployment. Recovery email has its own explicit authorization requirement. Legacy URL remediation requires verified copies, retention and a separately reviewed cutover described in the [revocation policy](STORAGE_REVOCATION_POLICY.md). Gate A remains open until actual same-request gateway revocation/direct-bypass/lifecycle acceptance, legacy capability disposition, real recovery and the remaining parity requirements pass.

Historical Phase 3B deployment evidence and hashes follow below.

Candidate source SHA-256 values, calculated from exact Git blobs at `ad90b33` (not normalized working-tree text):

| Candidate file | SHA-256 |
| --- | --- |
| `202612050009_private_attachment_gateway.sql` | `9098f63edfe6d869fbfb2ce78b4cb1fcdd22adaa28277eaba844775c4d5b35ca` |
| `202612050010_restricted_roles.sql` | `50ae42ed6ea45bc0ec9501bca42d2a9b4a122f3607c06b3d63cf16bfe901b3d3` |
| `202612050011_financial_lifecycle.sql` | `97d0ed9ea689868a5e2fd66140ffeeae0acdf453c788023515e9f16c84865deb` |
| `202612050012_master_parity_completion.sql` | `3c32e9cc3d7a07c9010ee89a45a8000ad3029cea9bb29c5bb251540fb06c53d4` |
| `functions/download-private-attachment/gateway.ts` | `96db36408143fba2b9dbcff06a3a8c32c3b4c90e9d09b5d0a5860e44419988c2` |
| `functions/download-private-attachment/index.ts` | `cdf53405f2034652b19efc3dac3b9cfa000962945c4df13972a251d3e60384bc` |

These identify reviewed source candidates. They are not deployment receipts or proof of hosted schema equivalence.
