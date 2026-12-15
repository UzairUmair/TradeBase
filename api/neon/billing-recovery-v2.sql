-- Local rehearsal only, after billing-recovery-api.sql. Never backfill operation
-- IDs for historical transfers: a new request cannot claim a V1 result.
begin;
create table app_private.billing_recovery_operations (
  operation_id uuid primary key,
  business_id uuid not null,
  generation bigint not null,
  session_id uuid not null,
  unique (business_id,generation),
  foreign key (business_id,generation) references app_private.sync_device_transfers
);
alter table app_private.billing_recovery_operations enable row level security;
revoke all on app_private.billing_recovery_operations from public, anon, authenticated,
  service_role, tradebase_runtime_api, tradebase_session_api;
create function app_private.guard_billing_recovery_operation() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  raise exception 'Immutable replacement operation' using errcode='23514';
end $$;
revoke all on function app_private.guard_billing_recovery_operation() from public;
create trigger immutable_billing_recovery_operation before update or delete
  on app_private.billing_recovery_operations for each row
  execute function app_private.guard_billing_recovery_operation();

create function tradebase_api.replace_recovered_billing_device_v2(
  p_token_hash bytea, p_operation_id uuid, p_business_id uuid, p_device_id uuid,
  p_snapshot_id uuid, p_expected_generation bigint, p_expected_frontier bigint,
  p_confirmed_previous_device uuid
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  actor uuid;
  sid uuid;
  receipt jsonb;
  binding app_private.billing_recovery_operations%rowtype;
begin
  select s.account_id,s.session_id into strict actor,sid
    from tradebase_api.resolve_worker_session(p_token_hash) s;
  if p_operation_id is null or p_expected_generation is null or p_expected_generation not between 1 and 9007199254740990
    or p_expected_frontier is null or p_expected_frontier not between 1 and 9007199254740991 then
    raise exception 'Invalid replacement proof' using errcode='42501';
  end if;
  -- Take the same business lock as the private handoff BEFORE deciding whether
  -- this is a retry. The unique operation key also arbitrates across businesses.
  perform app_private.require_sync_member(p_business_id);
  select * into binding from app_private.billing_recovery_operations o where o.operation_id=p_operation_id;
  if found then
    if (binding.business_id,binding.generation,binding.session_id) is distinct from
       (p_business_id,p_expected_generation+1,sid) then
      raise exception 'Replacement proof mismatch' using errcode='42501';
    end if;
  elsif exists (select from app_private.sync_device_transfers t
    where (t.business_id,t.generation)=(p_business_id,p_expected_generation+1)) then
    raise exception 'Replacement already committed' using errcode='42501';
  end if;
  -- Re-check owner, live grant, session-bound reader and every transfer field
  -- even on replay. Only the original immutable receipt survives snapshot GC.
  receipt := app_private.replace_recovered_billing_device(p_business_id,p_device_id,p_snapshot_id,
    p_expected_generation,p_expected_frontier,p_confirmed_previous_device);
  if binding.operation_id is null then
    insert into app_private.billing_recovery_operations values
      (p_operation_id,p_business_id,p_expected_generation+1,sid) on conflict do nothing;
    if not found then raise exception 'Replacement conflict' using errcode='40001'; end if;
  end if;
  perform set_config('tradebase.worker_claims','',true);
  return jsonb_build_object('schemaVersion',2,'operationId',p_operation_id,'accountId',actor,
    'previousDeviceId',p_confirmed_previous_device,'previousGeneration',p_expected_generation::text,
    'snapshotId',p_snapshot_id,'receipt',receipt);
end $$;
revoke all on function tradebase_api.replace_recovered_billing_device_v2(bytea,uuid,uuid,uuid,uuid,bigint,bigint,uuid)
  from public, anon, authenticated, service_role, tradebase_session_api;
grant execute on function tradebase_api.replace_recovered_billing_device_v2(bytea,uuid,uuid,uuid,uuid,bigint,bigint,uuid)
  to tradebase_runtime_api;
-- Do not allow the runtime to bypass operation binding through the old API.
revoke execute on function tradebase_api.replace_recovered_billing_device(bytea,uuid,uuid,uuid,bigint,bigint,uuid)
  from tradebase_runtime_api;
commit;
