param(
  [Parameter(Mandatory=$true)][string]$PgBin,
  [Parameter(Mandatory=$true)][string]$PasswordFile,
  [Parameter(Mandatory=$true)][ValidateRange(1024,65535)][int]$Port,
  [Parameter(Mandatory=$true)][ValidatePattern('^tradebase_test_[a-z0-9_]+$')][string]$Database
)
$ErrorActionPreference = 'Stop'
$psql = Join-Path $PgBin 'psql.exe'
if (!(Test-Path -LiteralPath $psql -PathType Leaf)) { throw 'psql.exe is required.' }
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$previousPassword = $env:PGPASSWORD
$previousOptions = $env:PGOPTIONS
$previousConnectTimeout = $env:PGCONNECT_TIMEOUT
$processes = [System.Collections.Generic.List[object]]::new()
$actor = [Guid]::NewGuid().ToString()
$business = [Guid]::NewGuid().ToString()
$customer = [Guid]::NewGuid().ToString()
$supplier = [Guid]::NewGuid().ToString()
$warehouse = [Guid]::NewGuid().ToString()
$item = [Guid]::NewGuid().ToString()
$sale1 = [Guid]::NewGuid().ToString()
$sale2 = [Guid]::NewGuid().ToString()
$retry = [Guid]::NewGuid().ToString()
$run = [Guid]::NewGuid().ToString('N')
$connection = @('-X','-w','-q','-A','-t','-h','127.0.0.1','-p',"$Port",'-U','postgres','-d',$Database,'-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose')
$variables = @('-v',"actor=$actor",'-v',"business=$business",'-v',"customer=$customer",'-v',"supplier=$supplier",'-v',"warehouse=$warehouse",'-v',"item=$item",'-v',"sale1=$sale1",'-v',"sale2=$sale2",'-v',"retry=$retry")

function Start-Psql([string[]]$ExtraArguments) {
  $info = [System.Diagnostics.ProcessStartInfo]::new()
  $info.FileName = $psql
  # All arguments are individual Windows argv values, including paths with spaces.
  $info.Arguments = ((@($connection) + @($variables) + $ExtraArguments | ForEach-Object {
    '"' + [regex]::Replace(([regex]::Replace($_, '(\\*)"', '$1$1\"')), '(\\+)$', '$1$1') + '"'
  }) -join ' ')
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.RedirectStandardOutput = $true
  $info.RedirectStandardError = $true
  $process = [System.Diagnostics.Process]::new()
  $process.StartInfo = $info
  [void]$process.Start()
  $job = [pscustomobject]@{ Process=$process; Output=$process.StandardOutput.ReadToEndAsync(); Error=$process.StandardError.ReadToEndAsync() }
  $processes.Add($job)
  return $job
}
function Complete-Psql($Job, [string]$Label) {
  if (!$Job.Process.WaitForExit(25000)) { throw "$Label timed out." }
  return [pscustomobject]@{ Code=$Job.Process.ExitCode; Output=$Job.Output.GetAwaiter().GetResult().Trim(); Error=$Job.Error.GetAwaiter().GetResult() }
}
function Invoke-Check([string[]]$ExtraArguments, [string]$Label) {
  $result = Complete-Psql (Start-Psql $ExtraArguments) $Label
  # Never print raw subprocess diagnostics or inherited connection credentials.
  if ($result.Code -ne 0) { throw "$Label failed (psql exit $($result.Code)); subprocess diagnostics suppressed." }
  return $result.Output
}
function Wait-Backend([string]$Predicate, [string]$Label) {
  $deadline = [DateTime]::UtcNow.AddSeconds(12)
  do {
    $found = Invoke-Check @('-c',"select exists(select 1 from pg_stat_activity where $Predicate)") 'Backend observation'
    if ($found -eq 't') { return }
    Start-Sleep -Milliseconds 100
  } while ([DateTime]::UtcNow -lt $deadline)
  throw "$Label was not observed. Concurrency is unproven."
}
try {
  $env:PGPASSWORD = (Get-Content -LiteralPath $PasswordFile -Raw).Trim()
  if (!$env:PGPASSWORD) { throw 'Password file is empty.' }
  $env:PGOPTIONS = '-c statement_timeout=20000 -c lock_timeout=15000'
  $env:PGCONNECT_TIMEOUT = '5'
  [void](Invoke-Check @('-f',(Join-Path $root 'api/supabase/tests/concurrency-setup.sql')) 'Synthetic fixture setup')
  foreach ($mode in @('inventory','retry')) {
    $firstName = "tb_race_${run}_${mode}_1"
    $secondName = "tb_race_${run}_${mode}_2"
    $inventory = if ($mode -eq 'inventory') { 'true' } else { 'false' }
    $worker = Join-Path $root 'api/supabase/tests/concurrency-worker.sql'
    $first = Start-Psql @('-v',"inventory=$inventory",'-v',"operation=$sale1",'-v',"application=$firstName",'-v','hold=true','-f',$worker)
    Wait-Backend "application_name='$firstName' and wait_event='PgSleep'" "$mode first worker holding transaction"
    $second = Start-Psql @('-v',"inventory=$inventory",'-v',"operation=$sale2",'-v',"application=$secondName",'-v','hold=false','-f',$worker)
    Wait-Backend "application_name='$secondName' and wait_event_type='Lock' and cardinality(pg_blocking_pids(pid))>0 and (select pid from pg_stat_activity where application_name='$firstName')=any(pg_blocking_pids(pid))" "$mode second worker blocked by first"
    $a = Complete-Psql $first "$mode first worker"
    $b = Complete-Psql $second "$mode second worker"
    if ($a.Code -ne 0) { throw "$mode first worker failed (psql exit $($a.Code))." }
    if ($mode -eq 'inventory') {
      if ($b.Code -ne 3 -or $b.Error -notmatch '(?m)ERROR:\s+P0001: Insufficient stock\r?$' -or $b.Output) {
        throw "Expected exactly one insufficient-stock rejection (psql exit 3); received exit $($b.Code)."
      }
      Write-Output 'PASS: overlapping inventory workers: exit 0 commit / exit 3 P0001 Insufficient stock.'
    } else {
      if ($b.Code -ne 0 -or !$a.Output -or $a.Output -cne $b.Output) { throw 'Identical-operation concurrent retry did not return equal successful results.' }
      # Parse both outputs as JSON so two equal empty/malformed messages cannot pass.
      [void]($a.Output | ConvertFrom-Json)
      [void]($b.Output | ConvertFrom-Json)
      Write-Output 'PASS: overlapping identical-operation workers: exits 0/0 and equal JSON results.'
    }
  }
  [void](Invoke-Check @('-f',(Join-Path $root 'api/supabase/tests/concurrency-verify.sql')) 'Committed race assertions')
  Write-Output 'PASS: exact operation/journal/document counts, rejected-write rollback, stock reconciliation, actor identity and balanced journals.'
  Write-Output "Native PostgreSQL concurrency passed ($Database). Fresh synthetic fixtures retained; no database reset."
} finally {
  foreach ($job in $processes) {
    if (!$job.Process.HasExited) { $job.Process.Kill(); $job.Process.WaitForExit() }
    $job.Process.Dispose()
  }
  $env:PGPASSWORD = $previousPassword
  $env:PGOPTIONS = $previousOptions
  $env:PGCONNECT_TIMEOUT = $previousConnectTimeout
}
