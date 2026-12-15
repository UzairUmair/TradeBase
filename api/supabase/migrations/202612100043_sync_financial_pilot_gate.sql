-- The first hosted rollout is opt-in for one exact synthetic billing scope.
-- A project administrator stages the grant before device approval. Clients
-- can neither create grants nor extend their command scope.
begin;

create table app_private.sync_financial_pilot_grants (
  business_id uuid primary key references public.businesses(id),
  account_id uuid not null references auth.users(id),
  device_id uuid not null,
  generation bigint not null check(generation between 1 and 9007199254740991),
  initialization_operation_id uuid not null,
  approved_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null check(expires_at>approved_at),
  revoked_at timestamptz,
  foreign key(business_id,device_id) references app_private.sync_devices(business_id,id)
);
alter table app_private.sync_financial_pilot_grants enable row level security;
revoke all on app_private.sync_financial_pilot_grants from public,anon,authenticated,service_role;

create function app_private.sync_financial_pilot_empty(b uuid,owner_id uuid) returns boolean
language sql stable set search_path=pg_catalog as $$
  select not exists(
    select 1 from public.business_members x where x.business_id=b and x.user_id<>owner_id
    union all select 1 from public.operations x where x.business_id=b
    union all select 1 from public.financial_documents x where x.business_id=b
    union all select 1 from public.journal_entries x where x.business_id=b
    union all select 1 from public.financial_accounts x where x.business_id=b
    union all select 1 from public.payments x where x.business_id=b
    union all select 1 from public.stock_balances x where x.business_id=b
    union all select 1 from public.stock_movements x where x.business_id=b
    union all select 1 from public.warehouses x where x.business_id=b
    union all select 1 from public.categories x where x.business_id=b
    union all select 1 from public.units x where x.business_id=b
    union all select 1 from public.customers x where x.business_id=b
    union all select 1 from public.suppliers x where x.business_id=b
    union all select 1 from public.catalog_items x where x.business_id=b
    union all select 1 from public.business_settings x where x.business_id=b
    union all select 1 from public.attachment_metadata x where x.business_id=b
    union all select 1 from public.accounting_periods x where x.business_id=b
  )
$$;
revoke all on function app_private.sync_financial_pilot_empty(uuid,uuid) from public,anon,authenticated,service_role;

create function app_private.guard_sync_financial_pilot_grant() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  perform 1 from public.businesses b where b.id=new.business_id and b.owner_user_id=new.account_id and b.archived_at is null for update;
  if not found then raise exception 'Pilot requires an active owner business' using errcode='23514'; end if;
  if tg_op='UPDATE' then
    if (new.business_id,new.account_id,new.device_id,new.generation,new.initialization_operation_id,new.approved_at,new.expires_at)
      is distinct from (old.business_id,old.account_id,old.device_id,old.generation,old.initialization_operation_id,old.approved_at,old.expires_at)
      or old.revoked_at is not null or new.revoked_at is null then
      raise exception 'A pilot grant can only be revoked' using errcode='23514';
    end if;
    return new;
  end if;
  if new.generation<>1 or new.expires_at>new.approved_at+interval '7 days'
    or not exists(select 1 from app_private.sync_devices d join app_private.business_sync_state s on s.business_id=d.business_id
      where d.business_id=new.business_id and d.id=new.device_id and d.user_id=new.account_id and s.generation=0)
    or not app_private.sync_financial_pilot_empty(new.business_id,new.account_id) then
    raise exception 'Pilot requires a new empty business and its pending initial billing device' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function app_private.guard_sync_financial_pilot_grant() from public,anon,authenticated,service_role;
create trigger sync_financial_pilot_grant_guard before insert or update on app_private.sync_financial_pilot_grants
  for each row execute function app_private.guard_sync_financial_pilot_grant();

create function app_private.sync_financial_pilot_active(b uuid,d uuid,g bigint,actor uuid) returns boolean
language sql volatile set search_path=pg_catalog as $$
  select exists(select 1 from app_private.sync_financial_pilot_grants x
    join public.businesses business on business.id=x.business_id
    where x.business_id=b and x.device_id=d and x.generation=g and x.account_id=actor
      and x.account_id=business.owner_user_id and business.archived_at is null
      and x.approved_at<=clock_timestamp() and x.expires_at>clock_timestamp() and x.revoked_at is null)
$$;
revoke all on function app_private.sync_financial_pilot_active(uuid,uuid,bigint,uuid) from public,anon,authenticated,service_role;

create function public.sync_pilot_eligibility_v1(p_business_id uuid,p_device_id uuid,p_device_generation bigint) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); eligible boolean:=false;
begin
  perform app_private.assert_sync_reader(p_business_id,p_device_id,p_device_generation);
  if app_private.sync_financial_pilot_active(p_business_id,p_device_id,p_device_generation,actor)
    and exists(select 1 from app_private.sync_document_numbering_authority n
      where n.business_id=p_business_id and n.owner_user_id=actor)
    and not exists(select 1 from app_private.sync_devices d where d.business_id=p_business_id
      and d.id=p_device_id and d.released_frontier is not null) then
    eligible:=true;
  end if;
  return jsonb_build_object('schemaVersion',1,'businessId',p_business_id,'accountId',actor,'deviceId',p_device_id,
    'generation',p_device_generation::text,'eligible',eligible);
end $$;
revoke all on function public.sync_pilot_eligibility_v1(uuid,uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.sync_pilot_eligibility_v1(uuid,uuid,bigint) to authenticated;

create function app_private.require_sync_financial_pilot_command(b uuid,d uuid,g bigint,op uuid,cmd text) returns void
language plpgsql set search_path=pg_catalog as $$
declare init_id uuid;
begin
  -- Called only after the writer asserts current device/session while holding
  -- the business lock. Compare exact operation identity during bootstrap.
  select initialization_operation_id into strict init_id from app_private.sync_financial_pilot_grants x where x.business_id=b;
  if cmd='business_init' and op=init_id then return; end if;
  if cmd not in ('customer_create','supplier_create','catalog_create','account_create','owner_contribution','owner_withdrawal',
    'invoice','cash_sale','purchase','receipt','supplier_payment','expense','customer_update','supplier_update','catalog_update')
    or not exists(select 1 from app_private.sync_command_receipts r where r.business_id=b and r.operation_id=init_id and r.command='business_init')
    or not exists(select 1 from app_private.sync_document_number_reservations r where r.business_id=b
      and r.device_id=d and r.generation=g and r.document_type='invoice')
    or not exists(select 1 from app_private.sync_document_number_reservations r where r.business_id=b
      and r.device_id=d and r.generation=g and r.document_type='purchase') then
    raise exception 'Command is outside the approved synthetic financial pilot' using errcode='42501';
  end if;
end $$;
revoke all on function app_private.require_sync_financial_pilot_command(uuid,uuid,bigint,uuid,text) from public,anon,authenticated,service_role;

do $migration$
declare definition text;
  business_anchor constant text:='perform app_private.require_active_business(b);';
  writer_anchor constant text:='perform app_private.assert_sync_reader(p_business_id,p_device_id,p_generation);';
  transfer_anchor constant text:='lost:=p_lost_confirmation is not null;';
  reader_anchor constant text:=$old$raise exception 'Active sync device and current generation required' using errcode='42501'; end if;$old$;
  range_anchor constant text:=$old$raise exception 'Document numbering has not been approved' using errcode='55000';
  end if;$old$;
begin
  definition:=pg_get_functiondef('app_private.assert_sync_reader(uuid,uuid,bigint)'::regprocedure);
  if position(reader_anchor in definition)=0 then raise exception 'Expected active sync reader boundary'; end if;
  execute replace(definition,reader_anchor,reader_anchor||$new$
  if not app_private.sync_financial_pilot_active(p_business_id,p_device_id,p_generation,auth.uid()) then
    raise exception 'Synthetic financial pilot authorization required' using errcode='42501';
  end if;$new$);

  definition:=pg_get_functiondef('app_private.assert_sync_device(uuid,uuid,bigint)'::regprocedure);
  if position(writer_anchor in definition)=0 then raise exception 'Expected current device writer check'; end if;
  execute replace(definition,writer_anchor,writer_anchor||$new$
  if not exists(select 1 from app_private.sync_document_numbering_authority n where n.business_id=p_business_id and n.owner_user_id=auth.uid()) then
    raise exception 'Synthetic financial pilot authorization required' using errcode='42501';
  end if;$new$);

  definition:=pg_get_functiondef('public.approve_sync_device_transfer(uuid,uuid,bigint,bigint,text)'::regprocedure);
  if position(transfer_anchor in definition)=0 then raise exception 'Expected device transfer boundary'; end if;
  execute replace(definition,transfer_anchor,$new$
  if not app_private.sync_financial_pilot_active(p_business_id,p_target_device_id,state.generation+1,target.user_id)
    or state.generation<>0 or not app_private.sync_financial_pilot_empty(p_business_id,target.user_id) then
    raise exception 'Synthetic pilot initial device approval required' using errcode='42501';
  end if;
  $new$||transfer_anchor);

  definition:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if position(business_anchor in definition)=0 then raise exception 'Expected fresh financial command boundary'; end if;
  execute replace(definition,business_anchor,business_anchor||$new$
 perform app_private.require_sync_financial_pilot_command(b,device,generation,op,cmd);$new$);

  definition:=pg_get_functiondef('public.reserve_sync_document_numbers_v1(uuid,uuid,bigint,uuid,text,integer)'::regprocedure);
  if position(range_anchor in definition)=0 then raise exception 'Expected numbered reservation boundary'; end if;
  execute replace(definition,range_anchor,range_anchor||$new$
  if not exists(select 1 from app_private.sync_financial_pilot_grants x
     join app_private.sync_command_receipts r on r.business_id=x.business_id and r.operation_id=x.initialization_operation_id
     where x.business_id=b and r.command='business_init') then
    raise exception 'Confirm pilot business initialization before requesting numbers' using errcode='55000';
  end if;$new$);
end $migration$;

commit;
