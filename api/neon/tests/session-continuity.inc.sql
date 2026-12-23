-- Execute under the existing disposable enrollment fixture. Roll the
-- simulation back before checking the normal transfer and receipt flow.
declare
  fresh bytea;
  args jsonb := jsonb_build_object('p_business_id',business,'p_device_id',device,'p_device_generation',1);
  challenge jsonb;
  proof text;
  reader_token bytea;
begin
  set local role tradebase_runtime_api;
  perform tradebase_api.invoke_worker_rpc(token,'rpc/sync_pilot_enroll_device_proof_v1',
    args || jsonb_build_object('p_key_hex',repeat('31',32)));
  perform tradebase_api.invoke_worker_rpc(token,'logout','{}');
  begin
    perform tradebase_api.invoke_worker_rpc(token,'user','{}');
    raise exception 'Logged-out bearer still works';
  exception when invalid_authorization_specification then null; end;
  reset role;
  fresh := extensions.digest(gen_random_uuid()::text,'sha256');
  set local role tradebase_session_api;
  perform tradebase_api.issue_enrollment_session(subject,fresh,clock_timestamp()+interval '10 minutes',false,null);
  reset role;
  set local role tradebase_runtime_api;
  challenge := tradebase_api.invoke_worker_rpc(fresh,'rpc/sync_pilot_begin_rebind_v1',args);
  if (challenge->>'bound') is distinct from 'false' then raise exception 'Lost proof requirement'; end if;
  args := args || jsonb_build_object('p_challenge_id',challenge->>'challengeId');
  begin
    perform tradebase_api.invoke_worker_rpc(fresh,'rpc/sync_pilot_finish_rebind_v1',
      args || jsonb_build_object('p_proof_hex',repeat('00',32)));
    raise exception 'Incorrect proof accepted';
  exception when insufficient_privilege then null; end;
  reset role;
  proof := encode(extensions.hmac(convert_to(challenge->>'message','UTF8'),decode(repeat('31',32),'hex'),'sha256'),'hex');
  set local role tradebase_runtime_api;
  if (tradebase_api.invoke_worker_rpc(fresh,'rpc/sync_pilot_finish_rebind_v1',
    args || jsonb_build_object('p_proof_hex',proof))->>'bound') is distinct from 'true' then
    raise exception 'Same-device rebind failed after logout';
  end if;
  if (tradebase_api.invoke_worker_rpc(fresh,'rpc/sync_pilot_eligibility_v1',args-'p_challenge_id')->>'eligible')
      is distinct from 'true' then raise exception 'Rebound writer ineligible'; end if;
  reset role;
  for attempt in 1..10 loop
    reader_token := extensions.digest(gen_random_uuid()::text,'sha256');
    set local role tradebase_session_api;
    perform tradebase_api.issue_enrollment_session(subject,reader_token,clock_timestamp()+interval '10 minutes',false,null);
    reset role;
    set local role tradebase_runtime_api;
    begin
      perform tradebase_api.read_recovery_snapshot(reader_token,business,gen_random_uuid(),gen_random_uuid(),null,'0',
        case when attempt<=5 then 200 else 1 end);
      if attempt=10 then raise exception 'Fifth simultaneous incomplete download accepted'; end if;
    exception when sqlstate '54000' then
      if attempt<>10 then raise; end if;
    end;
    reset role;
  end loop;
  raise exception 'Rollback session simulation' using errcode='ZX001';
exception when sqlstate 'ZX001' then null;
end;
