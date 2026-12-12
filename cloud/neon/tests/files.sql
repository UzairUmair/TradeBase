-- Run after bootstrap, the immutable migrations, session.sql, rpc.sql and files.sql.
begin;
do $$
declare
  owner_token bytea := decode(repeat('11',32),'hex');
  foreign_token bytea := decode(repeat('22',32),'hex');
  owner_id uuid;
  owner_session uuid;
  business uuid;
  attachment uuid := gen_random_uuid();
  device uuid := gen_random_uuid();
  checksum text := repeat('a',64);
  metadata jsonb;
  ids jsonb;
  object_path text;
begin
  if current_database() not like 'tradebase_test_%' then
    raise exception 'Disposable test database required';
  end if;
  set local role tradebase_session_api;
  select s.account_id, s.session_id into strict owner_id, owner_session
    from tradebase_api.issue_worker_session('files-fixture-owner', owner_token, now() + interval '1 hour', true) s;
  perform tradebase_api.issue_worker_session('files-fixture-foreign', foreign_token, now() + interval '1 hour', true);
  reset role;

  set local role tradebase_runtime_api;
  business := (tradebase_api.invoke_worker_rpc(owner_token, 'rpc/create_business', jsonb_build_object(
    'p_name','Synthetic private files fixture','p_currency_code','PKR','p_operation_id',gen_random_uuid()))#>>'{}')::uuid;
  reset role;
  insert into app_private.sync_devices(business_id,id,user_id,session_id,registration_id,label)
    values (business,device,owner_id,owner_session,gen_random_uuid(),'Synthetic billing device');
  insert into app_private.sync_financial_pilot_grants(
    business_id,account_id,device_id,generation,initialization_operation_id,expires_at)
    values (business,owner_id,device,1,gen_random_uuid(),now() + interval '1 hour');
  update app_private.business_sync_state set active_device_id=device,generation=1 where business_id=business;
  perform app_private.approve_empty_sync_document_numbering(business);

  metadata := jsonb_build_object('business_id',business,'id',attachment,'entity_id',business,'entity_type','businesses',
    'actor_user_id',owner_id,'name','fixture.pdf','mime_type','application/pdf','size_bytes',9,'expected_sha256',checksum);
  ids := jsonb_build_object('p_business_id',business,'p_attachment_id',attachment);
  set local role tradebase_files_api;
  begin
    perform tradebase_api.invoke_worker_file_rpc(owner_token,'metadata_create',metadata,null,null);
    raise exception 'Unscoped writes were accepted after enrollment';
  exception when insufficient_privilege then null;
  end;
  begin
    perform tradebase_api.invoke_worker_file_rpc(owner_token,'metadata_create',metadata,device,2);
    raise exception 'Stale device generation was accepted';
  exception when insufficient_privilege then null;
  end;
  perform tradebase_api.invoke_worker_file_rpc(owner_token,'metadata_create',metadata,device,1);
  perform tradebase_api.invoke_worker_file_rpc(owner_token,'metadata_create',metadata,device,1);
  object_path := tradebase_api.invoke_worker_file_rpc(owner_token,'reserve',ids,device,1)->0->>'object_path';
  if object_path is null or (select count(*) from tradebase_api.attachment_upload_grant(owner_token,object_path,device,1)) <> 1
    or (select count(*) from tradebase_api.attachment_upload_grant(foreign_token,object_path,device,1)) <> 0
    or (select count(*) from tradebase_api.attachment_download_grant(foreign_token,business,attachment)) <> 0 then
    raise exception 'Attachment upload or download grant did not enforce scope';
  end if;
  begin
    perform tradebase_api.finalize_worker_attachment(owner_token,business,attachment,object_path,repeat('b',64),device,1);
    raise exception 'Invalid checksum was accepted';
  exception when check_violation then null;
  end;
  perform tradebase_api.finalize_worker_attachment(owner_token,business,attachment,object_path,checksum,device,1);
  perform tradebase_api.finalize_worker_attachment(owner_token,business,attachment,object_path,checksum,device,1);
  if (select count(*) from tradebase_api.attachment_upload_grant(owner_token,object_path,device,1)) <> 0 then
    raise exception 'Finalized immutable object may still upload';
  end if;
  if nullif(current_setting('tradebase.worker_claims', true), '') is not null then
    raise exception 'Attachment request claims leaked into the caller';
  end if;
  reset role;
  if not exists (select from public.attachment_metadata where id=attachment and status='client_verified')
    or exists (select from app_private.sync_command_context where business_id=business) then
    raise exception 'Finalization or transaction scope was not retained correctly';
  end if;
end;
$$;
rollback;
