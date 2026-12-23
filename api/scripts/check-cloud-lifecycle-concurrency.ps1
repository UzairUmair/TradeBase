param(
  [Parameter(Mandatory=$true)][string]$PgBin,
  [Parameter(Mandatory=$true)][string]$PasswordFile,
  [Parameter(Mandatory=$true)][ValidateRange(1024,65535)][int]$Port,
  [Parameter(Mandatory=$true)][ValidatePattern('^tradebase_test_[a-z0-9_]+$')][string]$Database
)
$ErrorActionPreference = 'Stop'
$psql = Join-Path $PgBin 'psql.exe'
if (!(Test-Path -LiteralPath $psql -PathType Leaf)) { throw 'psql.exe is required.' }
$previousPassword = $env:PGPASSWORD
$previousOptions = $env:PGOPTIONS
$previousConnectTimeout = $env:PGCONNECT_TIMEOUT
$processes = [System.Collections.Generic.List[object]]::new()
$run = [Guid]::NewGuid().ToString('N')
$actor = [Guid]::NewGuid().ToString()
$business = [Guid]::NewGuid().ToString()
$customer = [Guid]::NewGuid().ToString()
$warehouse = [Guid]::NewGuid().ToString()
$item = [Guid]::NewGuid().ToString()
$operation = [Guid]::NewGuid().ToString()
$folder = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) "Temp/opencode/phase3b-lifecycle-$run"
[void](New-Item -ItemType Directory -Path $folder)
$connection = @('-X','-w','-q','-A','-t','-h','127.0.0.1','-p',"$Port",'-U','postgres','-d',$Database,'-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose')
$variables = @('-v',"actor=$actor",'-v',"business=$business",'-v',"customer=$customer",'-v',"warehouse=$warehouse",'-v',"item=$item",'-v',"operation=$operation")
function Write-Sql([string]$Name,[string]$Sql) {
  $path = Join-Path $folder $Name
  [IO.File]::WriteAllText($path,$Sql,[Text.UTF8Encoding]::new($false))
  return $path
}
function Start-Psql([string[]]$ExtraArguments) {
  $info = [System.Diagnostics.ProcessStartInfo]::new()
  $info.FileName = $psql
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
  $job = [pscustomobject]@{Process=$process; Output=$process.StandardOutput.ReadToEndAsync(); Error=$process.StandardError.ReadToEndAsync()}
  $processes.Add($job)
  return $job
}
function Complete-Psql($Job,[string]$Label) {
  if (!$Job.Process.WaitForExit(25000)) { throw "$Label timed out." }
  return [pscustomobject]@{Code=$Job.Process.ExitCode; Output=$Job.Output.GetAwaiter().GetResult().Trim(); Error=$Job.Error.GetAwaiter().GetResult()}
}
function Invoke-Check([string[]]$ExtraArguments,[string]$Label) {
  $result = Complete-Psql (Start-Psql $ExtraArguments) $Label
  if ($result.Code -ne 0) { throw "$Label failed (psql exit $($result.Code)); subprocess diagnostics suppressed." }
  return $result.Output
}
function Wait-Backend([string]$Predicate,[string]$Label) {
  $deadline = [DateTime]::UtcNow.AddSeconds(12)
  do {
    $found = Invoke-Check @('-c',"select exists(select 1 from pg_stat_activity where $Predicate)") 'Backend observation'
    if ($found -eq 't') { return }
    Start-Sleep -Milliseconds 100
  } while ([DateTime]::UtcNow -lt $deadline)
  throw "$Label was not observed. Lifecycle concurrency is unproven."
}
$setup = Write-Sql 'setup.sql' @'
begin;
select to_regprocedure('public.set_business_archived(uuid,boolean,bigint,text)') is not null as ready \gset
\if :ready
\else
\quit 3
\endif
insert into auth.users(id,email) values (:'actor','lifecycle-race@example.test');
insert into public.businesses(id,name,currency_code,owner_user_id) values (:'business','Lifecycle race fixture','PKR',:'actor');
insert into public.business_members(business_id,user_id,role,active) values (:'business',:'actor','owner',true) on conflict do nothing;
set local role authenticated;
select set_config('request.jwt.claim.sub',:'actor',true) as actor_claim,set_config('request.jwt.claim.role','authenticated',true) as role_claim \gset
insert into public.customers(id,business_id,name) values (:'customer',:'business','Unused race customer');
insert into public.warehouses(id,business_id,name) values (:'warehouse',:'business','Race warehouse');
insert into public.catalog_items(id,business_id,name,kind) values (:'item',:'business','Race service','service');
select (public.post_command(:'business',gen_random_uuid(),'setup','{"name":"Race cash"}')->>'id') as account \gset
select public.post_command(:'business',gen_random_uuid(),'owner_contribution',jsonb_build_object('transaction_date','2026-12-04','financial_account_id',:'account','amount_minor',1000)) as result \gset
commit;
'@
$archive = Write-Sql 'archive.sql' @'
begin;
select set_config('application_name',:'application',true) as application_name \gset
set local role authenticated;
select set_config('request.jwt.claim.sub',:'actor',true) as actor_claim,set_config('request.jwt.claim.role','authenticated',true) as role_claim \gset
\if :business_mode
select public.set_business_archived(:'business',true,1,'Concurrent archive') as version \gset
\else
select public.set_master_archived(:'business','customers',:'customer',true,1,'Concurrent archive') as version \gset
\endif
select pg_sleep(8) as held \gset
commit;
'@
$posting = Write-Sql 'posting.sql' @'
begin;
select set_config('application_name',:'application',true) as application_name \gset
set local role authenticated;
select set_config('request.jwt.claim.sub',:'actor',true) as actor_claim,set_config('request.jwt.claim.role','authenticated',true) as role_claim \gset
\if :business_mode
select public.post_command(:'business',:'operation','expense',jsonb_build_object('transaction_date','2026-12-04','financial_account_id',(select id from public.financial_accounts where business_id=:'business'),'amount_minor',1));
\else
select public.post_command(:'business',:'operation','invoice',jsonb_build_object('transaction_date','2026-12-04','party_id',:'customer','warehouse_id',:'warehouse','items',jsonb_build_array(jsonb_build_object('catalog_item_id',:'item','quantity_milli',1000,'unit_price_minor',100))));
\endif
commit;
'@
$restore = Write-Sql 'restore.sql' @'
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub',:'actor',true) as actor_claim,set_config('request.jwt.claim.role','authenticated',true) as role_claim \gset
select public.set_business_archived(:'business',false,2,'Continue master race') as version \gset
commit;
'@
$verify = Write-Sql 'verify.sql' @'
begin;
select set_config('acceptance.business',:'business',true) as business_setting,set_config('acceptance.operation',:'operation',true) as operation_setting,set_config('acceptance.actor',:'actor',true) as actor_setting \gset
do $$ declare b uuid:=current_setting('acceptance.business')::uuid; begin
 if exists(select 1 from public.operations where business_id=b and id=current_setting('acceptance.operation')::uuid)
  or (select count(*) from public.operations where business_id=b)<>2
  or (select count(*) from public.journal_entries where business_id=b)<>1
  or exists(select 1 from public.financial_documents where business_id=b)
  or exists(select 1 from public.stock_movements where business_id=b) then raise exception 'Rejected lifecycle race left financial writes'; end if;
 if (select sum(debit_minor-credit_minor) from public.journal_lines where business_id=b and account_key='cash')<>1000 then raise exception 'Race changed cash'; end if;
 if (select count(*) from public.lifecycle_audit where business_id=b)<>3
  or exists(select 1 from public.lifecycle_audit where business_id=b and actor_user_id<>current_setting('acceptance.actor')::uuid)
  or not exists(select 1 from public.businesses where id=b and archived_at is null and version=3)
  or not exists(select 1 from public.customers where business_id=b and archived_at is not null and version=2) then raise exception 'Lifecycle race audit/version mismatch'; end if;
 if exists(select 1 from public.journal_entries e join public.journal_lines l on l.business_id=e.business_id and l.journal_entry_id=e.id where e.business_id=b group by e.id having sum(l.debit_minor)<>sum(l.credit_minor) or e.state<>'posted') then raise exception 'Race journal mismatch'; end if;
end $$;
rollback;
'@
try {
  $env:PGPASSWORD = (Get-Content -LiteralPath $PasswordFile -Raw).Trim()
  if (!$env:PGPASSWORD) { throw 'Password file is empty.' }
  $env:PGOPTIONS = '-c statement_timeout=20000 -c lock_timeout=15000'
  $env:PGCONNECT_TIMEOUT = '5'
  [void](Invoke-Check @('-f',$setup) 'Lifecycle synthetic fixture setup')
  foreach ($mode in @('business','master')) {
    $isBusiness = if ($mode -eq 'business') { 'true' } else { 'false' }
    $firstName = "tb_lifecycle_${run}_${mode}_archive"
    $secondName = "tb_lifecycle_${run}_${mode}_post"
    $first = Start-Psql @('-v',"business_mode=$isBusiness",'-v',"application=$firstName",'-f',$archive)
    Wait-Backend "application_name='$firstName' and wait_event='PgSleep'" "$mode archive holding transaction"
    $second = Start-Psql @('-v',"business_mode=$isBusiness",'-v',"application=$secondName",'-f',$posting)
    Wait-Backend "application_name='$secondName' and wait_event_type='Lock' and (select pid from pg_stat_activity where application_name='$firstName')=any(pg_blocking_pids(pid))" "$mode posting blocked by archive"
    $a = Complete-Psql $first "$mode archive"
    $b = Complete-Psql $second "$mode posting"
    if ($a.Code -ne 0) { throw "$mode archive failed (psql exit $($a.Code))." }
    $expected = if ($mode -eq 'business') { '55000: Business is archived' } else { '23514: Active party required' }
    if ($b.Code -ne 3 -or $b.Error -notmatch ([regex]::Escape($expected)) -or $b.Output) {
      throw "$mode posting did not return the required archive rejection (psql exit $($b.Code))."
    }
    Write-Output "PASS: overlapping $mode archive/post: archive committed; blocked posting rejected ($expected)."
    if ($mode -eq 'business') { [void](Invoke-Check @('-f',$restore) 'Restore business between races') }
  }
  [void](Invoke-Check @('-f',$verify) 'Committed lifecycle race assertions')
  Write-Output "PASS: exact operation/journal counts, cash, rollback, lifecycle audit/versions and actor identity ($Database)."
  Write-Output "Synthetic fixtures and SQL retained for inspection: $folder"
} finally {
  foreach ($job in $processes) {
    if (!$job.Process.HasExited) { $job.Process.Kill(); $job.Process.WaitForExit() }
    $job.Process.Dispose()
  }
  $env:PGPASSWORD = $previousPassword
  $env:PGOPTIONS = $previousOptions
  $env:PGCONNECT_TIMEOUT = $previousConnectTimeout
}
