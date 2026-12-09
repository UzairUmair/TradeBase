-- Run on disposable PostgreSQL. The private functions are exercised as the
-- database owner with synthetic session claims and checked for client grants.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values ('a3700000-0000-4000-8000-000000000001','numbering-fixture@example.invalid');
create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
insert into auth.sessions values ('e3700000-0000-4000-8000-000000000001','a3700000-0000-4000-8000-000000000001');
insert into app_private.firebase_identities(project_id,subject,user_id)
values ('tradebase-5a52c','numbering-owner','a3700000-0000-4000-8000-000000000001');
insert into public.businesses(id,name,owner_user_id) values
  ('b3700000-0000-4000-8000-000000000001','Numbering fixture','a3700000-0000-4000-8000-000000000001'),
  ('b3700000-0000-4000-8000-000000000002','Independent fixture','a3700000-0000-4000-8000-000000000001');
insert into public.business_members(business_id,user_id,role) values
  ('b3700000-0000-4000-8000-000000000001','a3700000-0000-4000-8000-000000000001','owner'),
  ('b3700000-0000-4000-8000-000000000002','a3700000-0000-4000-8000-000000000001','owner');

select set_config('request.jwt.claim.sub','a3700000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims','{"sub":"a3700000-0000-4000-8000-000000000001","role":"authenticated","session_id":"e3700000-0000-4000-8000-000000000001","is_anonymous":false}',true);

do $test$
declare b uuid:='b3700000-0000-4000-8000-000000000001'; other uuid:='b3700000-0000-4000-8000-000000000002';
  d uuid; other_device uuid; replacement uuid; request uuid:=gen_random_uuid(); reserved jsonb; second jsonb; reg jsonb;
begin
  if has_function_privilege('authenticated','app_private.reserve_sync_document_numbers(uuid,uuid,bigint,uuid,text,integer,bigint)','execute')
    or has_table_privilege('authenticated','app_private.sync_document_number_reservations','select') then
    raise exception 'Reservation primitives exposed to a client role';
  end if;
  insert into public.business_settings(business_id,key,value_json)
    values (b,'invoice_preferences','{"prefix":"PUR","notes":"","terms":"","tax_inclusive":false}');
  if app_private.financial_next_number(b,'purchase')<>'PUR-000001' then raise exception 'Legacy sequence changed before reservation'; end if;
  reg:=public.register_sync_device(b,gen_random_uuid(),'Numbering fixture');
  d:=(reg->>'deviceId')::uuid;
  perform public.approve_sync_device_transfer(b,d,0,(reg->>'frontier')::bigint);
  reserved:=app_private.reserve_sync_document_numbers(b,d,1,request,'invoice',60,40);
  if (reserved->>'firstNumber',reserved->>'nextUnreserved',reserved->>'prefix') is distinct from ('40','100','PUR') then
    raise exception 'Unexpected first allocation: %',reserved;
  end if;
  if app_private.reserve_sync_document_numbers(b,d,1,request,'invoice',60,40) is distinct from reserved then
    raise exception 'Lost response or retry changed reservation';
  end if;
  begin
    perform app_private.reserve_sync_document_numbers(b,d,1,request,'purchase',60,40);
    raise exception 'Conflicting reservation replay accepted';
  exception when invalid_parameter_value then null; end;
  if app_private.financial_next_number(b,'purchase')<>'PUR-000100'
    or app_private.financial_next_number(b,'invoice')<>'PUR-000101' then
    raise exception 'Legacy cloud numbers overlapped a reservation or shared prefix';
  end if;
  second:=app_private.reserve_sync_document_numbers(b,d,1,gen_random_uuid(),'purchase',10,1);
  if (second->>'firstNumber',second->>'nextUnreserved') is distinct from ('102','112') then
    raise exception 'Second allocation overlapped an issued number';
  end if;

  reg:=public.register_sync_device(other,gen_random_uuid(),'Independent business');
  other_device:=(reg->>'deviceId')::uuid;
  perform public.approve_sync_device_transfer(other,other_device,0,(reg->>'frontier')::bigint);
  begin
    perform app_private.reserve_sync_document_numbers(other,d,1,gen_random_uuid(),'invoice',60,1);
    raise exception 'Cross-business reservation accepted';
  exception when insufficient_privilege then null; end;
  second:=app_private.reserve_sync_document_numbers(other,other_device,1,request,'invoice',60,1);
  if second->>'firstNumber'<>'1' then raise exception 'Unrelated business affected the reservation'; end if;
  begin
    perform app_private.reserve_sync_document_numbers(other,other_device,1,gen_random_uuid(),'invoice',60,9007199254740990);
    raise exception 'Exhausted reservation accepted';
  exception when object_not_in_prerequisite_state then null; end;

  reg:=public.register_sync_device(b,gen_random_uuid(),'Replacement device');
  replacement:=(reg->>'deviceId')::uuid;
  perform public.approve_sync_device_transfer(b,replacement,1,(reg->>'frontier')::bigint,'CONFIRM LOST DEVICE '||d::text||' GENERATION 1');
  begin
    perform app_private.reserve_sync_document_numbers(b,d,1,request,'invoice',60,40);
    raise exception 'Stale device reservation replay accepted';
  exception when insufficient_privilege then null; end;
  second:=app_private.reserve_sync_document_numbers(b,replacement,2,gen_random_uuid(),'invoice',60,1);
  if (second->>'firstNumber',second->>'generation') is distinct from ('112','2') then
    raise exception 'Replacement device reused a lost range';
  end if;
end $test$;
rollback;
