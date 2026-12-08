# Legacy workspace recovery

The historical `tradebase.db` is preserved. Production account attachment never opens it, migrates its schema, copies its businesses, or assigns it to the next person who signs in. Historical unscoped attachment and recovery directories are likewise preserved.

`inspectLegacyWorkspaceMetadata()` in `src/services/legacyWorkspaceStorage` performs native file existence and size detection only, returning `{status:'present'|'absent'|'unknown',locked:true,bytes?}`. Web returns `unknown` because SQLite's backing storage is platform-specific; detection must not open a SQLite connection to find out. Metadata does not include business names, contact details, row counts, or financial values. This may support a protected recovery notice without disclosing workspace contents.

No automatic migration is authorized. A UUID present in a legacy business row, an unlocked app PIN, a matching business name, or possession of an unowned archive does not establish account ownership. When ownership cannot be demonstrated through an explicit, reviewed recovery mechanism, keep the workspace locked and retain the original files. Never call `openDatabaseAsync('tradebase.db')` as a fallback after authentication or account attachment fails.

A future approved migration must establish project/account ownership before inspecting rows, validate all business memberships, preserve a source recovery copy, and import into the verified account's file with an owner marker and account-scoped attachment paths. It must be resumable without duplicates and must not silently seed an empty local business for a cloud metadata-only record. The current implementation supplies safe metadata detection and locked retention, not a claim or transfer workflow.

Backup preview/restore is not an ownership workaround. Unowned raw SQLite files and older archives need a separately authorized recovery path; normal account restore must deny them. Account envelope and database marker validation must precede disclosure of business previews. Encryption protects bytes and integrity but a recovery key alone does not prove which authenticated account owns a workspace.
