# Phase 3F audit tools

These are bounded tools for the existing development project. They do not authorize
cleanup, add synchronization, or provide full Supabase disaster recovery. Read
`docs/SUPABASE_CLEANUP_REPORT.md` before use. No private capture belongs in Git.

| Tool | Purpose and boundary |
| --- | --- |
| `catalog.sql` | Read-only application definitions, ACLs, dependencies, sizes, statistics and migration hashes |
| `data-audit.sql` | Read-only counts and private identity/business/object provenance; result is sensitive |
| `security-audit.sql` | Read-only security checks and managed object register; migration statements stay private |
| `application-snapshot.sql` | Read-only application records and minimal Auth FK stubs; result is sensitive |
| `private-audit-store.py` | Windows current-user DPAPI sink on loopback; exact decrypt verification; no read endpoint |
| `analyze-captures.py` | Decrypt locally; print allowlisted schema/count/provenance facts or regenerate the snapshot query |
| `rehearse-recovery.py` | Create a new loopback native-harness DB, restore records, compare all fields and verify FKs; optional 009–012 upgrade |
| `capture-storage.mjs` | Ordinary retained synthetic-owner login, exact Storage download/hash verification and encrypted capture, then logout |
| `verify-hosted-financial.mjs` | Read-only golden reports/reconciliation/journals and actual second-account/anonymous denials, then audit-session logout |
| `export-inventory.py` | Decrypt locally and publish reviewed record-free metadata, aggregate counts and classifications |

Use a private folder outside Git with its ACL restricted to the current Windows
user and SYSTEM. Reuse the retained cluster's private password file; do not print
it or place credentials on command lines. The recovery harness creates sensitive
plaintext local working records, so its cluster directory also needs a protected
ACL. DPAPI requires the original user's Windows key material and is not tested
portable escrow. Native Auth/Storage stubs do not restore hosted Auth or objects.

```powershell
python scripts/phase3f/private-audit-store.py --self-test
python scripts/phase3f/private-audit-store.py --private-root '<restricted folder outside Git>' --port 8873
```

The sink serves only known SQL filenames under `/query/<stem>` and accepts JSON
under `/capture/<label>`. Use the authorized Chrome SQL editor to execute reviewed
read-only queries. Capture exact result-cell `textContent` in bounded chunks;
`innerText` collapses whitespace inside SQL definitions. Never send a raw result to
logs, commit it, or return it in a browser tool response. Pass the result directly
to the loopback sink. Check `encrypted` and `round_trip_verified` in its receipt.
Query filenames are registered at startup; restart only the owned sink process if
adding a file. Stop the sink and close owned audit tabs when finished.

```powershell
python scripts/phase3f/rehearse-recovery.py --private-root '<capture folder>' --pg-bin '<PostgreSQL 17 bin>' --password-file '<private file>' --port 5432 --verify-additive-upgrade
python scripts/phase3f/export-inventory.py --private-root '<capture folder>'
node scripts/phase3f/capture-storage.mjs '<absolute retained HTTP fixture outside Git>'
node scripts/phase3f/verify-hosted-financial.mjs '<absolute retained HTTP fixture outside Git>'
```

The two Node tools require the configured existing public project URL/key and the
already retained synthetic account fixture. They send no email, create no business
and invoke no posting command. They create ordinary Auth audit sessions and log
them out via supported APIs. Do not replace those fixtures with real accounts or
rerun the historical full fixture creator to obtain new credentials.

Record classifications in the exporter are an explicit reviewed table/function
allowlist, not an inference from emptiness. Re-review new schema/resources and the
sanitized output before publication. Catalog dependency edges do not include every
dynamic SQL, client, recovery or retention dependency. No deletion runner exists.
