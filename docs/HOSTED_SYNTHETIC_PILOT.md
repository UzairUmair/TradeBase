# TradeBase hosted synthetic pilot

## Current rollout scope

Automatic app saving and catch-up are the active scope. The operator backup
workflow is separate. Use the [current deployment candidate](HOSTED_PILOT_CANDIDATE.md)
for the updated catalog comparison, preservation checks, and exact enrollment
controls. The older prerequisites below record the preceding work plan.

## Hosted catalog evidence — December 10, 2026

The later Chrome check confirmed the production project, its Free plan,
the same two migration-history entries, and the absence of scheduled
project backups on that plan. A protected logical database backup and
separate Storage byte export still need verified restoration before
deployment. No hosted changes were made during this check.

The authenticated dashboard SQL editor for the existing Free project
`rkwkthhdjbxkmypsvbic` executed read-only SQL transactions. The project
reported a 14 MB database, 25 RLS-enabled public tables, 15 businesses,
53 operations, 18 financial documents, 41 journals, and one Storage
object with 68 bytes in its metadata. Existing records are outside the
pilot. These aggregates describe the observed project state.

The migration ledger has `20261207150513 firebase_identity_bridge` and
`20261207152128 firebase_session_revocation`. The schema contains the
legacy financial command and Firebase identity table. The inspected
versioned device, receipt, feed, snapshot, reservation and numbered
posting RPCs were absent. The device/receipt/numbering tables, supported
Firebase revocation table, financial drafts/corrections, and idempotent
master creation receipts were also absent. The Edge Function list showed
`firebase-session`. The Storage policies include legacy attachment policies.
The public legacy command and master routines observed in the catalog
are executable by authenticated users and have no anonymous execution grant.

### Targeted definition comparison

A read-only catalog query compared function-body fingerprints,
security-definer flags, and authenticated and anonymous execution access
against disposable PostgreSQL references through migrations 008 and 014.
Of nine hosted routines returned, seven matched the corresponding
reference body and tested access. Those included the four Firebase
identity RPCs through 014, and `public.post_command`,
`app_private.post_command_financial` and `public.update_master`
through 008. The hosted posting functions differ from the 014 reference,
which includes the subsequent lifecycle changes.

A second query normalized whitespace in `public.create_business` and
`app_private.is_signed_in`, the two initial fingerprint differences.
Their normalized bodies, volatility and empty search paths matched the
repository reference. All nine sampled hosted routines therefore matched
their corresponding reference after this comparison.
`public.resolve_private_attachment_download`, present in the 014
reference, was absent from the hosted sample. The comparison did not
include every role grant, policy, trigger, or constraint.

[Migration history](https://supabase.com/dashboard/project/rkwkthhdjbxkmypsvbic/database/migrations) ·
[SQL Editor](https://supabase.com/dashboard/project/rkwkthhdjbxkmypsvbic/sql) ·
[Edge Functions](https://supabase.com/dashboard/project/rkwkthhdjbxkmypsvbic/functions)

## Free-plan capacity — December 10, 2026

The December 5 to January 5 billing cycle's dashboard reported the
following usage in the organization that hosts TradeBase.

| Meter | Dashboard usage | Free-plan allowance |
| --- | ---: | ---: |
| Database size | 28.68 MB for TradeBase | 0.5 GB per project |
| Uncached egress | 0.005 GB | 5 GB |
| Cached egress | 0 GB | 5 GB |
| Monthly active users | 8 | 50,000 |
| Monthly active third-party users | 4 | 50,000 |
| Edge Function invocations | 71 | 500,000 |
| Storage size | 0 GB displayed | 1 GB |

The dashboard database meter and the SQL catalog check were separate
measurements. The dashboard counters were collected before pilot activation
and include existing use. Recheck the current cycle immediately before
activation and record the synthetic pilot's measured delta afterward.
[Supabase organization usage](https://supabase.com/dashboard/org/mkqhofrouhpuwdgzjgws/usage)

## Migration reconciliation

This is preparation for the approval manifest. Hosted equivalents remain
provisional wherever only catalog markers were observed. Compare exact
definitions, ownership, grants, policies and trigger order with disposable
reference databases before selecting a deployment bundle.

| Repository migrations | Hosted evidence | Required action and dependency |
|---|---|---|
| 001 ownership, 002 financial, 003 Storage, 004 lifecycle | Legacy ownership, financial relations and attachment policies exist | Match definitions before accepting the base. Preserve existing business, operation and object IDs. High impact |
| 005 expansion, 006 master parity, 007 attachments, 008 reporting | Existing expansion/masters/attachments markers. Prior dashboard evidence recorded reporting | Compare functions, table constraints, triggers and scopes. Stage additive corrections only for discrepancies. High impact |
| 009 private gateway | Legacy Storage policies and single Firebase Edge Function observed | Identify dependencies on shared private helpers before migration selection. Keep private attachment delivery disabled for this pilot. High impact |
| 010 restricted roles | Exact policy diff pending | Review effects on every existing role before applying dependent changes. High impact |
| 011 financial lifecycle, 012 master parity completion | Draft and correction tables and master create receipts absent | Validate the reviewed upgrades against a preserved copy of the hosted base. High impact |
| 013 Firebase identity bridge, 014 Firebase revocation | Alternate migration identifiers above. Identity table observed | Compare function bodies, private schema and grants. Retain the existing deployed history rows. High impact |
| 015–021 receipts, device feed, supported revocation, write fence and compatibility | Key RPCs and tables absent from project | Verify dependencies and install new routes with the 043 gate already effective before clients can call them. Review Firebase Edge Function compatibility with supported revocation. High impact |
| 022–036 command parity, inventory, periods and master data | Receipt executor absent | Use reviewed dependency order. Validate the pilot command set and preservation of historical financial records in a disposable copy. High impact |
| 037–042 numbering, preferences and period metadata | Versioned number RPCs and authority tables absent | Apply only after verified executor migration. Preserve historical numbers and original receipt bytes. High impact |
| 043 financial pilot authorization | Local candidate, awaiting acceptance | Explicit grant with one account, empty business, pending initial device, exact initialization operation and expiry. Test closed-by-default behavior. High impact |
| 044 Firebase pilot session rebind | Local SQL, bridge and client checks passed | Deploy the reviewed migration before the Edge Function attestation change. Scope attestation to the approved canonical account with `SYNC_PILOT_ACCOUNT_ID`. Enroll the initial device while its original session is current. High impact |

The exact migration filenames are versioned under
[`api/supabase/migrations`](../api/supabase/migrations). The final approval
manifest must list individual hashes of the specific hosted deployment
files, dependencies, expected catalog deltas and restore evidence.
The [deployment candidate](HOSTED_PILOT_CANDIDATE.md) records the source
digests and the migration-order rehearsal through 044.

### Local upgrade rehearsals

A disposable reference installed 001–008 and 013–014 first, matching
the candidate hosted order. Applying 009–012 and 015–043 afterward
preserved the IDs and selected accounting values of two synthetic
businesses, 26 operations, 14 documents, 56 journal lines and two stock
positions. The 043 gate suite still passed on that upgraded database.

A second disposable database applied the same 33 pending migration files
in one transaction, using one outer transaction boundary in place of
each file's outer boundary. The 043 gate suite passed there too. This
rehearsal establishes that the tested SQL can commit atomically with the
gate in place. Full hosted schema reconciliation and restoration of
affected hosted resources still need evidence.

## Proposed financial-only scope

One synthetic Firebase account mapped to its canonical UUID, one
new business, and one initial billing device at generation 1. Exact
identities and the initialization operation ID are pending approved
provisioning and must be bound before the grant can be activated.
The grant expires after at most seven days. Private attachments,
replacement-device enrollment and writable recovery remain outside this scope.

The candidate supports empty business initialization, customer/supplier
and catalog creation, financial account creation, owner deposits and
withdrawals, purchases, invoices and cash sales, customer and supplier
payments, expenses, and scoped party/catalog edits. The first command is
the exact staged initialization operation. Normal delivery requires both
verified document-number ranges on the same device generation.

Expected essential fixture totals are 90 stock units, PKR 72,000 stock
value, PKR 90,500 cash, zero receivables, PKR 60,000 payables,
PKR 2,500 net profit, PKR 162,500 assets and PKR 102,500 equity.
The isolated migration-043 pilot run reached those results using the
app's production worker and a file-backed SQLite workspace. The online
owner deposit was confirmed before disconnect. A purchase, invoice,
both payments and an expense persisted through reopening SQLite and
were confirmed on the next worker run. Both reserved document numbers
matched PostgreSQL. The run made 30 loopback RPCs with 18,041 request
body bytes and 69,718 response body bytes. It used synthetic Auth and
plain loopback HTTP.

The migration-044 rerun used the same financial scenario and rotated the
Firebase bridge session before uploading the offline queue. Device
possession rebind and the original document numbers passed. It used 36
loopback requests, 19,327 request-body bytes and 71,403 response-body bytes.

The synthetic pilot must reject unapproved businesses, foreign
device generations, excluded commands, duplicate claims and altered
receipts. Estimate under 10 MB of financial request/response bodies for
the initial functional checks, excluding app download and auth.
This is a planning ceiling. Hosted measurements are pending.

## Approval prerequisites and stop conditions

1. Obtain the exact definition diff and verify a recoverable backup of
   affected application data, Auth identity references and Storage
   objects using a disposable restore. A database backup alone does
   not contain Storage object bytes. [Supabase backup scope](https://supabase.com/docs/guides/platform/backups)
2. Verify fresh Firebase login, session rotation on offline restart,
   device possession and revocation. The current Firebase bridge can
   mint a new Supabase session on refresh. Migration 044 requires the
   approved installation to prove possession before the new session
   can use billing authority. Repeat the isolated result with the
   reviewed hosted scope and installed app.
3. Verify the remaining rollout prerequisites, recheck Free usage
   and finalize the bundle, synthetic identities and approval.
   [Supabase migration workflow](https://supabase.com/docs/guides/deployment/database-migrations) ·
   [Supabase usage and billing](https://supabase.com/docs/guides/platform/billing-on-supabase)
4. After the exact host changes are approved, install and verify
   the gated bundle, provision the named account and business,
   bind the initial device, and run online and offline-to-online
   scenarios through the normal app. Collect only sanitized evidence.

Stop on catalog drift, any unexpected existing-record change, an
authorization failure, numbers that differ across local and cloud,
duplicate financial effects, or insufficient Free-plan capacity.
Disable client eligibility and revoke the pilot grant under the
business lock. Preserve all local intents, sealed receipts and records.
Use a reviewed forward correction for deployment issues. Keep the
verified recovery material for a separately authorized restoration.
