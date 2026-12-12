-- Run through psql on a disposable bootstrap-native database through migration 030.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values ('a3000000-0000-4000-8000-000000000001','lookup-fixture@example.invalid');
create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
insert into auth.sessions values ('e3000000-0000-4000-8000-000000000001','a3000000-0000-4000-8000-000000000001');
insert into app_private.firebase_identities(project_id,subject,user_id)
values ('tradebase-5a52c','lookup-owner','a3000000-0000-4000-8000-000000000001');
insert into public.businesses(id,name,owner_user_id)
values ('b3000000-0000-4000-8000-000000000001','Lookup business','a3000000-0000-4000-8000-000000000001');
insert into public.business_members(business_id,user_id,role)
values ('b3000000-0000-4000-8000-000000000001','a3000000-0000-4000-8000-000000000001','owner');

set local role authenticated;
select set_config('request.jwt.claim.sub','a3000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims','{"sub":"a3000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"e3000000-0000-4000-8000-000000000001","is_anonymous":false}',true);

create function pg_temp.lookup_command(b uuid,d uuid,cmd text,local_type text,op uuid,p jsonb)
returns jsonb language sql as $$
  select public.sync_post_command(b,op,cmd,p,
    jsonb_build_object('schemaVersion',1,'accountId',auth.uid(),'businessId',b,'operationId',op,
      'localCommandType',local_type,'payloadHash',repeat('d',64),'deviceId',d,'deviceGeneration',1,'bindings','[]'::jsonb));
$$;

do $test$
declare b uuid:='b3000000-0000-4000-8000-000000000001'; d uuid; registration jsonb;
  category jsonb; unit jsonb; edited jsonb; original jsonb; payload jsonb; op uuid:=gen_random_uuid();
  conflict_op uuid:=gen_random_uuid();
begin
  registration:=public.register_sync_device(b,gen_random_uuid(),'Lookup fixture');
  d:=(registration->>'deviceId')::uuid;
  perform public.approve_sync_device_transfer(b,d,0,(registration->>'frontier')::bigint);
  category:=pg_temp.lookup_command(b,d,'category_create','category.create',gen_random_uuid(),'{"name":"Stock","kind":"product"}')->'result';
  unit:=pg_temp.lookup_command(b,d,'unit_create','unit.create',gen_random_uuid(),'{"name":"Bundle","short_name":"bdl"}')->'result';
  payload:=jsonb_build_object('entity_id',category->'id','expected','{"name":"Stock","kind":"product","archived_at":null}'::jsonb,
    'changes','{"name":"Packaged stock","kind":"product"}'::jsonb);
  original:=pg_temp.lookup_command(b,d,'category_update','category.update',op,payload);
  if original#>'{result,id}' is distinct from category->'id' or original#>>'{result,version}' is distinct from '2' or
    original#>>'{effects,0,values,name}' is distinct from 'Packaged stock' then raise exception 'Incorrect category update'; end if;

  edited:=pg_temp.lookup_command(b,d,'category_update','category.update',gen_random_uuid(),
    payload||jsonb_build_object('expected','{"name":"Packaged stock","kind":"product","archived_at":null}'::jsonb,
      'changes','{"name":"Packaged stock and services","kind":"service"}'::jsonb));
  if edited#>'{result,id}' is distinct from category->'id' or edited#>>'{result,version}' is distinct from '3' or
    edited#>>'{result,kind}' is distinct from 'service' then raise exception 'Incorrect second category update'; end if;
  if pg_temp.lookup_command(b,d,'category_update','category.update',op,payload) is distinct from original then
    raise exception 'Earlier category receipt changed after subsequent update';
  end if;

  begin
    perform pg_temp.lookup_command(b,d,'category_update','category.update',conflict_op,payload);
    raise exception 'A stale before-image was accepted';
  exception when check_violation then
    if sqlerrm<>'Lookup record changed since local capture' then raise; end if;
  end;
  if public.sync_command_receipt(b,conflict_op,d,1) is not null or
    (select name from public.categories where business_id=b and id=(category->>'id')::uuid) is distinct from 'Packaged stock and services' then
    raise exception 'Rejected lookup edit altered durable state';
  end if;

  edited:=pg_temp.lookup_command(b,d,'unit_update','unit.update',gen_random_uuid(),
    jsonb_build_object('entity_id',unit->'id','expected','{"name":"Bundle","short_name":"bdl","archived_at":null}'::jsonb,
      'changes','{"name":"Carton","short_name":"ctn"}'::jsonb));
  if edited#>'{result,id}' is distinct from unit->'id' or edited#>>'{result,version}' is distinct from '2' or
    edited#>>'{records,0,row,short_name}' is distinct from 'ctn' then raise exception 'Incorrect unit update'; end if;
end $test$;
rollback;
