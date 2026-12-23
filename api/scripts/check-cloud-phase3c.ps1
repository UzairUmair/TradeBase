param(
  [Parameter(Mandatory=$true)][string]$PgBin,
  [Parameter(Mandatory=$true)][string]$PasswordFile,
  [ValidateRange(1024,65535)][int]$Port = 55432
)
$ErrorActionPreference = 'Stop'
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$psql = Join-Path $PgBin 'psql.exe'
$createdb = Join-Path $PgBin 'createdb.exe'
$originalTests = @('ownership.sql','financial.sql','storage.sql','security-catalog.sql',
  'lifecycle.sql','financial-expansion.sql','master-parity.sql','attachment-transfer.sql','reporting.sql')
$newTests = @('private-attachment-gateway.sql','restricted-roles.sql','financial-lifecycle.sql','master-parity-completion.sql')
$migrations = @(foreach ($number in 1..12) {
  $prefix = if ($number -le 8) { '20261204{0:D4}_' -f $number } else { '20261205{0:D4}_' -f $number }
  $matching = @(Get-ChildItem (Join-Path $root "api/supabase/migrations/$prefix*.sql"))
  if ($matching.Count -ne 1) { throw "Expected exactly one migration: $prefix" }
  $matching[0]
})
$requiredFiles = @($psql,$createdb) + @(foreach ($test in @('bootstrap-native.sql') + $originalTests + $newTests) { Join-Path $root "api/supabase/tests/$test" })
foreach ($file in $requiredFiles) {
  if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Required file missing: $file" }
}
$previousPassword = $env:PGPASSWORD
$previousOptions = $env:PGOPTIONS
$previousTimeout = $env:PGCONNECT_TIMEOUT
$databases = @()
try {
  $env:PGPASSWORD = (Get-Content -LiteralPath $PasswordFile -Raw).Trim()
  if (!$env:PGPASSWORD) { throw 'Password file is empty.' }
  $env:PGOPTIONS = '-c statement_timeout=30000 -c lock_timeout=10000 -c client_min_messages=warning'
  $env:PGCONNECT_TIMEOUT = '5'
  $runId = [Guid]::NewGuid().ToString('N').Substring(0,12)
  foreach ($pass in 1..2) {
    $database = "tradebase_test_3c_${runId}_${pass}"
    & $createdb -w -h 127.0.0.1 -p $Port -U postgres $database
    if ($LASTEXITCODE -ne 0) { throw 'Could not create isolated test database.' }
    $databases += $database
    $connection = @('-X','-w','-h','127.0.0.1','-p',"$Port",'-U','postgres','-d',$database,'-v','ON_ERROR_STOP=1')
    $sqlOutput = & $psql @connection -q -f (Join-Path $root 'api/supabase/tests/bootstrap-native.sql') 2>&1
    if ($LASTEXITCODE -ne 0) { Write-Output $sqlOutput; throw 'Native test bootstrap failed.' }
    foreach ($migration in $migrations) {
      $sqlOutput = & $psql @connection -q -f $migration.FullName 2>&1
      if ($LASTEXITCODE -ne 0) { Write-Output $sqlOutput; throw "Migration failed: $($migration.Name)" }
    }
    foreach ($test in $originalTests + $newTests) {
      $sqlOutput = & $psql @connection -q -f (Join-Path $root "api/supabase/tests/$test") 2>&1
      if ($LASTEXITCODE -ne 0) { Write-Output $sqlOutput; throw "PostgreSQL acceptance failed: $test" }
      Write-Output "PASS: $test ($database)"
    }
    Write-Output "PASS: full 001-012 schema and acceptance pass $pass ($database)"
  }
  Write-Output 'Native PostgreSQL acceptance passed twice. This does not verify hosted Auth, Edge Functions or Storage HTTP.'
} finally {
  $env:PGPASSWORD = $previousPassword
  $env:PGOPTIONS = $previousOptions
  $env:PGCONNECT_TIMEOUT = $previousTimeout
  Write-Output ('Disposable databases retained: ' + ($databases -join ', '))
}
