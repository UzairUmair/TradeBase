-- Run through psql on a disposable bootstrap-native database through migration 031.
\set ON_ERROR_STOP on
begin;

insert into auth.users(id,email) values ('a3100000-0000-4000-8000-000000000001','catalog-fixture@example.invalid');
create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
insert into auth.sessions values ('e3100000-0000-4000-8000-000000000001','a3100000-0000-4000-8000-000000000001');
insert into app_private.firebase_identities(project_id,subject,user_id)
values ('tradebase-5a52c','catalog-owner','a3100000-0000-4000-8000-000000000001');
insert into public.businesses(id,name,owner_user_id)
values ('b3100000-0000-4000-8000-000000000001','Catalog business','a3100000-0000-4000-8000-000000000001');
insert into public.business_members(business_id,user_id,role)
values ('b3100000-0000-4000-8000-000000000001','a3100000-0000-4000-8000-000000000001','owner');

set local role authenticated;
select set_config('request.jwt.claim.sub','a3100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims','{"sub":"a3100000-0000-4000-8000-000000000001","role":"authenticated","session_id":"e3100000-0000-4000-8000-000000000001","is_anonymous":false}',true);

create function pg_temp.catalog_command(b uuid,d uuid,cmd text,local_type text,op uuid,p jsonb)
returns jsonb language sql as $$
  select public.sync_post_command(b,op,cmd,p,
    jsonb_build_object('schemaVersion',1,'accountId',auth.uid(),'businessId',b,'operationId',op,
      'localCommandType',local_type,'payloadHash',repeat('e',64),'deviceId',d,'deviceGeneration',1,'bindings','[]'::jsonb));
$$;

do $test$
declare b uuid:='b3100000-0000-4000-8000-000000000001'; d uuid; registration jsonb;
  product jsonb; service jsonb; unit jsonb; category jsonb; original jsonb; payload jsonb; before_profile jsonb;
  revision uuid:=gen_random_uuid(); rejected uuid:=gen_random_uuid();
begin
  registration:=public.register_sync_device(b,gen_random_uuid(),'Catalog profile fixture');
  d:=(registration->>'deviceId')::uuid;
  perform public.approve_sync_device_transfer(b,d,0,(registration->>'frontier')::bigint);
  unit:=pg_temp.catalog_command(b,d,'unit_create','unit.create',gen_random_uuid(),'{"name":"Bundle","short_name":"bdl"}')->'result';
  category:=pg_temp.catalog_command(b,d,'category_create','category.create',gen_random_uuid(),'{"name":"Stock","kind":"product"}')->'result';
  product:=pg_temp.catalog_command(b,d,'catalog_create','catalog.create',gen_random_uuid(),
    jsonb_build_object('name','Original product','sku','CAT-PROD','kind','product','unit_id',unit->'id'));
  before_profile:=product#>'{effects,0,values}';
  payload:=jsonb_build_object('entity_id',product#>'{result,id}','expected',before_profile,
    'changes',jsonb_build_object('name','Renamed product','purchase_price_minor',141,'retail_price_minor',249,
      'tax_rate_bps',1250,'category_id',category->'id'));
  original:=pg_temp.catalog_command(b,d,'catalog_update','catalog.update',revision,payload);
  if original#>'{result,id}' is distinct from product#>'{result,id}' or original#>>'{result,version}' is distinct from '2'
    or original#>'{effects,0,values}' is distinct from before_profile||(payload->'changes')
    or original#>'{records,0,row}' is distinct from original->'result' then raise exception 'Incorrect catalog update receipt'; end if;

  product:=pg_temp.catalog_command(b,d,'catalog_update','catalog.update',gen_random_uuid(),
    payload||jsonb_build_object('expected',original#>'{effects,0,values}','changes','{"description":"second update"}'::jsonb));
  if product#>>'{result,version}' is distinct from '3' or product#>>'{result,description}' is distinct from 'second update' then
    raise exception 'Second catalog edit did not accept exact prior profile at its current server version';
  end if;
  if pg_temp.catalog_command(b,d,'catalog_update','catalog.update',revision,payload) is distinct from original then
    raise exception 'Earlier catalog receipt changed after a later update';
  end if;

  begin
    perform pg_temp.catalog_command(b,d,'catalog_update','catalog.update',rejected,payload);
    raise exception 'A stale catalog before-image was accepted';
  exception when check_violation then
    if sqlerrm<>'Catalog profile changed since local capture' then raise; end if;
  end;
  if public.sync_command_receipt(b,rejected,d,1) is not null or (select description from public.catalog_items
    where business_id=b and id=(product#>>'{result,id}')::uuid) is distinct from 'second update' then
    raise exception 'Rejected catalog edit changed durable state';
  end if;

  service:=pg_temp.catalog_command(b,d,'catalog_create','catalog.create',gen_random_uuid(),
    jsonb_build_object('name','Original service','sku','CAT-SERV','kind','service','unit_id',unit->'id'));
  service:=pg_temp.catalog_command(b,d,'catalog_update','catalog.update',gen_random_uuid(),
    jsonb_build_object('entity_id',service#>'{result,id}','expected',service#>'{effects,0,values}',
      'changes','{"retail_price_minor":560}'::jsonb));
  if service#>>'{result,kind}' is distinct from 'service' or service#>>'{result,retail_price_minor}' is distinct from '560' then
    raise exception 'Service edit did not preserve mapped service profile';
  end if;
  if exists(select 1 from public.journal_entries where business_id=b) or
    exists(select 1 from public.stock_movements where business_id=b) then raise exception 'Profile editing created financial effects'; end if;
end $test$;
rollback;
