param(
  [Parameter(Mandatory=$true)][string]$PgBin,
  [Parameter(Mandatory=$true)][string]$PasswordFile,
  [ValidateRange(1024,65535)][int]$Port = 55441
)
$ErrorActionPreference = 'Stop'
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$psql = Join-Path $PgBin 'psql.exe'
$createdb = Join-Path $PgBin 'createdb.exe'
$previousPassword = $env:PGPASSWORD
$previousTimeout = $env:PGCONNECT_TIMEOUT
$previousOptions = $env:PGOPTIONS
try {
  $env:PGPASSWORD = (Get-Content -LiteralPath $PasswordFile -Raw).Trim()
  $env:PGCONNECT_TIMEOUT = '5'
  $env:PGOPTIONS = '-c client_min_messages=warning -c statement_timeout=30000 -c lock_timeout=10000'
  $database = 'tradebase_test_firebase_' + [Guid]::NewGuid().ToString('N').Substring(0,12)
  & $createdb -w -h 127.0.0.1 -p $Port -U postgres $database
  if ($LASTEXITCODE -ne 0) { throw 'Could not create isolated database.' }
  $connection = @('-X','-w','-h','127.0.0.1','-p',"$Port",'-U','postgres','-d',$database,'-v','ON_ERROR_STOP=1','-q')
  $output = & $psql @connection -f (Join-Path $root 'api/supabase/tests/bootstrap-native.sql') 2>&1
  if ($LASTEXITCODE -ne 0) { throw 'Bootstrap failed.' }
  foreach ($migration in (Get-ChildItem (Join-Path $root 'api/supabase/migrations/*.sql') | Sort-Object Name)) {
    $output = & $psql @connection -f $migration.FullName 2>&1
    if ($LASTEXITCODE -ne 0) { Write-Output $output; throw "Migration failed: $($migration.Name)" }
  }
  foreach ($test in (Get-ChildItem (Join-Path $root 'api/supabase/tests/*.sql') | Where-Object { $_.Name -notmatch '^bootstrap-|^concurrency-' } | Sort-Object Name)) {
    $output = & $psql @connection -f $test.FullName 2>&1
    if ($LASTEXITCODE -ne 0) { Write-Output $output; throw "Acceptance failed: $($test.Name)" }
    Write-Output "PASS: $($test.Name)"
  }
  Write-Output "Retained isolated database: $database"
} finally {
  $env:PGPASSWORD = $previousPassword
  $env:PGCONNECT_TIMEOUT = $previousTimeout
  $env:PGOPTIONS = $previousOptions
}
