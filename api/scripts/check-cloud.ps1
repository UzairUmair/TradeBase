param(
  [Parameter(Mandatory=$true)][string]$PgBin,
  [Parameter(Mandatory=$true)][string]$PasswordFile,
  [ValidateRange(1024,65535)][int]$Port = 55432,
  [switch]$BaselineOnly
)
$ErrorActionPreference = 'Stop'
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$psql = Join-Path $PgBin 'psql.exe'
$createdb = Join-Path $PgBin 'createdb.exe'
foreach ($executable in @($psql,$createdb)) {
  if (!(Test-Path -LiteralPath $executable -PathType Leaf)) { throw "Required PostgreSQL executable missing: $executable" }
}
$tests = @('ownership.sql','financial.sql','storage.sql','security-catalog.sql')
$sqlRoot = $root
if ($BaselineOnly) {
  # Updated workspace tests require 004/007. Historical diagnostics must use a
  # consistent immutable set, including the harness and original migrations.
  $baselineRef = '954a8ad81716b5e3abf4f387c7cb015c74c4224a'
  $git = (Get-Command git -CommandType Application -ErrorAction Stop).Source
  $sqlRoot = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) ('Temp/opencode/phase3b-baseline-' + [Guid]::NewGuid().ToString('N'))
  [void](New-Item -ItemType Directory -Path $sqlRoot)
  $baselineFiles = @('api/supabase/tests/bootstrap-native.sql',
    'api/supabase/migrations/202612040001_ownership.sql',
    'api/supabase/migrations/202612040002_financial.sql',
    'api/supabase/migrations/202612040003_storage.sql')
  $baselineFiles += @($tests | ForEach-Object { "api/supabase/tests/$_" })
  foreach ($relative in $baselineFiles) {
    $target = Join-Path $sqlRoot $relative
    [void](New-Item -ItemType Directory -Force -Path (Split-Path $target -Parent))
    $info = [System.Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $git
    $info.WorkingDirectory = $root
    # Both arguments contain only the pinned hash and fixed manifest paths.
    # No shell, checkout or redirection touches the user's workspace files.
    $legacyPath = $relative.Substring("api/".Length)
    $info.Arguments = "show ${baselineRef}:$legacyPath"
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $process = [System.Diagnostics.Process]::new()
    $process.StartInfo = $info
    $stream = $null
    try {
      [void]$process.Start()
      $diagnostics = $process.StandardError.ReadToEndAsync()
      $stream = [IO.File]::Open($target,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write)
      # Preserve git blob bytes, including UTF-8 and line endings.
      $process.StandardOutput.BaseStream.CopyTo($stream)
      $stream.Dispose()
      $stream = $null
      $process.WaitForExit()
      [void]$diagnostics.GetAwaiter().GetResult()
      if ($process.ExitCode -ne 0) { throw "Could not export required baseline file from ${baselineRef}: $relative" }
    } finally {
      if ($null -ne $stream) { $stream.Dispose() }
      $process.Dispose()
    }
  }
  Write-Output "Historical baseline SQL: $baselineRef; files retained at $sqlRoot"
}
if (!$BaselineOnly) {
  $tests += @('lifecycle.sql','financial-expansion.sql','master-parity.sql','attachment-transfer.sql','reporting.sql')
}
# Validate the complete manifest before creating anything. A missing Phase 3B
# suite is a failure, never a successful run with silently reduced coverage.
foreach ($test in @('bootstrap-native.sql') + $tests) {
  if (!(Test-Path -LiteralPath (Join-Path $sqlRoot "api/supabase/tests/$test") -PathType Leaf)) { throw "Required PostgreSQL suite missing: $test" }
}
$lastMigration = if ($BaselineOnly) { 3 } else { 8 }
$migrations = @(foreach ($number in 1..$lastMigration) {
  $prefix = '20261204{0:D4}_' -f $number
  $matching = @(Get-ChildItem (Join-Path $sqlRoot "api/supabase/migrations/$prefix*.sql"))
  if ($matching.Count -ne 1) { throw "Expected exactly one migration matching $prefix*.sql; found $($matching.Count)." }
  $matching[0]
})
$previousPassword = $env:PGPASSWORD
$previousOptions = $env:PGOPTIONS
$previousConnectTimeout = $env:PGCONNECT_TIMEOUT
$runId = [Guid]::NewGuid().ToString('N').Substring(0,12)
$databases = @()
try {
  $env:PGPASSWORD = (Get-Content -LiteralPath $PasswordFile -Raw).Trim()
  if (!$env:PGPASSWORD) { throw 'Password file is empty.' }
  $env:PGOPTIONS = '-c statement_timeout=30000 -c lock_timeout=10000 -c client_min_messages=warning'
  $env:PGCONNECT_TIMEOUT = '5'
  foreach ($pass in 1..2) {
    $database = "tradebase_test_${runId}_${pass}"
    & $createdb -w -h 127.0.0.1 -p $Port -U postgres $database
    if ($LASTEXITCODE -ne 0) { throw 'Could not create isolated test database.' }
    $databases += $database
    $connection = @('-X','-w','-h','127.0.0.1','-p',"$Port",'-U','postgres','-d',$database,'-v','ON_ERROR_STOP=1')
    & $psql @connection -q -f (Join-Path $sqlRoot 'api/supabase/tests/bootstrap-native.sql')
    if ($LASTEXITCODE -ne 0) { throw 'Native PostgreSQL harness failed.' }
    foreach ($migration in $migrations) {
      # Each migration owns its BEGIN/COMMIT boundary.
      & $psql @connection -q -f $migration.FullName
      if ($LASTEXITCODE -ne 0) { throw "Migration failed: $($migration.Name)" }
    }
    foreach ($test in $tests) {
      & $psql @connection -q -f (Join-Path $sqlRoot "api/supabase/tests/$test")
      if ($LASTEXITCODE -ne 0) { throw "PostgreSQL acceptance failed: $test" }
      Write-Output "PASS: PostgreSQL acceptance $test ($database)"
    }
    Write-Output "PASS: migration dry run $pass and PostgreSQL acceptance ($database)"
  }
  Write-Output 'Native PostgreSQL SQL acceptance passed twice. Auth/Storage HTTP services were not exercised.'
} finally {
  # Keep these synthetic databases for inspection; no existing database is reset.
  $env:PGPASSWORD = $previousPassword
  $env:PGOPTIONS = $previousOptions
  $env:PGCONNECT_TIMEOUT = $previousConnectTimeout
  Write-Output ('Disposable databases created: ' + ($databases -join ', '))
}
