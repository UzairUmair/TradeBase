param(
  [Parameter(Mandatory=$true)][string]$PgBin,
  [Parameter(Mandatory=$true)][string]$PasswordFile,
  [ValidateRange(1024,65535)][int]$Port = 55434,
  [string]$EvidenceFile
)
$ErrorActionPreference = 'Stop'
$syncRepo = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$syncPsql = Join-Path $PgBin 'psql.exe'
$syncCreatedb = Join-Path $PgBin 'createdb.exe'
$syncPreviousPassword = $env:PGPASSWORD
$syncPreviousOptions = $env:PGOPTIONS
$syncPreviousTimeout = $env:PGCONNECT_TIMEOUT
$syncResults = @()
try {
  $env:PGPASSWORD = (Get-Content -LiteralPath $PasswordFile -Raw).Trim()
  if (!$env:PGPASSWORD) { throw 'Password file is empty.' }
  $env:PGCONNECT_TIMEOUT = '5'
  $env:PGOPTIONS = '-c client_min_messages=warning -c statement_timeout=30000 -c lock_timeout=10000'
  $syncDb = 'tradebase_test_sync_' + [Guid]::NewGuid().ToString('N').Substring(0,12)
  & $syncCreatedb -w -h 127.0.0.1 -p $Port -U postgres $syncDb
  if ($LASTEXITCODE -ne 0) { throw 'Could not create isolated database.' }
  $syncConnection = @('-X','-w','-h','127.0.0.1','-p',"$Port",'-U','postgres','-d',$syncDb,'-v','ON_ERROR_STOP=1','-q')
  function Invoke-SyncSql([string]$syncFile) {
    $syncOutput = & $syncPsql @syncConnection -f $syncFile 2>&1
    if ($LASTEXITCODE -ne 0) { Write-Output $syncOutput; throw "SQL failed: $(Split-Path $syncFile -Leaf)" }
  }
  Invoke-SyncSql (Join-Path $syncRepo 'api/supabase/tests/bootstrap-native.sql')
  $syncMigrations = Get-ChildItem (Join-Path $syncRepo 'api/supabase/migrations/*.sql') | Sort-Object Name
  foreach ($syncMigration in $syncMigrations | Where-Object { $_.Name -lt '202612080015' }) { Invoke-SyncSql $syncMigration.FullName }
  # Historical revocation assertions run on their immutable historical schema.
  $syncHistorical = @('ownership.sql','financial.sql','storage.sql','security-catalog.sql','lifecycle.sql','financial-expansion.sql','master-parity.sql','attachment-transfer.sql','reporting.sql','private-attachment-gateway.sql','restricted-roles.sql','financial-lifecycle.sql','master-parity-completion.sql','firebase-identity-bridge.sql')
  foreach ($syncTest in $syncHistorical) {
    Invoke-SyncSql (Join-Path $syncRepo "api/supabase/tests/$syncTest")
    $syncResults += @{ suite=$syncTest; phase='historical-001-014'; result='passed' }
    Write-Output "PASS historical: $syncTest"
  }
  $syncPilotBoundary = '202612100043_sync_financial_pilot_gate.sql'
  foreach ($syncMigration in $syncMigrations | Where-Object { $_.Name -ge '202612080015' -and $_.Name -lt $syncPilotBoundary }) { Invoke-SyncSql $syncMigration.FullName }
  foreach ($syncTest in @('sync-command-receipts.sql','device-feed.sql','supported-session-revocation.sql','sync-lookup-updates.sql','sync-catalog-updates.sql','sync-warehouse-lifecycle.sql','sync-catalog-lifecycle.sql','sync-business-profile.sql','sync-document-number-reservations.sql','sync-document-numbering-api.sql','sync-accounting-period-history.sql','sync-document-preference-revisions.sql')) {
    Invoke-SyncSql (Join-Path $syncRepo "api/supabase/tests/$syncTest")
    $syncResults += @{ suite=$syncTest; phase='production-sync'; result='passed' }
    Write-Output "PASS production: $syncTest"
  }
  # Existing financial/security suites must still pass after the additive changes.
  foreach ($syncTest in $syncHistorical | Where-Object { $_ -ne 'firebase-identity-bridge.sql' }) {
    Invoke-SyncSql (Join-Path $syncRepo "api/supabase/tests/$syncTest")
    $syncResults += @{ suite=$syncTest; phase='post-upgrade'; result='passed' }
    Write-Output "PASS post-upgrade: $syncTest"
  }
  $syncIntakeBoundary = '202612100045_sync_pilot_enrollment_status.sql'
  foreach ($syncMigration in $syncMigrations | Where-Object { $_.Name -ge $syncPilotBoundary -and $_.Name -lt $syncIntakeBoundary }) { Invoke-SyncSql $syncMigration.FullName }
  Invoke-SyncSql (Join-Path $syncRepo 'api/supabase/tests/sync-financial-pilot-gate.sql')
  $syncResults += @{ suite='sync-financial-pilot-gate.sql'; phase='financial-pilot'; result='passed' }
  Write-Output 'PASS financial pilot: sync-financial-pilot-gate.sql'
  Invoke-SyncSql (Join-Path $syncRepo 'api/supabase/tests/sync-pilot-session-rebind.sql')
  $syncResults += @{ suite='sync-pilot-session-rebind.sql'; phase='financial-pilot'; result='passed' }
  Write-Output 'PASS financial pilot: sync-pilot-session-rebind.sql'
  foreach ($syncMigration in $syncMigrations | Where-Object { $_.Name -ge $syncIntakeBoundary }) { Invoke-SyncSql $syncMigration.FullName }
  $syncRecord = @{ database=$syncDb; host='127.0.0.1'; port=$Port; suites=$syncResults; hosted=$false; migrations=@($syncMigrations.Name) }
  if ($EvidenceFile) { $syncRecord | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $EvidenceFile -Encoding UTF8 }
  Write-Output "Retained isolated production-sync database: $syncDb"
} finally {
  $env:PGPASSWORD=$syncPreviousPassword
  $env:PGOPTIONS=$syncPreviousOptions
  $env:PGCONNECT_TIMEOUT=$syncPreviousTimeout
}
