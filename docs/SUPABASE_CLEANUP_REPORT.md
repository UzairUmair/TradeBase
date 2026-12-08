# Supabase cleanup and recovery report — Phase 3F

December 8, 2026. Outcome: audit and recovery preparation completed for the observed
application baseline; **zero hosted resources deleted and no destructive manifest
eligible for approval**. Cleanup and synchronization acceptance remain blocked.
No new projects, paid services, billing changes, real financial uploads or local
database replacement occurred. See the [inventory](SUPABASE_RESOURCE_INVENTORY.md)
and [pre-sync gap matrix](PRE_SYNC_READINESS.md).

## Classification decisions

| Classification | Applied to | Action |
| --- | --- | --- |
| KEEP—Critical | All financial/identity/ownership/audit tables, routines, policies, grants, constraints, indexes, historical migrations, retained fixtures, private bucket and bytes, platform infrastructure | Preserve exact history and access boundaries |
| KEEP—Future functionality | Empty categories, units, settings and variant links; optional extension/publication infrastructure | Preserve; current emptiness is not disposability |
| OPTIMIZE | Supported-API replacement for existing session revocation; migration bookkeeping, potential FK indexes and future incremental delivery | Record concrete gaps; no speculative hosted change |
| ARCHIVE OR DEPRECATE | Inactive legacy interactive Supabase-auth compatibility code | Keep inactive and retained; not authorization to remove backend identities/provider support |
| SAFE CLEANUP CANDIDATE | None | No deletion request or cleanup execution |
| UNKNOWN | Eligibility/provenance of accounts/businesses lacking exact fixture references; full Auth recovery and secret/config recreation | Retain and resolve with evidence |

Retained fixture provenance covers four businesses and two legacy Auth accounts.
The other eleven businesses are preserved, including empty ones. Known fixtures
also remain needed: three contain financial history and one reproduces the failed
legacy Storage revocation assertion. Inactive memberships are part of that
regression. Unverified Firebase users are legitimate working identities.

## Destructive manifest

This is an explicit empty manifest, **not executable deletion authorization**:

```json
{
  "project_ref": "rkwkthhdjbxkmypsvbic",
  "revision": "phase3f-audit-2026-12-08",
  "auth_user_ids": [],
  "business_ids": [],
  "database_objects": [],
  "record_filters": [],
  "storage_objects": [],
  "storage_buckets": [],
  "edge_functions": [],
  "expected_deleted_resources": 0,
  "approved": false,
  "executed": false
}
```

Every future nonempty manifest must pin exact IDs/signatures and row predicates,
current counts and source revision, positive provenance, inbound/outbound and
application dependencies, account/ownership/financial/Storage impacts, recovery
artifacts and their verification, rollback order and residual risks. Stop on count
or dependency drift. Export affected Auth/config/Storage through supported APIs;
verify recovery before asking for exact-manifest approval. Any subsequent execution
must use supported APIs and count-guarded scoped operations. No `DROP CASCADE`,
blanket truncation, managed-table DML, bucket emptying or remote reset is permitted.
An archive is itself a state change requiring a reviewed target and impact.

## Recovery evidence

Private artifacts are under
`C:/Users/Uzair M.Umair/AppData/Local/Temp/opencode/phase3f-private/`.
The folder ACL is protected and allows the current user and SYSTEM. The retained
PostgreSQL cluster directory is also ACL-protected for the current user. The
loopback capture sink encrypts JSON using current-user Windows DPAPI and verifies
exact decryption before acknowledging storage. It exposes no read/decrypt endpoint.
No plaintext snapshot or private fixture was added to Git.

| Verified artifact | Plaintext SHA-256 or result |
| --- | --- |
| Exact catalog capture, 542,739 bytes | `c46378aaf4f87e36b9b6aabddeeb386d0667c9bb720a16cad33d898e45573a8e` |
| Exact application snapshot, 227,290 bytes | `864c7b911f5782e358ce19bbb81794cbce19bee73315103bdbec264b288849c7` |
| Expanded security/managed inventory, 112,019 bytes | `97788ad8235606186c0dcc9d3a0df0dbcd9bbc95a6cc334fe2e7061d2e01e075` |
| Storage backup envelope, 660 bytes | `694a6e6bf85f31f6b4814247296832c4899a528f2433eeb09dd6f3d22435d89a` |
| Actual object bytes, 68 bytes | `6b1048f8a6d40bac0b2954c18fefa40c4ea7a96120fc2e54b7317c0e43c2bbec` |
| Deployed bridge source | Matches reviewed bundle hash in inventory |

`scripts/phase3f/rehearse-recovery.py` only creates a new uniquely named database
at `127.0.0.1`; it accepts no hosted endpoint, existing DB target, drop or reset
argument. It recreates 001–008 + 013–014 using the native harness, verifies captured
routine digests, compares all 65 routines against that baseline, restores all 32
application tables and compares every field of all 484 records. Generated columns
are recomputed and compared. UTC avoids false timestamp representation mismatches.
Loading bypasses triggers only inside the new local recovery transaction to avoid
reposting immutable financial history; every application FK is then checked.
This bypass never touched the hosted database.

Successful baseline rehearsal database: `tradebase_test_recovery_f81c744a8abc`.
Successful original-data upgrade rehearsal: `tradebase_test_recovery_c0512d0e2171`.
The latter additionally installs 009–012 after the captured hosted baseline and
verifies every original row/field remains unchanged, then rechecks FKs. Extra
additive columns are allowed; the receipt does not certify all new defaults or
hosted API behavior. Failed preliminary rehearsals remain retained for diagnosis;
none is presented as a pass. Local restored databases contain sensitive plaintext
working data behind the cluster's ACL/password; they are not encrypted backups.

Storage preservation used ordinary login of the already retained synthetic owner,
verified current business ownership and metadata, downloaded the exact legacy
object through supported Storage HTTP, checked length/hash against metadata and
encrypted the envelope. The saved envelope was decrypted and checked again.
Zero Storage writes, role changes or emails occurred; the audit session logged out.

## Recovery limits and procedure

These captures are **not complete Supabase disaster recovery**. Auth export contains
seven minimal ID/email FK stubs, not passwords, providers, refresh sessions, signing
keys or supported Auth recreation proof. Firebase Console access is unavailable.
DPAPI depends on this Windows user's key material and machine/profile recovery;
there is no independently tested portable escrow/off-machine restore. Secret
values were not exported. The one Storage object's byte integrity is proven, but
no supported-API upload/download restoration to an isolated Storage service was
performed. No second project was created for that purpose.

To repeat the bounded application rehearsal, start the retained private local
PostgreSQL cluster, provide its existing password-file path privately, and run:

```powershell
python scripts/phase3f/rehearse-recovery.py --private-root '<private capture folder>' --pg-bin '<PostgreSQL 17 bin>' --password-file '<private password file>' --port 5432 --verify-additive-upgrade
python scripts/phase3f/export-inventory.py --private-root '<private capture folder>'
```

Decryption requires the original Windows security context. Keep private diagnostics
outside Git. For any real recovery, establish supported Auth recreation and stable
UUID ownership first; restore definitions and records into an isolated environment,
validate all original contents/FKs/financial invariants, then restore Storage
through its API and verify independently fetched bytes before any reviewed cutover.
Do not point this native stub harness at Supabase. No hosted rollback is needed for
this phase because it made no schema/data cleanup changes.

## Optimization and security disposition

No qualifying duplicate index, orphan object, stale job or unreferenced removable
application resource was proven. At 1.835 MB of application relations, speculative
index removal or rewrites have no established benefit. The 28 strict FK index
diagnostics need representative plans; the estimated 213 dead tuples are reusable
space candidates under ordinary vacuum, not measured released disk. No manual
vacuum, retention reduction, index change or paid feature was used. Measured
deleted bytes, released disk and cost savings are all zero.

The direct managed-session delete in historical 014 is an open blocker. Replacing
it requires a new additive migration plus supported Auth API orchestration and
failure/retry tests; do not remove the old test or silently weaken revocation.
The bridge's live provider verification, canonical mapping, stronger protected
identity proof and Firebase-only interactive auth remain intact.

Legacy reused authenticated Storage URLs previously returned cached bytes after
membership removal. The private fixture still records `strictRawFailure=true`.
Unique-query denial and signed-capability expiry limitations do not clear that
failure. No membership-mutating diagnostic was rerun merely to reproduce it.
The fresh byte backup proves preservation only. The proposed 009 protected-object
gateway remains undeployed; any future copy/pointer switch retains the original
until a separately reviewed retention action. Already downloaded bytes cannot be
revoked. See [revocation policy](STORAGE_REVOCATION_POLICY.md).

## A–O delivery and validation

| Category | Result and practical boundary |
| --- | --- |
| A — Repository | Dedicated `feature/supabase-readiness` from clean `447863c`; published [draft PR #5](https://github.com/UzairUmair/TradeBase/pull/5) targets authentication branch; existing stacked drafts preserved; no default-branch push/merge |
| B — Inventory | Application definitions/dependencies and managed object register captured; config/Auth recovery limits explicit |
| C — Cleanup | Empty manifest; zero deletions; no candidate eligible for approval |
| D — Preserved resources | Seven accounts, 15 businesses, all financial history, four regression fixtures, one bucket/object, all migrations/guards |
| E — Authentication | Firebase-only runtime retained; six fresh hosted bridge negatives/preflight checks pass; genuine Google/native/recovery acceptance still open |
| F — Database optimization | Footprint/index/FK/statistics measured; no unsupported benefit claim or speculative hosted mutation |
| G — Storage | Sole 68-byte object backed up and independently decrypted/hash-verified; restoration and legacy revocation remain open |
| H — Security | Public RLS/grants/integrity audit passes observed checks; direct managed-session mutation flagged; secret/config custody incomplete |
| I — Migrations | 65 routines match observed baseline with reviewed formatting allowance; history drift and missing hosted 009–012 unresolved; local upgrade preserves 484 records |
| J — Financial integrity | Zero hosted aggregate violations; fresh report-only golden checks and server reconciliation pass; immutable originals preserved |
| K — Validation | 463 application tests / 37 suites, TypeScript, lint, web export, all 14 native SQL suites, upgrade, 24 bridge/header and 36 handler checks pass; 19 fresh hosted financial/report/session checks pass |
| L — Cost | Existing Free project, no exceeded quota at inspection; zero new infrastructure, billing changes or claimed savings |
| M — Readiness | Incremental protocol/command/device/recovery/role gaps recorded; synchronization not implemented or accepted |
| N — Owner actions | Resolve Firebase access and explicitly authorized recovery inbox, supported Auth recovery/revocation, migration/config custody, gateway rollout and genuine device/Google acceptance |
| O — Next phase / authorization | Continue bounded read-only audits and isolated local tests; any destructive action requires exact-manifest approval; PowerSync connection and real-data import require their separate gates |

Native SQL uses isolated PostgreSQL/Auth/Storage stand-ins. Handler tests control
network transports. Actual hosted evidence is limited to dashboard/catalog reads,
the supported Storage download, bridge probes and the read-only golden report run.
Prior genuine Phase 3E browser evidence remains historical, not a new Phase 3F
Google/native run. Gate A and pilot acceptance remain **NOT ACCEPTED**.
