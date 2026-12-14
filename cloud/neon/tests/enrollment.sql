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
  frontier bigint;
  old_range app_private.sync_document_number_reservations%rowtype;
  expected_next_number bigint;
  invoice_range jsonb;
  purchase_range jsonb;
  test_billing_recovery boolean;
  billing_envelope jsonb;
  invoice_payload jsonb;
  invoice_request jsonb;
  rejected_request jsonb;
  invoice_operation uuid;
  invoice_receipt jsonb;
  correction_request jsonb;
  correction_receipt jsonb;
  previous_number text;
  customer uuid;
  product uuid;
  warehouse uuid;
  unit uuid;
begin
  if current_database() not like 'tradebase_test_%' then
    raise exception 'Disposable test database required';
  end if;
  test_billing_recovery := to_regprocedure('app_private.replace_recovered_billing_device(uuid,uuid,uuid,bigint,bigint,uuid)') is not null;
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
        'units','[{"name":"Piece","short_name":"pc"}]'::jsonb,'categories','[]'::jsonb,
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
    if test_billing_recovery then
      select id into strict unit from public.units where business_id=business;
      select id into strict warehouse from public.warehouses where business_id=business;
      select * into strict old_range from app_private.sync_document_number_reservations
        where business_id=business and device_id=device and document_type='invoice';
      billing_envelope := jsonb_build_object('schemaVersion',1,'accountId',actor,'businessId',business,
        'deviceId',device,'deviceGeneration',1,'bindings','[]'::jsonb,'payloadHash',repeat('a',64));
      set local role tradebase_runtime_api;
      invoice_operation := gen_random_uuid();
      response := tradebase_api.invoke_worker_rpc(token,'rpc/sync_post_command',jsonb_build_object(
        'business_id',business,'operation_id',invoice_operation,'command','customer_create',
        'envelope',billing_envelope || jsonb_build_object('operationId',invoice_operation,'localCommandType','customer.create'),
        'payload',jsonb_build_object('name','Recovered customer')));
      customer := (response#>>'{result,id}')::uuid;
      invoice_operation := gen_random_uuid();
      response := tradebase_api.invoke_worker_rpc(token,'rpc/sync_post_command',jsonb_build_object(
        'business_id',business,'operation_id',invoice_operation,'command','catalog_create',
        'envelope',billing_envelope || jsonb_build_object('operationId',invoice_operation,'localCommandType','catalog.create'),
        'payload',jsonb_build_object('name','Recovered service','kind','service','unit_id',unit,
          'tracks_inventory',false,'retail_price_minor',1900)));
      product := (response#>>'{result,id}')::uuid;
      invoice_payload := jsonb_build_object('transaction_date','2026-12-11','party_id',customer,'warehouse_id',warehouse,
        'items',jsonb_build_array(jsonb_build_object('catalog_item_id',product,'quantity_milli',1000,'unit_price_minor',1900)));
      invoice_operation := gen_random_uuid();
      invoice_request := jsonb_build_object('business_id',business,'operation_id',invoice_operation,'command','invoice',
        'payload',invoice_payload,'envelope',billing_envelope || jsonb_build_object(
          'operationId',invoice_operation,'localCommandType','invoice.post'),
        'reservation_id',old_range.request_id,'number_value',old_range.first_number);
      invoice_receipt := tradebase_api.invoke_worker_rpc(token,'rpc/sync_post_reserved_document_v1',invoice_request);
      reset role;
      select document_number into strict previous_number from public.financial_documents
        where business_id=business and operation_id=invoice_operation;
    end if;
    perform pg_sleep_until(deadline);
    set local role tradebase_runtime_api;
    response := tradebase_api.invoke_worker_rpc(token,'rpc/sync_pilot_eligibility_v1',
      jsonb_build_object('p_business_id',business,'p_device_id',device,'p_device_generation',1));
    if response->>'eligible' is distinct from 'true' then raise exception 'Active installation expired with intake'; end if;
    reset role;
    if position('lifecycle_allowed' in pg_get_functiondef('app_private.business_lifecycle_guard()'::regprocedure))>0 then
      select b.version into strict expected_next_number from public.businesses b where b.id=business;
      set local role tradebase_runtime_api;
      response := tradebase_api.invoke_worker_rpc(token,'rpc/set_business_archived',
        jsonb_build_object('p_business_id',business,'p_archived',true,'p_expected_version',expected_next_number,'p_reason','Archive test'));
      if response is distinct from to_jsonb(expected_next_number+1) then raise exception 'Archive did not advance the business version'; end if;
      begin
        perform tradebase_api.invoke_worker_rpc(token,'rpc/reserve_sync_document_numbers_v1',
          jsonb_build_object('business_id',business,'device_id',device,'device_generation',1,
            'request_id',gen_random_uuid(),'document_type','invoice','batch_size',16));
        raise exception 'Archived business still reserves invoice numbers';
      exception when insufficient_privilege then null;
      end;
      response := tradebase_api.invoke_worker_rpc(token,'rpc/set_business_archived',
        jsonb_build_object('p_business_id',business,'p_archived',false,'p_expected_version',expected_next_number+1,'p_reason','Restore test'));
      if response is distinct from to_jsonb(expected_next_number+2) then raise exception 'Restore did not advance the business version'; end if;
      reset role;
      if not exists(select from app_private.business_sync_state s where s.business_id=business and s.active_device_id=device and s.generation=1) then
        raise exception 'Archive or restore changed billing authority';
      end if;
    end if;
    recovery_token := decode(repeat(lpad((pos+2)::text,2,'0'),32),'hex');
    recovery_registration := gen_random_uuid();
    recovery_request := gen_random_uuid();
    set local role tradebase_session_api;
    perform tradebase_api.issue_enrollment_session(subject,recovery_token,clock_timestamp()+interval '10 minutes',false,null);
    reset role;
    -- Expired bearer tokens leave backing sessions for device proof, but
    -- those sessions must no longer consume the recovery reader quota.
    with expired_sessions as (
      insert into auth.sessions(id,user_id,not_after)
        select gen_random_uuid(),actor,clock_timestamp()+interval '8 days'
        from generate_series(1,4)
      returning id
    ), expired_tokens as (
      insert into auth.worker_session_tokens(session_id,token_hash,expires_at)
        select id,extensions.digest(id::text,'sha256'),clock_timestamp()-interval '1 minute'
        from expired_sessions
      returning session_id
    )
    insert into app_private.sync_devices(business_id,user_id,session_id,registration_id,label)
      select business,actor,session_id,gen_random_uuid(),'TradeBase recovery reader' from expired_tokens;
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
    if (tradebase_api.read_recovery_snapshot(recovery_token,business,gen_random_uuid(),
      gen_random_uuid(),null,'0',1)->>'deviceId') is distinct from recovery_device::text then
      raise exception 'Recovery restart allocated a duplicate reader for the same session';
    end if;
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
    if test_billing_recovery then
      while (response->>'hasMore')::boolean loop
        response := tradebase_api.read_recovery_snapshot(recovery_token,business,recovery_registration,
          recovery_request,recovery_snapshot,response->>'nextCursor',50);
      end loop;
      reset role;
      frontier := (response->>'frontier')::bigint;
      select * into strict old_range from app_private.sync_document_number_reservations
        where business_id=business and device_id=device and document_type='invoice';
      if has_function_privilege('tradebase_runtime_api',
        'app_private.replace_recovered_billing_device(uuid,uuid,uuid,bigint,bigint,uuid)','execute') then
        raise exception 'Runtime role can call the unfinished private handoff';
      end if;
      perform tradebase_api.resolve_worker_session(recovery_token);
      begin
        perform app_private.replace_recovered_billing_device(business,recovery_device,recovery_snapshot,1,frontier,null);
        raise exception 'Missing previous-device confirmation accepted';
      exception when insufficient_privilege then null;
      end;
      begin
        perform app_private.replace_recovered_billing_device(business,recovery_device,recovery_snapshot,1,frontier - 1,device);
        raise exception 'Stale recovery snapshot accepted';
      exception when insufficient_privilege then null;
      end;
      select greatest(
        (select max(r.next_unreserved) from app_private.sync_document_number_reservations r where r.business_id=business),
        (select max(s.next_number) from app_private.financial_document_sequences s where s.business_id=business
          and s.document_type in ('invoice','purchase','sales_return','purchase_return','opening','expense'))
      ) into expected_next_number;
      begin
        delete from app_private.sync_document_numbering_authority a where a.business_id=business;
        perform app_private.replace_recovered_billing_device(business,recovery_device,recovery_snapshot,1,frontier,device);
        raise exception 'Transfer succeeded without numbering authority';
      exception when insufficient_privilege then null;
      end;
      if not exists(select from app_private.business_sync_state s where s.business_id=business
        and s.active_device_id=device and s.generation=1) then
        raise exception 'Failed range allocation removed the previous billing writer';
      end if;
      response := app_private.replace_recovered_billing_device(business,recovery_device,recovery_snapshot,1,frontier,device);
      if response->>'generation' is distinct from '2' then raise exception 'Wrong activation generation'; end if;
      invoice_range := response->'invoiceRange';
      purchase_range := response->'purchaseRange';
      if (invoice_range->>'firstNumber')::bigint is distinct from expected_next_number
        or (invoice_range->>'nextUnreserved')::bigint is distinct from expected_next_number + 64
        or (purchase_range->>'firstNumber')::bigint is distinct from expected_next_number + 64
        or (purchase_range->>'nextUnreserved')::bigint is distinct from expected_next_number + 128 then
        raise exception 'Replacement device received the wrong initial ranges';
      end if;
      if to_regprocedure('app_private.guard_billing_recovery_receipt()') is not null then
        if has_function_privilege('tradebase_runtime_api',
          'app_private.guard_billing_recovery_receipt()', 'EXECUTE') then
          raise exception 'Runtime can execute recovery receipt guard';
        end if;
        begin
          update app_private.sync_device_transfers t set recovery_receipt = '{}'::jsonb
            where t.business_id=business and t.generation=2;
          raise exception 'Recovery response was editable';
        exception when check_violation then null;
        end;
        begin
          delete from app_private.sync_device_transfers t where t.business_id=business and t.generation=2;
          raise exception 'Recovery response was removable';
        exception when check_violation then null;
        end;
        begin
          insert into app_private.sync_device_transfers
            select (jsonb_populate_record(null::app_private.sync_device_transfers,
              to_jsonb(t) || jsonb_build_object('recovery_receipt',response #- '{invoiceRange,prefix}'))).*
            from app_private.sync_device_transfers t where t.business_id=business and t.generation=2;
          raise exception 'Incomplete receipt passed validation';
        exception when check_violation then null;
        end;
      end if;
      delete from app_private.sync_snapshots s where s.id=recovery_snapshot;
      if response is distinct from app_private.replace_recovered_billing_device(business,recovery_device,recovery_snapshot,1,frontier,device) then
        raise exception 'Lost transfer response could not be retried after snapshot cleanup';
      end if;
      begin
        perform app_private.replace_recovered_billing_device(business,recovery_device,gen_random_uuid(),1,frontier,device);
        raise exception 'Wrong snapshot could retrieve the transfer receipt';
      exception when insufficient_privilege then null;
      end;
      if (select count(*) from app_private.sync_document_number_reservations r where r.business_id=business
        and r.device_id=recovery_device and r.generation=2) <> 2 then
        raise exception 'Retry changed the number of replacement ranges';
      end if;
      perform set_config('tradebase.worker_claims','',true);
      set local role tradebase_runtime_api;
      invoice_operation := gen_random_uuid();
      invoice_request := jsonb_build_object('business_id',business,'operation_id',invoice_operation,'command','invoice',
        'payload',invoice_payload,'envelope',billing_envelope || jsonb_build_object(
          'operationId',invoice_operation,'localCommandType','invoice.post','deviceId',recovery_device,'deviceGeneration',2),
        'reservation_id',invoice_range->>'reservationId','number_value',expected_next_number);
      invoice_receipt := tradebase_api.invoke_worker_rpc(recovery_token,'rpc/sync_post_reserved_document_v1',invoice_request);
      if invoice_receipt is null or invoice_receipt is distinct from
        tradebase_api.invoke_worker_rpc(recovery_token,'rpc/sync_post_reserved_document_v1',invoice_request) then
        raise exception 'Next invoice changed on retry';
      end if;
      reset role;
      if to_regprocedure('app_private.sync_collect_invoice_cancellation(uuid,uuid,jsonb)') is not null then
        operation := gen_random_uuid();
        correction_request := jsonb_build_object('business_id',business,'operation_id',operation,'command','correct',
          'payload',jsonb_build_object('transaction_date','2026-12-11','original_type','invoice',
            'original_id',invoice_receipt#>>'{result,id}','reason','QA cancellation'),
          'envelope',billing_envelope||jsonb_build_object('operationId',operation,'deviceId',recovery_device,'deviceGeneration',2,
            'localCommandType','correction:invoice:'||(invoice_receipt#>>'{result,id}')));
        set local role tradebase_runtime_api;
        correction_receipt := tradebase_api.invoke_worker_rpc(recovery_token,'rpc/sync_post_command',correction_request);
        if correction_receipt#>>'{result,original_id}' is distinct from invoice_receipt#>>'{result,id}' or
          correction_receipt is distinct from tradebase_api.invoke_worker_rpc(recovery_token,'rpc/sync_post_command',correction_request) then
          raise exception 'Cancellation receipt is missing or changed on retry';
        end if;
        begin
          perform tradebase_api.invoke_worker_rpc(token,'rpc/sync_post_command',correction_request ||
            jsonb_build_object('envelope', (correction_request->'envelope')||jsonb_build_object('deviceId',device,'deviceGeneration',1)));
          raise exception 'Retired device could submit a cancellation';
        exception when insufficient_privilege then null;
        end;
        reset role;
        if (select count(*) from public.financial_corrections c where c.business_id=business and c.original_id=(invoice_receipt#>>'{result,id}')::uuid) <> 1 then
          raise exception 'Expected exactly one cancellation';
        end if;
      end if;
      set local role tradebase_runtime_api;
      begin
        perform tradebase_api.invoke_worker_rpc(token,'rpc/reserve_sync_document_numbers_v1',
          jsonb_build_object('business_id',business,'device_id',device,'device_generation',1,
            'request_id',gen_random_uuid(),'document_type','invoice','batch_size',16));
        raise exception 'Previous device still reserves numbers';
      exception when insufficient_privilege then null;
      end;
      begin
        rejected_request := invoice_request || jsonb_build_object('operation_id',gen_random_uuid(),
          'reservation_id',old_range.request_id,'number_value',old_range.first_number + 1);
        rejected_request := jsonb_set(rejected_request,'{envelope,operationId}',rejected_request->'operation_id');
        perform tradebase_api.invoke_worker_rpc(recovery_token,'rpc/sync_post_reserved_document_v1',rejected_request);
        raise exception 'Replacement device posted against an old reservation';
      exception when insufficient_privilege then null;
      end;
      begin
        rejected_request := rejected_request || jsonb_build_object('envelope',billing_envelope || jsonb_build_object(
          'operationId',rejected_request->'operation_id','localCommandType','invoice.post'));
        perform tradebase_api.invoke_worker_rpc(token,'rpc/sync_post_reserved_document_v1',rejected_request);
        raise exception 'Old device uploaded a previously unsubmitted number after transfer';
      exception when insufficient_privilege then null;
      end;
      reset role;
      if not exists(select from public.financial_documents where business_id=business and document_number=previous_number)
        or (select count(*) from public.financial_documents d where d.business_id=business and d.kind='invoice') <> 2
        or (select count(*) from public.financial_documents where business_id=business and operation_id=invoice_operation
          and document_number=old_range.prefix||'-'||lpad((invoice_request->>'number_value'),6,'0')) <> 1 then
        raise exception 'Original invoice or next reserved number mismatch';
      end if;
      if not exists(select from app_private.sync_document_number_reservations where request_id=old_range.request_id
        and business_id=business and device_id=device and first_number=old_range.first_number
        and next_unreserved=old_range.next_unreserved) then raise exception 'Historical reservation changed'; end if;
      if exists(select from app_private.billing_recovery_permits) then raise exception 'Transfer permit leaked'; end if;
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
