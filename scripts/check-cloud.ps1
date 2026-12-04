param(
  [Parameter(Mandatory=$true)][string]$PgBin,
  [Parameter(Mandatory=$true)][string]$PasswordFile,
  [int]$Port = 55432
)
$ErrorActionPreference = 'Stop'
if ($Port -lt 1024 -or $Port -gt 65535) { throw 'Invalid development port.' }
$root = Split-Path $PSScriptRoot -Parent
$psql = Join-Path $PgBin 'psql.exe'
$createdb = Join-Path $PgBin 'createdb.exe'
$previousPassword = $env:PGPASSWORD
$previousOptions = $env:PGOPTIONS
$runId = [Guid]::NewGuid().ToString('N').Substring(0,12)
$databases = @()
try {
  $env:PGPASSWORD = (Get-Content -LiteralPath $PasswordFile -Raw).Trim()
  $env:PGOPTIONS = '-c statement_timeout=30000 -c lock_timeout=10000 -c client_min_messages=warning'
  foreach ($pass in 1..2) {
    $database = "tradebase_test_${runId}_${pass}"
    & $createdb -h 127.0.0.1 -p $Port -U postgres $database
    if ($LASTEXITCODE -ne 0) { throw 'Could not create isolated test database.' }
    $databases += $database
    $connection = @('-X','-h','127.0.0.1','-p',"$Port",'-U','postgres','-d',$database,'-v','ON_ERROR_STOP=1')
    & $psql @connection -q -f (Join-Path $root 'supabase/tests/bootstrap-native.sql')
    if ($LASTEXITCODE -ne 0) { throw 'Native PostgreSQL harness failed.' }
    foreach ($migration in (Get-ChildItem (Join-Path $root 'supabase/migrations/*.sql') | Sort-Object Name)) {
      # Each migration owns its BEGIN/COMMIT boundary.
      & $psql @connection -q -f $migration.FullName
      if ($LASTEXITCODE -ne 0) { throw "Migration failed: $($migration.Name)" }
    }
    foreach ($test in @('ownership.sql','financial.sql','storage.sql','security-catalog.sql')) {
      & $psql @connection -q -f (Join-Path $root "supabase/tests/$test")
      if ($LASTEXITCODE -ne 0) { throw "PostgreSQL acceptance failed: $test" }
    }
    Write-Output "PASS: migration dry run $pass and PostgreSQL acceptance ($database)"
  }
  Write-Output 'Native PostgreSQL SQL acceptance passed twice. Auth/Storage HTTP services were not exercised.'
} finally {
  # Keep these synthetic databases for inspection; no existing database is reset.
  $env:PGPASSWORD = $previousPassword
  $env:PGOPTIONS = $previousOptions
  Write-Output ('Disposable databases created: ' + ($databases -join ', '))
}
