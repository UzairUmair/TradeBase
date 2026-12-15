param([Parameter(Mandatory=$true)][string]$PgBin,[int]$Port=55439)
$ErrorActionPreference='Stop'
$root=Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$runtime=Join-Path $env:LOCALAPPDATA ('Temp\opencode\gateway-pg-'+[Guid]::NewGuid().ToString('N').Substring(0,10))
[void](New-Item -ItemType Directory -Path $runtime)
$data=Join-Path $runtime 'data'
# Isolated disposable synthetic data only; loopback binding, no hosted credentials.
& "$PgBin\initdb.exe" -D $data -U postgres -E UTF8 --locale=C --auth=trust | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Isolated initdb failed' }
$started=$false
try {
 & "$PgBin\pg_ctl.exe" -D $data -l (Join-Path $runtime 'postgres.log') -o "-h 127.0.0.1 -p $Port" -w start
 if ($LASTEXITCODE -ne 0) { throw 'Isolated PostgreSQL failed to start' }
 $started=$true
 foreach ($pass in 1..2) {
  $database="tradebase_test_gateway_$pass"
  & "$PgBin\createdb.exe" -w -h 127.0.0.1 -p $Port -U postgres $database
  if ($LASTEXITCODE -ne 0) { throw 'Isolated createdb failed' }
  $connection=@('-X','-w','-h','127.0.0.1','-p',"$Port",'-U','postgres','-d',$database,'-v','ON_ERROR_STOP=1','-q')
  & "$PgBin\psql.exe" @connection -f (Join-Path $root 'api/supabase/tests/bootstrap-native.sql') | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Bootstrap failed' }
  foreach ($migration in (Get-ChildItem (Join-Path $root 'api/supabase/migrations/20261204*.sql') | Sort-Object Name)) {
   & "$PgBin\psql.exe" @connection -f $migration.FullName | Out-Null
   if ($LASTEXITCODE -ne 0) { throw "Migration failed: $($migration.Name)" }
  }
  # Historical 001-008 acceptance runs at its immutable stage.
  foreach ($test in @('ownership','financial','storage','security-catalog','lifecycle','financial-expansion','master-parity','attachment-transfer','reporting')) {
   & "$PgBin\psql.exe" @connection -f (Join-Path $root "api/supabase/tests/$test.sql") | Out-Null
   if ($LASTEXITCODE -ne 0) { throw "Historical acceptance failed: $test" }
  }
  & "$PgBin\psql.exe" @connection -f (Join-Path $root 'api/supabase/migrations/202612050009_private_attachment_gateway.sql') | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Migration 009 failed' }
  & "$PgBin\psql.exe" @connection -f (Join-Path $root 'api/supabase/tests/private-attachment-gateway.sql') | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Gateway acceptance failed' }
  Write-Output "PASS: immutable 001-008 acceptance, additive 009 migration and gateway SQL (pass $pass)"
 }
} finally {
 if ($started) { & "$PgBin\pg_ctl.exe" -D $data -m fast -w stop }
 Write-Output "Synthetic runtime retained: $runtime"
}
