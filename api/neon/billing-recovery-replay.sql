-- Apply after billing-recovery-v2.sql, before enabling the Worker route.
begin;

create function tradebase_api.replace_recovered_billing_device_v2(
  p_token_hash bytea, p_operation_id uuid, p_business_id uuid, p_device_id uuid,
  p_snapshot_id uuid, p_expected_generation bigint, p_expected_frontier bigint,
  p_confirmed_previous_device uuid, p_device_key_hex text
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  actor uuid;
  session app_private.sync_pilot_firebase_sessions;
  transfer app_private.sync_device_transfers%rowtype;
  result jsonb;
  next_generation bigint;
begin
  select s.account_id into strict actor from tradebase_api.resolve_worker_session(p_token_hash) s;
  if p_device_key_hex is null or p_device_key_hex !~ '^[a-f0-9]{64}$'
    or p_operation_id is null or p_expected_generation is null
    or p_expected_generation not between 1 and 9007199254740990
    or p_expected_frontier is null or p_expected_frontier not between 1 and 9007199254740991 then
    raise exception 'Invalid recovery proof' using errcode='42501';
  end if;
  next_generation := p_expected_generation + 1;
  perform app_private.require_sync_member(p_business_id);
  if not exists (select from app_private.billing_recovery_operations where operation_id=p_operation_id) then
    result := tradebase_api.replace_recovered_billing_device_v2(p_token_hash,p_operation_id,p_business_id,
      p_device_id,p_snapshot_id,p_expected_generation,p_expected_frontier,p_confirmed_previous_device);
    perform tradebase_api.resolve_worker_session(p_token_hash);
    -- A lost response is recoverable because possession is enrolled before commit.
    perform public.sync_pilot_enroll_device_proof_v1(p_business_id,p_device_id,next_generation,p_device_key_hex);
  else
    session := app_private.require_pilot_rebind_scope(p_business_id,p_device_id,next_generation);
    select t.* into transfer from app_private.billing_recovery_operations o
    join app_private.sync_device_transfers t using(business_id,generation)
    where o.operation_id=p_operation_id and (t.business_id,t.generation,t.target_device_id,
      t.previous_device_id,t.actor_user_id,t.frontier,t.recovery_snapshot_id,t.lost_device_confirmed) =
      (p_business_id,next_generation,p_device_id,p_confirmed_previous_device,actor,
        p_expected_frontier,p_snapshot_id,true);
    if not found or not exists (
      select from app_private.sync_pilot_device_proofs k
      where (k.business_id,k.device_id,k.generation,k.account_id,k.firebase_project,k.firebase_subject) =
        (p_business_id,p_device_id,next_generation,actor,session.firebase_project,session.firebase_subject)
        and app_private.pilot_proof_matches(k.proof_key,decode(p_device_key_hex,'hex'))
    ) then raise exception 'Recovery proof unavailable' using errcode='42501'; end if;
    result := jsonb_build_object('schemaVersion',2,'operationId',p_operation_id,'accountId',actor,
      'previousDeviceId',p_confirmed_previous_device,'previousGeneration',p_expected_generation::text,
      'snapshotId',p_snapshot_id,'receipt',transfer.recovery_receipt);
  end if;
  perform set_config('tradebase.worker_claims','',true);
  return result;
end $$;

revoke execute on function tradebase_api.replace_recovered_billing_device_v2(bytea,uuid,uuid,uuid,uuid,bigint,bigint,uuid)
  from tradebase_runtime_api;
revoke all on function tradebase_api.replace_recovered_billing_device_v2(bytea,uuid,uuid,uuid,uuid,bigint,bigint,uuid,text)
  from public, anon, authenticated, service_role, tradebase_session_api;
grant execute on function tradebase_api.replace_recovered_billing_device_v2(bytea,uuid,uuid,uuid,uuid,bigint,bigint,uuid,text)
  to tradebase_runtime_api;
commit;
