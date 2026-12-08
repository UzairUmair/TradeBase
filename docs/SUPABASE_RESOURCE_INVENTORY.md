# Supabase resource inventory — Phase 3F

Audited December 8, 2026 on `feature/supabase-readiness`, based on `447863c`.
Existing Supabase Free project: `rkwkthhdjbxkmypsvbic`. Existing Firebase project:
`tradebase-5a52c`. SQLite remains the local financial engine. This inventory grants
no deletion, production, sync or pilot acceptance.

## Evidence and coverage

Hosted inspection used the connected Chrome Supabase dashboard and bounded,
read-only catalog/data queries. Exact cell `textContent` was encrypted with Windows
DPAPI outside Git. Rendered `innerText` proved unsuitable because it collapsed SQL
indentation; those initial captures were superseded. Every exported function now
matches its server-generated MD5. MD5 verifies capture fidelity, not security.

The [resource register](evidence/phase3f/resource-register.md) lists every application
table and routine signature. The [machine-readable inventory](evidence/phase3f/resource-inventory.json)
contains columns, constraints, index definitions, triggers, policies, table grants,
routine ACLs, default privileges, dependency edges, managed object identifiers,
statistics, migration hashes and aggregate integrity checks. It contains no account
records, financial records, Firebase subjects, object locations or credentials.
Sensitive row snapshots, exact routine definitions, migration statements, Edge
source and the object bytes remain encrypted outside Git.

| Resource | Hosted observation | Classification and disposition |
| --- | --- | --- |
| Application tables | 32: 25 `public`, 7 `app_private`; 484 exact rows | KEEP—Critical, except four configuration/master tables classified KEEP—Future functionality; retain all |
| Columns / constraints | 286 / 207; no unvalidated constraints | KEEP—Critical; preserve scope, arithmetic and immutability guards |
| Indexes | 76; 1,105,920 bytes; no invalid or exact duplicate indexes | KEEP—Critical; no removals based on zero scan counts |
| Application routines | 65 exact signatures; 49 private, 16 public | KEEP—Critical except the existing revocation routine marked OPTIMIZE |
| Application triggers | 42 noninternal triggers | KEEP—Critical; internal FK triggers remain managed by PostgreSQL |
| Policies / grants | 47 public/private/Storage policies; 187 selected role/table grants, plus routine ACLs/default grants | KEEP—Critical; no weakening |
| Dependencies | 890 normal/automatic edges involving application relations/routines | KEEP—Critical; supplemented by source references and FK analysis |
| Application views / sequences / enums / domains | None in observed baseline | No cleanup target; private numbering is table-based |
| Supabase Auth | 7 users; zero anonymous or banned users; 7 canonical Auth email confirmations | KEEP—Critical; account eligibility/provenance is independently UNKNOWN where unproven |
| Firebase mappings / reservations | 4 / 4; zero revoked mappings, missing Auth parents or unmatched reservations | KEEP—Critical; canonical identity and retry stability |
| Businesses / memberships | 15 / 17; 15 active owners, 2 inactive members | KEEP—Critical; inactive regression memberships remain evidence |
| Storage | One private `tradebase-attachments` bucket, one 68-byte object | KEEP—Critical; regression fixture, verified byte backup |
| Edge Functions | Exactly one deployed function: `firebase-session`, four deployments | KEEP—Critical; source verified below |
| Extensions | `plpgsql`, `pg_stat_statements`, `uuid-ossp`, `pgcrypto`, `supabase_vault` | KEEP—Critical or KEEP—Future functionality; platform ownership, no removal |
| Realtime / replication | Empty `supabase_realtime` publication; no publication tables, slots or subscriptions | KEEP—Future functionality; no PowerSync activation |
| Jobs / webhooks / Vault | No `cron.job` or `supabase_functions.hooks` relation; Vault installed with zero secrets | KEEP—Future functionality; no inferred stale jobs or deleted secrets |
| Historical migration records | Two Firebase dashboard versions only | KEEP—Critical; reconcile history, preserve originals |

## Ownership and dependency graph

Identity graph: trusted Firebase `(project, UID)` → reserved UUID → canonical
Supabase Auth user → immutable mapping → business owner and memberships → scoped
master/financial records. A shared email never changes this graph or grants access.
Canonical Auth users are backend identities; their confirmation state does not
establish Firebase email verification. The app retains Firebase's actual flag and
allows immediate unverified signup/login/business access.

Financial graph: business → operation/actor → documents and items → payments and
allocations, immutable journals/lines, stock balances/movements, audit entries and
private child-operation/numbering state. Composite FKs protect business scope.
Removing a user, business or apparently unused master can affect this graph, old
receipts, snapshots, retries and audit attribution. PostgreSQL dependency edges do
not exhaust dynamic SQL references, HTTP consumers or local SQLite dependencies.

Attachment graph: business/customer → metadata → generated legacy object path →
private bucket bytes. The sole object and metadata match. The planned 009 gateway
mapping/protected bucket are absent from hosted schema and must not be assumed.

Five private helper tables have no RLS, but their table ACLs are owner-only; schema
usage alone grants no table access. Both Firebase private tables enable RLS and
deny direct client/service-role table access. Only narrowly granted definer RPCs
operate on them. All 25 public tables enable RLS. The audit found zero anonymous
application table privileges and zero direct client financial mutation grants.
All application security-definer routines set a search path; an explicit search
path alone is not a proof that each routine's authorization is correct.

## Provenance and preservation

Four business IDs have exact retained fixture references in the private
`phase3b-http-private.json` state:

| Business ID | Fixture reference | Relevant dependency |
| --- | --- | --- |
| `0df36bc5-8df3-4309-a7b0-92d2e90a9e1a` | `fixture.business` | Sole attachment and legacy revocation regression |
| `2a643a11-8ec1-46c9-ab44-123eb46aee2e` | `golden.business` | 12 operations; independent financial constants |
| `286a79ff-06ac-4c73-b855-a9b81aab17a4` | `expansion.business` | 37 operations; pricing/returns/advances regressions |
| `80c26ccc-0074-43a6-b117-07700b65bb69` | `contention.business` | 4 operations; idempotency/stock contention evidence |

Two legacy Auth account emails exactly reference retained HTTP fixtures and own
these four businesses. This is provenance evidence only, not an identity merge or
deletion rule. Eleven other businesses lack equivalent exact fixture provenance
in the inspected private files. Names, recent sign-ins, empty ledgers, unverified
Firebase email and apparent inactivity were not used to label them disposable.
All seven accounts, all businesses and their complete graphs are retained.

## Managed resources and configuration

Ten non-system schemas were observed: `app_private`, `auth`, `extensions`,
`graphql`, `graphql_public`, `public`, `realtime`, `storage`,
`supabase_migrations`, `vault`. The additional managed-object register enumerates
47 relations (including views/sequences), 108 routine signatures, 144 constraints,
147 indexes, 12 noninternal triggers, 9 Storage policies and 12 enum/domain types
outside application schemas. These are KEEP—Critical platform infrastructure;
the nine Storage policies also appear in the combined policy register. Counts
overlap and must not be summed as independent application objects.

Six platform event triggers cover GraphQL placeholders, PostgREST DDL watches,
and optional cron/net/GraphQL access. Their presence does not establish that those
extensions or jobs are enabled. Managed routines are indexed by signature/ACL;
their full definitions and Auth service internals were not disaster-restored.
Do not edit managed schemas or infer managed account recoverability from this
metadata inventory.

Chrome confirms Supabase Email authentication enabled, listed alternative
providers including Google disabled, and no configured Third-Party Auth
integration. These legacy/backend settings do not select the interactive app
provider. The Firebase bridge is the app's active exchange boundary. The live
bridge's legacy platform JWT switch is off because it accepts Firebase tokens and
performs its own verification; six fresh negative/preflight probes pass.

Deployed `firebase-session` bundle SHA-256:
`6f990b438d1d51ed5babb4c5f3adad72da1e8b16fd44c24b3c7bdfec7c60d61e`.
It matches the Phase 3E reviewed bundle. Exact source is encrypted outside Git.
Secret **values** were not read or exported. Full project configuration, secret
recreation, JWT key custody and hosted Auth recovery remain unverified; this is
not a complete project configuration backup. Firebase Console denies the current
Google account access, so current Firebase providers, users and quota cannot be
freshly verified there. No provider or billing settings changed.

## Drift, optimization and capacity

All 65 hosted application routines match a recreated baseline of migrations
001–008 plus 013–014. Nine 001 ownership routines require a reviewed leading
indentation allowance; line endings are normalized. No arbitrary token/space
normalization is allowed. This compares routines, not every hosted managed object.
Migrations 009–012 remain absent. Hosted migration history has only
`20261207150513 firebase_identity_bridge` and
`20261207152128 firebase_session_revocation`; local 013/014 have different versions.
Missing 001–008 history does not mean those definitions are absent. No history
repair or remote migration replay was performed.

The existing `public.revoke_firebase_identity(text,text)` directly deletes
`auth.sessions`. This is classified OPTIMIZE and is a supported-API compliance
blocker. Do not exercise it for hosted cleanup. A new migration and reviewed
server orchestration must replace managed-table mutation with supported Auth
administration while preserving revocation and identity safety; historical 014
and its regression checks are retained. This audit does not certify that path.

28 foreign keys lack a strict full leading-column index under the diagnostic
query. Some business-leading or partial indexes still assist real queries. Gather
representative authorized query plans and write costs before proposing additions.
No exact duplicate index was found. Statistics reported an estimated 213 dead
tuples across tiny application tables; statistics are approximate and cumulative
since reset on November 19, not a bloat or disk-reclaim measurement. Do not run
`VACUUM FULL`, remove indexes or reduce retention on this evidence.

| Measurement | Observed value and scope |
| --- | --- |
| SQL `pg_database_size` | 14,644,915 bytes at catalog capture; database logical/storage accounting scope |
| Application relations, including indexes | 1,835,008 bytes; indexes 1,105,920 bytes |
| Supabase dashboard | 28.68 MB; rounded 0.03 / 0.5 GB, 6%; different scope/update timing |
| Free usage cycle | December 5, 2026–January 5, 2027; no exceeded quotas shown |
| MAU / function invocations | 5 / 50,000; 13 / 500,000 at usage inspection |
| Third-party MAU / egress | 1 / 50,000; 0.001 / 5 GB |
| Storage / Realtime | Rounded 0 / 1 GB; zero connections/messages shown |

Dashboard counters are delayed snapshots, not exact current identity/object counts.
No resource was removed, no disk was released and no monetary saving is claimed.
The measured footprint offers no reason for speculative deletion or paid capacity.
Future replication, WAL, snapshots, attachments and recovery egress need a measured
Free-capacity budget before synchronization. See [readiness](PRE_SYNC_READINESS.md).
