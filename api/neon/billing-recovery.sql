-- Apply after recovery.sql. This operation is private until the installed
-- client can verify a writable projection and explicitly confirm the loss
-- of the previous writer's unsubmitted local operations.
begin;

create table app_private.billing_recovery_permits (
  transaction_id xid8 primary key,
  business_id uuid not null,
  previous_device uuid not null,
  target_device uuid not null,
  generation bigint not null
);
alter table app_private.billing_recovery_permits enable row level security;
revoke all on app_private.billing_recovery_permits from public, anon, authenticated, service_role;

alter table app_private.sync_device_transfers
  add column recovery_snapshot_id uuid,
  add column recovery_receipt jsonb,
  add check ((recovery_snapshot_id is null) = (recovery_receipt is null));

do $migration$
declare
  definition text;
  anchor constant text := 'if tg_op=''UPDATE'' then';
begin
  definition := pg_get_functiondef('app_private.guard_sync_financial_pilot_grant()'::regprocedure);
  if position(anchor in definition) = 0 then raise exception 'Expected pilot grant guard'; end if;
  execute replace(definition, anchor, anchor || $guard$
    if (new.business_id,new.account_id,new.initialization_operation_id,new.approved_at,new.expires_at,new.revoked_at)
      is not distinct from (old.business_id,old.account_id,old.initialization_operation_id,old.approved_at,old.expires_at,old.revoked_at)
      and old.revoked_at is null and new.generation = old.generation + 1 and exists (
      select from app_private.billing_recovery_permits p
      where p.transaction_id = pg_current_xact_id_if_assigned()
        and (p.business_id,p.previous_device,p.target_device,p.generation) =
          (old.business_id,old.device_id,new.device_id,old.generation)
    ) then return new; end if;
  $guard$);
end;
$migration$;

create function app_private.replace_recovered_billing_device(
  p_business_id uuid, p_device_id uuid, p_snapshot_id uuid,
  p_expected_generation bigint, p_expected_frontier bigint,
  p_confirmed_previous_device uuid
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  actor uuid := auth.uid();
  sid uuid;
  state app_private.business_sync_state%rowtype;
  receipt jsonb;
begin
  sid := app_private.require_sync_member(p_business_id);
  if not exists (
    select from public.businesses b
    join app_private.worker_business_origin o on o.business_id = b.id and o.account_id = b.owner_user_id
    join app_private.sync_command_receipts r on r.business_id = b.id
      and r.operation_id = o.initialization_operation_id and r.command = 'business_init'
    where b.id = p_business_id and b.owner_user_id = actor and b.archived_at is null
  ) or not exists (
    select from app_private.sync_pilot_firebase_sessions f
    where f.session_id = sid and f.account_id = actor and f.access_expires_at > clock_timestamp()
  ) then raise exception 'Verified business owner required' using errcode = '42501'; end if;

  select * into strict state from app_private.business_sync_state s where s.business_id = p_business_id;
  if not exists (select from app_private.sync_financial_pilot_grants g
    where g.business_id = p_business_id and g.account_id = actor
      and g.device_id = state.active_device_id and g.generation = state.generation and g.revoked_at is null
  ) then raise exception 'Current billing authority required' using errcode = '42501'; end if;
  if not exists (
    select from app_private.sync_devices d where (d.business_id,d.id,d.user_id,d.session_id) =
      (p_business_id,p_device_id,actor,sid)
      and d.label = 'TradeBase recovery reader' and d.released_frontier is null
  ) then raise exception 'Verified recovery installation required' using errcode = '42501'; end if;

  if state.active_device_id = p_device_id and p_expected_generation = state.generation - 1 then
    select t.recovery_receipt into receipt from app_private.sync_device_transfers t
      where (t.business_id,t.generation,t.target_device_id,t.previous_device_id,t.actor_user_id,
        t.frontier,t.recovery_snapshot_id,t.lost_device_confirmed) =
        (p_business_id,state.generation,p_device_id,p_confirmed_previous_device,actor,
          p_expected_frontier,p_snapshot_id,true);
    if found then return receipt; end if;
  end if;
  if not exists (
    select from app_private.sync_snapshots s
    where (s.id,s.business_id,s.device_id,s.generation,s.frontier) =
      (p_snapshot_id,p_business_id,p_device_id,p_expected_generation,p_expected_frontier)
      and s.delivered_ordinal = s.row_count and s.expires_at > clock_timestamp()
  ) then raise exception 'Complete verified recovery snapshot required' using errcode = '42501'; end if;
  if state.generation is distinct from p_expected_generation
    or state.latest_revision is distinct from p_expected_frontier then
    raise exception 'Download the current business snapshot before replacing billing' using errcode = '40001';
  end if;
  if p_confirmed_previous_device is null or state.active_device_id is distinct from p_confirmed_previous_device
    or p_device_id = p_confirmed_previous_device or state.generation < 1 or state.generation >= 9007199254740991 then
    raise exception 'Confirm the previous billing device' using errcode = '42501';
  end if;

  insert into app_private.billing_recovery_permits values (
    pg_current_xact_id(), p_business_id, p_confirmed_previous_device, p_device_id, state.generation
  );
  -- This update is authorized only here. Preserve the initial receipt,
  -- reservation/claim ledgers, and all historical writer generations.
  update app_private.sync_financial_pilot_grants
    set device_id = p_device_id, generation = state.generation + 1
    where business_id = p_business_id;
  update app_private.worker_business_origin
    set first_registration_id = d.registration_id
    from app_private.sync_devices d
    where worker_business_origin.business_id = p_business_id and (d.business_id,d.id) = (p_business_id,p_device_id);
  update app_private.business_sync_state
    set active_device_id = p_device_id, generation = state.generation + 1
    where business_id = p_business_id;
  -- Reserve both streams in this transaction. The client can persist the exact
  -- ranges before it switches the restored workspace into offline billing mode.
  receipt := jsonb_build_object('schemaVersion',1,'businessId',p_business_id,'deviceId',p_device_id,
    'generation',(state.generation+1)::text,'frontier',p_expected_frontier::text);
  receipt := receipt || jsonb_build_object('invoiceRange', public.reserve_sync_document_numbers_v1(
    p_business_id,p_device_id,state.generation+1,gen_random_uuid(),'invoice',64));
  receipt := receipt || jsonb_build_object('purchaseRange', public.reserve_sync_document_numbers_v1(
    p_business_id,p_device_id,state.generation+1,gen_random_uuid(),'purchase',64));
  insert into app_private.sync_device_transfers(business_id,generation,previous_device_id,target_device_id,
    actor_user_id,frontier,lost_device_confirmed,recovery_snapshot_id,recovery_receipt)
  values(p_business_id,state.generation+1,p_confirmed_previous_device,p_device_id,actor,p_expected_frontier,true,
    p_snapshot_id,receipt);
  delete from app_private.billing_recovery_permits p where p.transaction_id = pg_current_xact_id();

  return receipt;
end;
$$;
revoke all on function app_private.replace_recovered_billing_device(uuid,uuid,uuid,bigint,bigint,uuid)
  from public, anon, authenticated, service_role, tradebase_runtime_api, tradebase_session_api;

commit;
