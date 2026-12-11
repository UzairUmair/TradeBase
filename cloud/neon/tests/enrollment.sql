begin;
do $$
declare
  token bytea;
  actor uuid;
  subject text;
  business uuid;
  operation uuid;
  registration uuid;
  candidate jsonb;
  response jsonb;
  device uuid;
  kind text;
  deadline timestamptz;
  recovery_token bytea;
  recovery_registration uuid;
  recovery_request uuid;
  recovery_device uuid;
  recovery_snapshot uuid;
  other_business uuid;
  pos integer;
begin
  if current_database() not like 'tradebase_test_%' then
    raise exception 'Disposable test database required';
  end if;
  set local role tradebase_session_api;
  begin
    perform tradebase_api.issue_enrollment_session('before-readiness', decode(repeat('aa',32),'hex'),
      clock_timestamp() + interval '10 minutes', true, null);
    raise exception 'Account was provisioned before readiness';
  exception when insufficient_privilege then null;
  end;
  reset role;
  insert into app_private.worker_enrollment_readiness default values;

  for pos in 1..2 loop
    token := decode(repeat(lpad(pos::text,2,'0'),32),'hex');
    subject := 'enrollment-fixture-' || pos;
    operation := gen_random_uuid();
    registration := gen_random_uuid();
    set local role tradebase_session_api;
    select s.account_id into strict actor from tradebase_api.issue_enrollment_session(
      subject, token, clock_timestamp() + interval '10 minutes', true, null) s;
    reset role;
    set local role tradebase_runtime_api;
    business := (tradebase_api.invoke_worker_rpc(token,'rpc/create_business',jsonb_build_object(
      'p_name','Enrollment fixture '||pos,'p_currency_code','PKR','p_operation_id',operation))#>>'{}')::uuid;
    candidate := jsonb_build_object('p_business_id',business,'p_registration_id',registration,'p_initialization_operation_id',operation);
    response := tradebase_api.invoke_worker_rpc(token,'rpc/sync_pilot_enrollment_status_v1',
      candidate || jsonb_build_object('p_initialization_operation_id',gen_random_uuid()));
    if response->>'registrationAllowed' is distinct from 'false' then
      raise exception 'An unrecognized creation operation permitted enrollment';
    end if;
    response := tradebase_api.invoke_worker_rpc(token,'rpc/sync_pilot_enrollment_status_v1',candidate);
    if response->>'registrationAllowed' is distinct from 'true' then raise exception 'First installation was denied'; end if;
    response := tradebase_api.invoke_worker_rpc(token,'rpc/sync_pilot_enrollment_status_v1',
      candidate || jsonb_build_object('p_registration_id',gen_random_uuid()));
    if response->>'registrationAllowed' is distinct from 'false' then raise exception 'Second installation was allowed'; end if;
    reset role;
    update app_private.sync_pilot_initial_intake i
      set approved_at=clock_timestamp()-interval '2 minutes', expires_at=clock_timestamp()-interval '1 minute'
      where i.business_id=business;
    set local role tradebase_runtime_api;
    response := tradebase_api.invoke_worker_rpc(token,'rpc/sync_pilot_enrollment_status_v1',
      candidate || jsonb_build_object('p_registration_id',gen_random_uuid()));
    if response->>'registrationAllowed' is distinct from 'false' then raise exception 'Expired intake allowed a different device'; end if;
    response := tradebase_api.invoke_worker_rpc(token,'rpc/sync_pilot_enrollment_status_v1',candidate);
    if response->>'registrationAllowed' is distinct from 'true' then raise exception 'Exact first installation could not retry'; end if;
    -- Compress the enrollment window using an ordinary intake expiry. The
    -- installed device must outlive that deadline without altering its grant.
    reset role;
    deadline := clock_timestamp() + interval '2 seconds';
    update app_private.sync_pilot_initial_intake i
      set expires_at=deadline where i.business_id=business;
    set local role tradebase_runtime_api;
    response := tradebase_api.invoke_worker_rpc(token,'rpc/register_sync_device',
      (candidate - 'p_initialization_operation_id') || jsonb_build_object('p_label','TradeBase financial pilot'));
    device := (response->>'deviceId')::uuid;
    if device is null then raise exception 'First device did not enroll'; end if;
    response := tradebase_api.invoke_worker_rpc(token,'rpc/sync_post_command',jsonb_build_object(
      'business_id',business,'operation_id',operation,'command','business_init',
      'envelope',jsonb_build_object('schemaVersion',1,'accountId',actor,'businessId',business,
        'operationId',operation,'localCommandType','business.create','deviceId',device,
        'deviceGeneration',1,'bindings','[]'::jsonb,'payloadHash',repeat('a',64)),
      'payload',jsonb_build_object('name','Cash','warehouse',
        jsonb_build_object('name','Main','address','','city','','is_default',true),
        'units','[]'::jsonb,'categories','[]'::jsonb,
        'profile',jsonb_build_object('name','Enrollment fixture '||pos,'currency_code','PKR'),
        'preferences',jsonb_build_object('prefix','INV','notes','','terms','','tax_inclusive',false),
        'default_tax_rate_bps',0)));
    if response is null then raise exception 'Business initialization did not post'; end if;
    foreach kind in array array['invoice','purchase'] loop
      response := tradebase_api.invoke_worker_rpc(token,'rpc/reserve_sync_document_numbers_v1',
        jsonb_build_object('business_id',business,'device_id',device,'device_generation',1,
          'request_id',gen_random_uuid(),'document_type',kind,'batch_size',64));
      if response is null then raise exception 'Number reservation did not return a result'; end if;
    end loop;
    reset role;
    if not exists(select 1 from app_private.sync_document_numbering_authority n
      where n.business_id = business and n.owner_user_id = actor) then
      raise exception 'Numbering authority was not set';
    end if;
    perform pg_sleep_until(deadline);
    set local role tradebase_runtime_api;
    response := tradebase_api.invoke_worker_rpc(token,'rpc/sync_pilot_eligibility_v1',
      jsonb_build_object('p_business_id',business,'p_device_id',device,'p_device_generation',1));
    if response->>'eligible' is distinct from 'true' then raise exception 'Active installation expired with intake'; end if;
    reset role;
    recovery_token := decode(repeat(lpad((pos+2)::text,2,'0'),32),'hex');
    recovery_registration := gen_random_uuid();
    recovery_request := gen_random_uuid();
    set local role tradebase_session_api;
    perform tradebase_api.issue_enrollment_session(subject,recovery_token,clock_timestamp()+interval '10 minutes',false,null);
    reset role;
    set local role tradebase_runtime_api;
    response := tradebase_api.read_recovery_snapshot(recovery_token,business,recovery_registration,
      recovery_request,null,'0',1);
    recovery_device := (response->>'deviceId')::uuid;
    recovery_snapshot := (response->>'snapshotId')::uuid;
    if recovery_device is null or recovery_device=device or recovery_snapshot is null then
      raise exception 'Recovery did not use a separate device';
    end if;
    response := tradebase_api.read_recovery_snapshot(recovery_token,business,recovery_registration,
      recovery_request,recovery_snapshot,response->>'nextCursor',1);
    if response->>'snapshotId' is distinct from recovery_snapshot::text
      or nullif(current_setting('tradebase.worker_claims',true),'') is not null then
      raise exception 'Recovery resume or authorization cleanup failed';
    end if;
    begin
      perform tradebase_api.invoke_worker_rpc(recovery_token,'rpc/transfer_sync_device',
        jsonb_build_object('p_business_id',business,'p_target_device_id',recovery_device,
          'p_expected_generation',1,'p_expected_frontier',response->>'frontier'));
      raise exception 'Snapshot reader could replace the billing device';
    exception when insufficient_privilege then null;
    end;
    perform tradebase_api.read_recovery_snapshot(recovery_token,business,recovery_registration,
      gen_random_uuid(),null,'0',1);
    begin
      perform tradebase_api.read_recovery_snapshot(recovery_token,business,recovery_registration,
        gen_random_uuid(),null,'0',1);
      raise exception 'Reader created more than two live snapshots';
    exception when sqlstate '54000' then null;
    end;
    begin
      perform tradebase_api.invoke_worker_rpc(recovery_token,'rpc/reserve_sync_document_numbers_v1',
        jsonb_build_object('business_id',business,'device_id',recovery_device,'device_generation',1,
          'request_id',gen_random_uuid(),'document_type','invoice','batch_size',64));
      raise exception 'Recovery reader received an invoice number range';
    exception when insufficient_privilege then null;
    end;
    if other_business is not null then
      begin
        perform tradebase_api.read_recovery_snapshot(recovery_token,other_business,recovery_registration,
          gen_random_uuid(),null,'0',1);
        raise exception 'Recovery crossed business memberships';
      exception when insufficient_privilege then null;
      end;
    end if;
    other_business := business;
    reset role;
    update app_private.sync_financial_pilot_grants g
      set revoked_at=clock_timestamp() where g.business_id=business;
    set local role tradebase_runtime_api;
    begin
      perform tradebase_api.invoke_worker_rpc(token,'rpc/sync_pilot_eligibility_v1',
        jsonb_build_object('p_business_id',business,'p_device_id',device,'p_device_generation',1));
      raise exception 'Revoked installation was accepted';
    exception when insufficient_privilege then null;
    end;
    reset role;
  end loop;
end;
$$;
rollback;
