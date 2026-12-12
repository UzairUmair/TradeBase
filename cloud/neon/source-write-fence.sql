-- Install on a source database before the final export. Installation leaves
-- writes enabled. The cutover operator turns the singleton on separately.
begin;

create table app_private.cutover_write_fence (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false
);
alter table app_private.cutover_write_fence enable row level security;
revoke all on app_private.cutover_write_fence from public, anon, authenticated, service_role;
insert into app_private.cutover_write_fence default values;

create function app_private.check_cutover_write_fence() returns void
language plpgsql security definer set search_path = pg_catalog as $$
declare paused boolean;
begin
  -- Shared row locks survive to commit. Enabling the fence waits for writes
  -- already in flight, and later mutations see the enabled row or retry.
  select enabled into strict paused from app_private.cutover_write_fence
    where singleton for share;
  if paused then
    raise exception 'TradeBase source writes are paused for cloud cutover' using errcode = '55000';
  end if;
end;
$$;
revoke all on function app_private.check_cutover_write_fence() from public, anon, authenticated, service_role;

create function app_private.enforce_cutover_write_fence() returns trigger
language plpgsql security definer set search_path = pg_catalog as $$
begin
  perform app_private.check_cutover_write_fence();
  return null;
end;
$$;
revoke all on function app_private.enforce_cutover_write_fence() from public, anon, authenticated, service_role;

do $migration$
declare relation text;
begin
  foreach relation in array array[
    'public.accounting_periods', 'public.attachment_metadata', 'public.business_members',
    'public.business_settings', 'public.businesses', 'public.catalog_items', 'public.catalog_variant_links',
    'public.categories', 'public.customers', 'public.financial_accounts', 'public.financial_audit',
    'public.financial_corrections', 'public.financial_document_items', 'public.financial_documents',
    'public.financial_drafts', 'public.journal_entries', 'public.journal_lines', 'public.ledger_accounts',
    'public.lifecycle_audit', 'public.master_audit', 'public.operations', 'public.payment_allocations',
    'public.payments', 'public.stock_balances', 'public.stock_movements', 'public.suppliers',
    'public.units', 'public.warehouses', 'app_private.business_creation_operations',
    'app_private.business_sync_state', 'app_private.financial_document_sequences',
    'app_private.sync_command_receipts', 'app_private.sync_devices', 'app_private.sync_device_transfers',
    'app_private.sync_document_number_claims', 'app_private.sync_document_number_reservations',
    'app_private.sync_document_numbering_authority', 'app_private.sync_financial_pilot_grants',
    'app_private.sync_pilot_device_proofs', 'app_private.sync_pilot_initial_intake',
    'app_private.sync_pilot_phone_nomination', 'app_private.attachment_gateway_locations'
  ] loop
    execute format(
      'create trigger tradebase_cutover_fence before insert or update or delete or truncate on %s
       for each statement execute function app_private.enforce_cutover_write_fence()',
      relation::regclass
    );
  end loop;
  create trigger tradebase_cutover_fence before insert on app_private.firebase_provisioning
    for each statement execute function app_private.enforce_cutover_write_fence();
  create trigger tradebase_cutover_fence before insert on app_private.firebase_identities
    for each statement execute function app_private.enforce_cutover_write_fence();
end;
$migration$;

create function app_private.enforce_cutover_storage_fence() returns trigger
language plpgsql security definer set search_path = pg_catalog as $$
begin
  if (tg_op <> 'INSERT' and old.bucket_id in ('tradebase-attachments', 'tradebase-attachments-gateway'))
    or (tg_op <> 'DELETE' and new.bucket_id in ('tradebase-attachments', 'tradebase-attachments-gateway')) then
    perform app_private.check_cutover_write_fence();
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function app_private.enforce_cutover_storage_fence() from public, anon, authenticated, service_role;

create trigger tradebase_cutover_fence before insert or update or delete on storage.objects
  for each row execute function app_private.enforce_cutover_storage_fence();

commit;
