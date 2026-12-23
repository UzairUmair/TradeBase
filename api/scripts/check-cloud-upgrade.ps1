param(
  [Parameter(Mandatory=$true)][string]$PgBin,
  [Parameter(Mandatory=$true)][string]$PasswordFile,
  [ValidateRange(1024,65535)][int]$Port = 55432,
  [switch]$Phase3C
)
$ErrorActionPreference = 'Stop'
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$psql = Join-Path $PgBin 'psql.exe'
$createdb = Join-Path $PgBin 'createdb.exe'
foreach ($executable in @($psql,$createdb)) {
  if (!(Test-Path -LiteralPath $executable -PathType Leaf)) { throw "Required PostgreSQL executable missing: $executable" }
}
$tests = @('ownership.sql','financial.sql','storage.sql','security-catalog.sql',
  'lifecycle.sql','financial-expansion.sql','master-parity.sql','attachment-transfer.sql','reporting.sql')
if ($Phase3C) { $tests += @('private-attachment-gateway.sql','restricted-roles.sql','financial-lifecycle.sql','master-parity-completion.sql') }
foreach ($test in @('bootstrap-native.sql') + $tests) {
  if (!(Test-Path -LiteralPath (Join-Path $root "api/supabase/tests/$test") -PathType Leaf)) { throw "Required PostgreSQL suite missing: $test" }
}
$lastMigration = if ($Phase3C) { 12 } else { 8 }
$migrations = @(foreach ($number in 1..$lastMigration) {
  $prefix = if ($number -le 8) { '20261204{0:D4}_' -f $number } else { '20261205{0:D4}_' -f $number }
  $matching = @(Get-ChildItem (Join-Path $root "api/supabase/migrations/$prefix*.sql"))
  if ($matching.Count -ne 1) { throw "Expected exactly one migration matching $prefix*.sql; found $($matching.Count)." }
  $matching[0]
})
$database = 'tradebase_test_upgrade_' + [Guid]::NewGuid().ToString('N').Substring(0,12)
$connection = @('-X','-w','-q','-h','127.0.0.1','-p',"$Port",'-U','postgres','-d',$database,'-v','ON_ERROR_STOP=1')
$previousPassword = $env:PGPASSWORD
$previousOptions = $env:PGOPTIONS
$previousConnectTimeout = $env:PGCONNECT_TIMEOUT
$created = $false
function Invoke-SqlFile([string]$File) {
  & $psql @connection -f $File
  if ($LASTEXITCODE -ne 0) { throw "Upgrade acceptance SQL failed: $(Split-Path $File -Leaf)" }
}
function Invoke-SqlText([string]$Sql,[string]$Label) {
  # stdin avoids shell interpolation and creates no fixture files in the repo.
  $Sql | & $psql @connection -f -
  if ($LASTEXITCODE -ne 0) { throw "Upgrade acceptance failed: $Label" }
}
try {
  $env:PGPASSWORD = (Get-Content -LiteralPath $PasswordFile -Raw).Trim()
  if (!$env:PGPASSWORD) { throw 'Password file is empty.' }
  $env:PGOPTIONS = '-c statement_timeout=30000 -c lock_timeout=10000 -c client_min_messages=warning'
  $env:PGCONNECT_TIMEOUT = '5'
  # There is deliberately no host or existing-database argument and no reset/drop.
  & $createdb -w -h 127.0.0.1 -p $Port -U postgres $database
  if ($LASTEXITCODE -ne 0) { throw 'Could not create isolated upgrade database.' }
  $created = $true
  Invoke-SqlFile (Join-Path $root 'api/supabase/tests/bootstrap-native.sql')
  foreach ($migration in $migrations[0..2]) { Invoke-SqlFile $migration.FullName }
  Invoke-SqlText @'
begin;
create schema acceptance_upgrade;
create table acceptance_upgrade.fixture(key text primary key,value jsonb not null);
create table acceptance_upgrade.snapshots(table_name text not null,row_data jsonb not null);
insert into auth.users(id,email) values ('ea000000-0000-0000-0000-000000000001','upgrade@example.test');
insert into public.businesses(id,name,currency_code,owner_user_id)
values ('eb000000-0000-0000-0000-000000000001','Committed Phase 3A upgrade fixture','PKR','ea000000-0000-0000-0000-000000000001');
insert into public.business_members(business_id,user_id,role,active)
values ('eb000000-0000-0000-0000-000000000001','ea000000-0000-0000-0000-000000000001','owner',true) on conflict do nothing;
insert into public.customers(id,business_id,name)
values ('ec000000-0000-0000-0000-000000000001','eb000000-0000-0000-0000-000000000001','Upgrade customer');
insert into public.suppliers(id,business_id,name)
values ('ed000000-0000-0000-0000-000000000001','eb000000-0000-0000-0000-000000000001','Upgrade supplier');
insert into public.warehouses(id,business_id,name)
values ('ee000000-0000-0000-0000-000000000001','eb000000-0000-0000-0000-000000000001','Upgrade warehouse');
insert into public.catalog_items(id,business_id,name,sku,kind)
values ('ef000000-0000-0000-0000-000000000001','eb000000-0000-0000-0000-000000000001','Upgrade product','UPGRADE-P','product');
grant usage on schema acceptance_upgrade to authenticated;
grant select,insert on acceptance_upgrade.fixture to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','ea000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
do $$ declare b uuid:='eb000000-0000-0000-0000-000000000001'; account uuid; invoice uuid; r jsonb; p jsonb;
begin
 r:=public.post_command(b,gen_random_uuid(),'setup','{"name":"Legacy cash"}'); account:=(r->>'id')::uuid;
 insert into acceptance_upgrade.fixture values ('account',to_jsonb(account));
 p:=jsonb_build_object('transaction_date','2026-12-04','financial_account_id',account,'amount_minor',100000);
 r:=public.post_command(b,'e1000000-0000-0000-0000-000000000001','owner_contribution',p);
 insert into acceptance_upgrade.fixture values ('contribution_payload',p),('contribution_result',r);
 r:=public.post_command(b,gen_random_uuid(),'purchase','{"transaction_date":"2026-12-04","party_id":"ed000000-0000-0000-0000-000000000001","warehouse_id":"ee000000-0000-0000-0000-000000000001","items":[{"catalog_item_id":"ef000000-0000-0000-0000-000000000001","quantity_milli":10000,"unit_price_minor":1000}]}');
 r:=public.post_command(b,gen_random_uuid(),'invoice','{"transaction_date":"2026-12-04","party_id":"ec000000-0000-0000-0000-000000000001","warehouse_id":"ee000000-0000-0000-0000-000000000001","items":[{"catalog_item_id":"ef000000-0000-0000-0000-000000000001","quantity_milli":2000,"unit_price_minor":1500}]}');
 invoice:=(r->>'id')::uuid;
 perform public.post_command(b,gen_random_uuid(),'receipt',jsonb_build_object('transaction_date','2026-12-04','party_id','ec000000-0000-0000-0000-000000000001','financial_account_id',account,'amount_minor',1000,'allocations',jsonb_build_array(jsonb_build_object('document_id',invoice,'amount_minor',1000))));
end $$;
reset role;
do $$ declare t text; begin
 foreach t in array array['ledger_accounts','financial_accounts','operations','accounting_periods','journal_entries','journal_lines','financial_documents','financial_document_items','payments','payment_allocations','stock_balances','stock_movements'] loop
  execute format('insert into acceptance_upgrade.snapshots select %L,to_jsonb(x) from public.%I x',t,t);
 end loop;
end $$;
commit;
'@ 'Committed Phase 3A fixture'
  Write-Output 'PASS: Phase 3A financial fixture committed before additive migrations.'
  foreach ($migration in $migrations[3..($migrations.Count-1)]) { Invoke-SqlFile $migration.FullName }
  Invoke-SqlText @'
begin;
-- Compare every original field and row count, allowing only added columns.
do $$ declare t text; changed boolean; actual bigint; expected bigint; a uuid;
begin
 foreach t in array array['ledger_accounts','financial_accounts','operations','accounting_periods','journal_entries','journal_lines','financial_documents','financial_document_items','payments','payment_allocations','stock_balances','stock_movements'] loop
  execute format('select count(*) from public.%I',t) into actual;
  select count(*) into expected from acceptance_upgrade.snapshots where table_name=t;
  if actual<>expected then raise exception 'Upgrade changed original row count: %',t; end if;
  execute format('select exists(select 1 from acceptance_upgrade.snapshots s where s.table_name=$1 and not exists(select 1 from public.%I x where to_jsonb(x) @> s.row_data))',t) into changed using t;
  if changed then raise exception 'Upgrade changed original financial fields: %',t; end if;
 end loop;
 select (value#>>'{}')::uuid into a from acceptance_upgrade.fixture where key='account';
 if exists(select 1 from public.journal_lines where account_key='cash' and financial_account_id is distinct from a)
  or not exists(select 1 from public.journal_lines where account_key='cash') then raise exception 'Historical cash attribution failed'; end if;
 if exists(select 1 from public.journal_lines where account_key<>'cash' and financial_account_id is not null) then raise exception 'Noncash account attribution changed'; end if;
 if not exists(select 1 from public.stock_balances where quantity_milli=8000 and inventory_value_minor=8000) then raise exception 'Historical stock totals changed'; end if;
 if (select coalesce(sum(debit_minor-credit_minor),0) from public.journal_lines where account_key='cash')<>101000 then raise exception 'Historical cash total changed'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','ea000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
do $$ declare b uuid:='eb000000-0000-0000-0000-000000000001'; p jsonb; saved jsonb; r jsonb; a uuid; bank uuid;
begin
 select value into p from acceptance_upgrade.fixture where key='contribution_payload';
 select value into saved from acceptance_upgrade.fixture where key='contribution_result';
 if public.post_command(b,'e1000000-0000-0000-0000-000000000001','owner_contribution',p) is distinct from saved then raise exception 'Legacy retry result changed'; end if;
 a:=(p->>'financial_account_id')::uuid;
 r:=public.post_command(b,gen_random_uuid(),'account_create','{"name":"Upgrade bank","account_type":"bank"}'); bank:=(r->>'id')::uuid;
 perform public.post_command(b,gen_random_uuid(),'account_transfer',jsonb_build_object('transaction_date','2026-12-04','from_account_id',a,'to_account_id',bank,'amount_minor',100,'reason','Upgrade smoke'));
 if (select sum(debit_minor-credit_minor) from public.journal_lines where financial_account_id=bank)<>100 then raise exception 'New account transfer failed'; end if;
 r:=public.cloud_report(b,'trial_balance',null,'2026-12-04',null);
 if r#>>'{data,difference_minor}' is distinct from '0' then raise exception 'Upgraded trial balance does not reconcile'; end if;
end $$;
rollback;
'@ 'Financial preservation, historical retry, account transfer and report'
  Write-Output 'PASS: original financial rows/fields, cash attribution, exact stock/cash totals and committed retry preserved.'
  Write-Output 'PASS: upgraded fixture accepts a new bank account/transfer and balanced trial-balance report.'
  foreach ($test in $tests) {
    Invoke-SqlFile (Join-Path $root "api/supabase/tests/$test")
    Write-Output "PASS: upgraded PostgreSQL acceptance $test ($database)"
  }
  Write-Output "PASS: incremental 001-003 through migration $lastMigration and all required acceptance suites ($database)."
  Write-Output 'Native SQL only; Auth/Storage HTTP and hosted deployment were not exercised.'
} finally {
  $env:PGPASSWORD = $previousPassword
  $env:PGOPTIONS = $previousOptions
  $env:PGCONNECT_TIMEOUT = $previousConnectTimeout
  if ($created) { Write-Output "Disposable upgrade database retained: $database" }
}
