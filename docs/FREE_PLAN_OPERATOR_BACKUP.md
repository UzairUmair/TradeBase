# TradeBase Free-plan operator backups

The Windows job exports one PostgreSQL database and every object listed in its
Storage inventory. It uses PostgreSQL 17.12 client tools and age 1.4.0. Run
it before an approved production change as well as on the daily schedule.
This is infrastructure recovery for the operator. Shopkeepers use the
app's regular save, sync, and portable workspace backup features.

## Configure the owner machine

This Windows machine has a prepared configuration at
`%LOCALAPPDATA%\TradeBaseOperatorBackup\config\operator.json`, an empty
protected archive directory, and a separate recovery identity under
`%LOCALAPPDATA%\TradeBaseOperatorRecovery`. The PostgreSQL 17 client
verified the Supabase session pooler's identity with the downloaded
project CA and reached the password challenge. Use the existing database
password if available. If you rotate it, update any direct database
clients before running the backup and update this job's stored password.

From the TradeBase repository in your PowerShell terminal, enter the
credentials into the masked prompts. The file remains readable by the
Windows account that saved it. After a password rotation, pass
`-Credential database` to update only the database password.

```powershell
$config = Join-Path $env:LOCALAPPDATA 'TradeBaseOperatorBackup\config\operator.json'
pwsh -NoProfile -File scripts/operator-backup.ps1 -Config $config -Mode credentials
```

### Set up another Windows operator machine

1. Create a backup directory and a separate configuration directory outside
   Git, preferably on an encrypted local volume. Restrict both directories
   to the scheduled Windows user and SYSTEM. Keep the operator configuration
   and the two credential files as restricted children. The Windows wrapper
   rejects other allowed principals on these paths.
2. Generate an age identity with `age-keygen -o <private-identity-file>`.
   Keep a separate offline copy of the private identity and save only the
   recipient from `age-keygen -y <private-identity-file>` in the job's
   configuration. Schedule execution needs no recovery identity.
3. In the existing TradeBase project, obtain the direct database endpoint or
   the **session** pooler endpoint, database login, and CA certificate. Use
   TLS hostname verification. For Storage use the project's server-only
   service-role credential for the authenticated object API. Enter both
   secrets directly into PowerShell's masked prompt under the Windows user
   that will run the task. [Supabase migration and backup guidance](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore) ·
   [Private Storage download API](https://supabase.com/docs/guides/storage/serving/downloads).

```powershell
Read-Host 'Database password' -AsSecureString | Export-Clixml -LiteralPath $databasePasswordFile
Read-Host 'Storage service-role credential' -AsSecureString | Export-Clixml -LiteralPath $storageKeyFile
```

Use an owner-controlled JSON file with these fields. All paths are absolute.

```json
{
  "backupRoot": "<protected backup directory>",
  "nodePath": "<Node executable>",
  "pgBin": "<PostgreSQL client tools directory>",
  "agePath": "<age executable>",
  "ageRecipient": "<public age recipient>",
  "databaseHost": "<TradeBase direct DB host or session pooler>",
  "databasePort": 5432,
  "databaseUser": "<configured PostgreSQL user>",
  "databaseRootCertificate": "<project CA PEM>",
  "databasePasswordFile": "<owner-encrypted CLIXML>",
  "storageKeyFile": "<owner-encrypted CLIXML>"
}
```

```powershell
pwsh -NoProfile -File scripts/operator-backup.ps1 -Config $config -Mode backup
pwsh -NoProfile -File scripts/operator-backup.ps1 -Config $config -Mode status
pwsh -NoProfile -File scripts/operator-backup.ps1 -Config $config -Mode schedule
```

Register the task after the first export and restore rehearsal pass. The
task targets **02:00 Asia/Karachi** daily, permits missed-run catch-up, and
ignores overlapping instances. It runs under the signed-in Windows
identity that can decrypt the CLIXML. If that user is signed out, the
machine is asleep, or connectivity is unavailable, check the last success
and run an on-demand backup. If a process is forcibly terminated, verify
that no job is active before removing the empty `.active` lock. Preserve
the previous recovery point.

## What the archive proves

- A single read-only repeatable-read PostgreSQL snapshot covers the custom
  format dump, financial checks, and Storage inventory. Dump bytes stream
  directly into age. The archive includes schema definitions, data,
  owners, grants, sequence state, application mappings and migration
  history present in the selected database. The encrypted manifest
  captures a role inventory and memberships. Tooling for applying the
  managed role and schema differences to another hosted project still
  requires a separate reviewed restore.
- Storage bytes are encrypted individually. The encrypted inventory records
  the object path, length, SHA-256, relevant metadata, version, and capture
  time. Downloads compare the recorded length and ETag when provided. A new
  database view of the Storage inventory must match the first one before
  promotion. An absent object or changed inventory fails the backup.
  Schedule in a quiet write window. PostgreSQL and Storage do not share a
  transaction. The manifest records the capture window for reconciliation.
- The archive provides database and Storage recovery material. Preserve
  hosting configuration and Edge Function source revision separately.
  The Firebase project and its authentication accounts remain external.
  Rotate credentials separately if necessary. Use the provider's supported
  restore procedure for managed schemas and review installed extensions,
  custom roles, hooks, scheduled jobs, and external integrations.
- Status shows last attempt, last successful backup, size and object count,
  last successful restore, and retained points. A failed attempt does not
  replace the last success. Retain the most recent seven daily and four
  weekly points as the starting review policy. The job does not delete
  old verified points. Keep the last successful and last restored points
  before pruning under the approved policy. Measure the actual hosted size
  before choosing storage capacity and off-machine retention.

## Restore rehearsal

Use a disposable PostgreSQL cluster on loopback with egress disabled,
matching extensions and the required roles already prepared. The operator
restore requires a new database name beginning with `tradebase_restore_`
and aborts if it already exists. Set the standard PostgreSQL environment
for that disposable cluster separately. Restore checks encrypted Storage
bytes and database metadata. It does not write those objects to hosted Storage.

```powershell
pwsh -NoProfile -File scripts/operator-backup.ps1 -Config $config -Mode restore -BackupId $id -Identity $privateIdentity
```

The first local rehearsal used synthetic data from the prior PostgreSQL
pilot and a separate HTTP Storage fixture. It is recorded in the checkpoint.
The hosted credential configuration, first production export, scheduled task
registration, matching hosted restore, and off-machine copy are pending.
