param(
  [Parameter(Mandatory)][string]$Snapshot,
  [Parameter(Mandatory)][string]$Psql,
  [switch]$Commit
)

# Supply a verified PostgreSQL connection in PG* variables. Commit is restricted
# to the prepared production branch and a fresh target. Never log snapshot rows.
if ($Commit -and ($env:PGHOST -ne 'ep-autumn-cherry-biz8973v.c-5.ap-southeast-1.aws.neon.tech' -or
    $env:PGDATABASE -ne 'neondb' -or $env:PGSSLMODE -ne 'verify-full')) {
  throw 'Commit requires the pinned TradeBase Neon production endpoint'
}

$ErrorActionPreference = 'Stop'
$order = @'
auth.users public.businesses public.business_members public.categories public.units
public.customers public.suppliers public.warehouses public.catalog_items public.catalog_variant_links
public.business_settings public.ledger_accounts public.financial_accounts public.accounting_periods
public.operations public.journal_entries public.journal_lines public.financial_documents
public.financial_document_items public.payments public.payment_allocations public.stock_balances
public.stock_movements public.financial_audit public.financial_drafts public.financial_corrections
public.lifecycle_audit public.master_audit public.attachment_metadata
app_private.business_creation_operations app_private.firebase_provisioning app_private.firebase_identities
app_private.firebase_revocations app_private.business_sync_state app_private.financial_command_children
app_private.financial_document_sequences app_private.financial_walk_in_customers
app_private.master_create_receipts app_private.sync_changes app_private.sync_current_rows
app_private.sync_command_receipts app_private.sync_document_numbering_authority storage.objects
'@ -split '\s+'
$requiredEmpty = @(
  'app_private.sync_devices', 'app_private.sync_device_transfers',
  'app_private.sync_document_number_claims', 'app_private.sync_document_number_reservations'
)
$expectedRelations = $order + ($requiredEmpty | Where-Object { $_ -notin $order })
$rows = Import-Csv -LiteralPath $Snapshot
$data = @{}
foreach ($row in $rows) {
  if ($row.relation -notin $expectedRelations -or $data.ContainsKey($row.relation)) {
    throw 'Unexpected or duplicate snapshot relation'
  }
  if ($row.row_count -notmatch '^(0|[1-9][0-9]{0,8})$') { throw 'Invalid snapshot row count' }
  $data.Add($row.relation, $row)
}
foreach ($table in $expectedRelations) {
  if (!$data.ContainsKey($table)) { throw "Missing relation: $table" }
}
foreach ($table in $requiredEmpty) {
  if ($data[$table].row_count -ne 0) { throw "Active device data requires separate reconciliation: $table" }
}

$draft = [System.Collections.Generic.List[string]]::new()
$draft.Add('\set VERBOSITY terse')
$draft.Add('begin; set transaction isolation level repeatable read; set local statement_timeout=''30s''; set local lock_timeout=''5s'';')
$draft.Add(@'
do $target$ begin
  if exists(select from public.businesses)
    or exists(select from auth.users)
    or exists(select from app_private.worker_enrollment_readiness)
    or exists(select from pg_trigger t join pg_class c on c.oid=t.tgrelid
      join pg_namespace n on n.oid=c.relnamespace
      where not t.tgisinternal and t.tgenabled<>'O' and n.nspname in ('auth','public','app_private','storage'))
  then raise exception 'Expected an empty, closed target with default trigger state'; end if;
end $target$;
'@)
foreach ($table in $order) {
  $row = $data[$table]
  $quote = '$tb_' + [guid]::NewGuid().ToString('n') + '$'
  $literal = $quote + $row.payload + $quote + '::jsonb'
  $draft.Add(('select ''{0}'' as checking;' -f $table))
  $draft.Add(('alter table {0} disable trigger user;' -f $table))
  if ($table -eq 'public.attachment_metadata') {
    $columns = 'id,name,status,entity_id,mime_type,created_at,size_bytes,archived_at,business_id,entity_type,actor_user_id,expected_sha256,client_verified_at'
    $draft.Add(('insert into {0} ({2}) select {2} from jsonb_populate_recordset(null::{0}, {1});' -f $table, $literal, $columns))
  } else {
    $draft.Add(('insert into {0} select * from jsonb_populate_recordset(null::{0}, {1});' -f $table, $literal))
  }
  $stmt = @'
do $verify$ begin
 if (select count(*) from {0}) <> {1}
   or exists (select x from jsonb_array_elements({2}) x
      except all select {3} from {0} t) then
   raise exception 'Snapshot mismatch for {0}';
 end if;
end $verify$;
'@
  $verifyExpr = if ($table -eq 'auth.users') { "jsonb_build_object('id',t.id)" } else { 'to_jsonb(t)' }
  $draft.Add(($stmt -f $table, [int]$row.row_count, $literal, $verifyExpr))
}
$draft.Add('set constraints all immediate;')
foreach ($table in $order) { $draft.Add(('alter table {0} enable trigger user;' -f $table)) }
$draft.Add(@'
do $integrity$ begin
  if exists(select from public.businesses b where b.archived_at is null and not exists(
    select from public.business_members m where m.business_id=b.id and m.user_id=b.owner_user_id and m.active and m.role='owner'))
    or exists(select from public.journal_entries j left join public.journal_lines l on l.business_id=j.business_id and l.journal_entry_id=j.id where j.state='posted' group by j.id,j.business_id having count(l.id)=0 or sum(l.debit_minor)<>sum(l.credit_minor))
    or exists(select from app_private.worker_enrollment_readiness)
    or exists(select from auth.sessions)
  then raise exception 'Owner, journal or readiness validation failed'; end if;
end $integrity$;
'@)

if ($Commit) {
  $draft.Add("commit; select 'production source snapshot imported';")
} else {
  $draft.Add("rollback; select 'source snapshot import rehearsal passed';")
}
$draft -join "`n" | & $Psql -X -q -w -v ON_ERROR_STOP=1
if ($LASTEXITCODE) { exit $LASTEXITCODE }
