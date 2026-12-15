\set ON_ERROR_STOP on
begin;
create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
insert into auth.users(id,email) values ('a4300000-0000-4000-8000-000000000001','pilot-fixture@example.invalid');
insert into auth.sessions(id,user_id) values ('e4300000-0000-4000-8000-000000000001','a4300000-0000-4000-8000-000000000001');
insert into app_private.firebase_identities(project_id,subject,user_id)
values ('tradebase-5a52c','pilot-fixture','a4300000-0000-4000-8000-000000000001');
insert into public.businesses(id,name,owner_user_id) values
 ('b4300000-0000-4000-8000-000000000001','Pilot fixture','a4300000-0000-4000-8000-000000000001'),
 ('b4300000-0000-4000-8000-000000000002','Outside pilot','a4300000-0000-4000-8000-000000000001');
insert into public.business_members(business_id,user_id,role)
select id,owner_user_id,'owner' from public.businesses where id in
 ('b4300000-0000-4000-8000-000000000001','b4300000-0000-4000-8000-000000000002');
select set_config('request.jwt.claim.sub','a4300000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims','{"sub":"a4300000-0000-4000-8000-000000000001","role":"authenticated","session_id":"e4300000-0000-4000-8000-000000000001","is_anonymous":false}',true);
create temp table pilot_fixture(b uuid primary key,d uuid,frontier bigint,init uuid) on commit drop;
grant select,insert on pilot_fixture to authenticated;
set local role authenticated;
insert into pilot_fixture
select b,(registration->>'deviceId')::uuid,(registration->>'frontier')::bigint,gen_random_uuid()
from unnest(array['b4300000-0000-4000-8000-000000000001','b4300000-0000-4000-8000-000000000002']::uuid[]) b
cross join lateral public.register_sync_device(b,gen_random_uuid(),'Pilot SQL fixture') registration;
do $test$
declare x record;
begin
  for x in select * from pilot_fixture loop
    begin
      perform public.approve_sync_device_transfer(x.b,x.d,0,x.frontier);
      raise exception 'Unapproved device activation accepted';
    exception when insufficient_privilege then null; end;
  end loop;
  if has_table_privilege('authenticated','app_private.sync_financial_pilot_grants','insert,update,select')
    or has_function_privilege('service_role','app_private.sync_financial_pilot_active(uuid,uuid,bigint,uuid)','execute') then
    raise exception 'Private pilot grants exposed';
  end if;
end $test$;
reset role;
insert into app_private.sync_financial_pilot_grants(business_id,account_id,device_id,generation,initialization_operation_id,expires_at)
select b,auth.uid(),d,1,init,clock_timestamp()+interval '2 hours' from pilot_fixture where b='b4300000-0000-4000-8000-000000000001';
set local role authenticated;
do $test$
declare x record;
begin
  select * into strict x from pilot_fixture where b='b4300000-0000-4000-8000-000000000001';
  begin
    perform public.post_command(x.b,gen_random_uuid(),'setup','{"name":"Unexpected prior account"}');
    begin
      perform public.approve_sync_device_transfer(x.b,x.d,0,
        ((public.register_sync_device(x.b,gen_random_uuid(),'Baseline check'))->>'frontier')::bigint);
      raise exception 'Device activated after baseline changed';
    exception when insufficient_privilege then
      raise check_violation using message='Discard only the synthetic contamination';
    end;
  exception when check_violation then
    if sqlerrm<>'Discard only the synthetic contamination' then raise; end if;
  end;
end $test$;
select public.approve_sync_device_transfer(b,d,0,frontier) from pilot_fixture where b='b4300000-0000-4000-8000-000000000001';
reset role;
select app_private.approve_empty_sync_document_numbering(b) from pilot_fixture where b='b4300000-0000-4000-8000-000000000001';
create function pg_temp.pilot_command(b uuid,d uuid,op uuid,cmd text,local_type text,p jsonb)
returns jsonb language sql as $$
  select public.sync_post_command(b,op,cmd,p,jsonb_build_object('schemaVersion',1,'accountId',auth.uid(),
    'businessId',b,'operationId',op,'localCommandType',local_type,'deviceId',d,'deviceGeneration',1,'bindings','[]'::jsonb,'payloadHash',repeat('a',64)))
$$;
set local role authenticated;
do $test$
declare x record; p jsonb; receipt jsonb; op uuid:=gen_random_uuid();
begin
  select * into strict x from pilot_fixture where b='b4300000-0000-4000-8000-000000000001';
  if public.sync_pilot_eligibility_v1(x.b,x.d,1)->'eligible' is distinct from 'true'::jsonb then raise exception 'Approved pilot unavailable'; end if;
  begin
    perform public.reserve_sync_document_numbers_v1(x.b,x.d,1,gen_random_uuid(),'invoice',64);
    raise exception 'Ranges issued before confirmed initialization';
  exception when object_not_in_prerequisite_state then null; end;
  p:='{"name":"Cash","warehouse":{"name":"Main","address":"","city":"","is_default":true},"units":[],"categories":[],"profile":{"name":"Pilot fixture","currency_code":"PKR"},"preferences":{"prefix":"INV","notes":"","terms":"","tax_inclusive":false},"default_tax_rate_bps":0}';
  begin
    perform pg_temp.pilot_command(x.b,x.d,gen_random_uuid(),'business_init','business.create',p);
    raise exception 'Unbound initialization accepted';
  exception when insufficient_privilege then null; end;
  receipt:=pg_temp.pilot_command(x.b,x.d,x.init,'business_init','business.create',p);
  if receipt is distinct from public.sync_command_receipt(x.b,x.init,x.d,1) then raise exception 'Pilot initialization receipt changed'; end if;
  perform public.reserve_sync_document_numbers_v1(x.b,x.d,1,gen_random_uuid(),'invoice',64);
  begin
    perform pg_temp.pilot_command(x.b,x.d,op,'customer_create','customer.create','{"name":"Synthetic customer","code":"CUS-00001"}');
    raise exception 'Financial pilot posting allowed without both ranges';
  exception when insufficient_privilege then null; end;
  perform public.reserve_sync_document_numbers_v1(x.b,x.d,1,gen_random_uuid(),'purchase',64);
  perform pg_temp.pilot_command(x.b,x.d,op,'customer_create','customer.create','{"name":"Synthetic customer","code":"CUS-00001"}');
  begin
    perform pg_temp.pilot_command(x.b,x.d,gen_random_uuid(),'refund','refund.post','{}');
    raise exception 'Excluded pilot command accepted';
  exception when insufficient_privilege then null; end;
end $test$;
reset role;
update app_private.sync_financial_pilot_grants set revoked_at=clock_timestamp();
set local role authenticated;
do $test$
declare x record;
begin
  select * into strict x from pilot_fixture where b='b4300000-0000-4000-8000-000000000001';
  begin
    perform public.sync_command_receipt(x.b,x.init,x.d,1);
    raise exception 'Revoked pilot read accepted';
  exception when insufficient_privilege then null; end;
end $test$;
rollback;
