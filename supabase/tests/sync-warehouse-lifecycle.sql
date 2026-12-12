-- Run against a disposable bootstrap-native database through migration 033.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values ('a3300000-0000-4000-8000-000000000001','warehouse-fixture@example.invalid');
create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
insert into auth.sessions values ('e3300000-0000-4000-8000-000000000001','a3300000-0000-4000-8000-000000000001');
insert into app_private.firebase_identities(project_id,subject,user_id)
values ('tradebase-5a52c','warehouse-owner','a3300000-0000-4000-8000-000000000001');
insert into public.businesses(id,name,owner_user_id)
values ('b3300000-0000-4000-8000-000000000001','Warehouse business','a3300000-0000-4000-8000-000000000001');
insert into public.business_members(business_id,user_id,role)
values ('b3300000-0000-4000-8000-000000000001','a3300000-0000-4000-8000-000000000001','owner');

set local role authenticated;
select set_config('request.jwt.claim.sub','a3300000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims','{"sub":"a3300000-0000-4000-8000-000000000001","role":"authenticated","session_id":"e3300000-0000-4000-8000-000000000001","is_anonymous":false}',true);

create function pg_temp.warehouse_command(b uuid,d uuid,cmd text,local_type text,op uuid,p jsonb)
returns jsonb language sql as $$
  select public.sync_post_command(b,op,cmd,p,
    jsonb_build_object('schemaVersion',1,'accountId',auth.uid(),'businessId',b,'operationId',op,
      'localCommandType',local_type,'payloadHash',repeat('e',64),'deviceId',d,'deviceGeneration',1,'bindings','[]'::jsonb));
$$;
create function pg_temp.assert_warehouse(value boolean,label text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception 'FAILED: %',label; end if; end $$;

do $test$
declare b uuid:='b3300000-0000-4000-8000-000000000001'; d uuid; registration jsonb;
  warehouse uuid; original_default uuid; profile jsonb; payload jsonb; edited jsonb; sealed jsonb;
  archive_receipt jsonb; archived_profile jsonb; catalog uuid;
  edit_id uuid:=gen_random_uuid(); archive_id uuid:=gen_random_uuid(); rejected_id uuid:=gen_random_uuid();
begin
  registration:=public.register_sync_device(b,gen_random_uuid(),'Warehouse fixture');
  d:=(registration->>'deviceId')::uuid;
  perform public.approve_sync_device_transfer(b,d,0,(registration->>'frontier')::bigint);
  sealed:=pg_temp.warehouse_command(b,d,'business_init','business.create',gen_random_uuid(),
    '{"name":"Cash","warehouse":{"name":"Main","address":"","city":"","is_default":true},"units":[],"categories":[],"profile":{"name":"Warehouse business","currency_code":"PKR"},"preferences":{"prefix":"INV","notes":"","terms":"","tax_inclusive":false},"default_tax_rate_bps":0}');
  select (identity_row->>'serverId')::uuid into original_default
    from jsonb_array_elements(sealed->'identities') identity_row where identity_row->>'role'='default_warehouse';
  warehouse:=(pg_temp.warehouse_command(b,d,'warehouse_create','warehouse.create',gen_random_uuid(),
    '{"name":"Overflow","address":"","city":"","is_default":false}')#>>'{result,id}')::uuid;
  profile:='{"name":"Overflow","address":"","city":"","is_default":false,"archived":false}';
  payload:=jsonb_build_object('entity_id',warehouse,'expected',profile,'changes','{"name":"Overflow East"}'::jsonb);
  sealed:=pg_temp.warehouse_command(b,d,'warehouse_update','warehouse.update',edit_id,payload);
  perform pg_temp.assert_warehouse(sealed#>>'{result,version}'='2' and sealed#>>'{result,name}'='Overflow East','first edit');
  profile:=profile||'{"name":"Overflow East"}'::jsonb;
  edited:=pg_temp.warehouse_command(b,d,'warehouse_update','warehouse.update',gen_random_uuid(),
    jsonb_build_object('entity_id',warehouse,'expected',profile,'changes','{"address":"6 Wharf Road","city":"Karachi"}'::jsonb));
  perform pg_temp.assert_warehouse(edited#>>'{result,version}'='3' and edited#>>'{result,address}'='6 Wharf Road','later edit');
  perform pg_temp.assert_warehouse(pg_temp.warehouse_command(b,d,'warehouse_update','warehouse.update',edit_id,payload)=sealed,'immutable update replay');
  begin
    perform pg_temp.warehouse_command(b,d,'warehouse_update','warehouse.update',rejected_id,payload);
    raise exception 'Stale profile accepted';
  exception when check_violation then
    if sqlerrm<>'Warehouse profile changed since local capture' then raise; end if;
  end;
  perform pg_temp.assert_warehouse(public.sync_command_receipt(b,rejected_id,d,1) is null,'rejection leaves no receipt');
  profile:=profile||'{"address":"6 Wharf Road","city":"Karachi"}'::jsonb;

  archive_receipt:=pg_temp.warehouse_command(b,d,'warehouse_archive','warehouse.archive',archive_id,
    jsonb_build_object('entity_id',warehouse,'expected',profile));
  perform pg_temp.assert_warehouse(archive_receipt#>>'{result,archived_at}' is not null,'archive keeps identity');
  archived_profile:=profile||'{"archived":true}'::jsonb;
  edited:=pg_temp.warehouse_command(b,d,'warehouse_restore','warehouse.restore',gen_random_uuid(),
    jsonb_build_object('entity_id',warehouse,'expected',archived_profile));
  perform pg_temp.assert_warehouse(edited#>'{result,archived_at}'='null' and edited#>>'{result,id}'=warehouse::text,'restore original identity');
  perform pg_temp.assert_warehouse(pg_temp.warehouse_command(b,d,'warehouse_archive','warehouse.archive',archive_id,
    jsonb_build_object('entity_id',warehouse,'expected',profile))=archive_receipt,'archive replay after restore');

  edited:=pg_temp.warehouse_command(b,d,'warehouse_set_default','warehouse.set-default',gen_random_uuid(),
    jsonb_build_object('entity_id',warehouse,'expected',profile,'expected_default_id',original_default));
  perform pg_temp.assert_warehouse(edited#>>'{records,1,row,value_json}'=warehouse::text and
    (select count(*) from public.warehouses w where w.business_id=b and w.archived_at is null and w.is_default)=1 and
    (select w.is_default from public.warehouses w where w.business_id=b and w.id=warehouse),'default setting and flags atomic');
  begin
    perform pg_temp.warehouse_command(b,d,'warehouse_archive','warehouse.archive',gen_random_uuid(),
      jsonb_build_object('entity_id',warehouse,'expected',profile||'{"is_default":true}'::jsonb));
    raise exception 'Default archive accepted';
  exception when check_violation then
    if sqlerrm<>'Choose another default warehouse before archiving' then raise; end if;
  end;
  begin
    perform pg_temp.warehouse_command(b,d,'warehouse_set_default','warehouse.set-default',gen_random_uuid(),
      jsonb_build_object('entity_id',original_default,'expected','{"name":"Main","address":"","city":"","is_default":false,"archived":false}'::jsonb,
        'expected_default_id',original_default));
    raise exception 'Stale default change accepted';
  exception when check_violation then
    if sqlerrm<>'Default warehouse changed since local capture' then raise; end if;
  end;

  catalog:=(pg_temp.warehouse_command(b,d,'catalog_create','catalog.create',gen_random_uuid(),
    '{"name":"Test stock","kind":"product","tracks_inventory":true}')#>>'{result,id}')::uuid;
  perform pg_temp.warehouse_command(b,d,'opening_stock','opening.post',gen_random_uuid(),
    jsonb_build_object('catalog_item_id',catalog,'warehouse_id',original_default,
      'transaction_date','2026-12-08','quantity_milli',500,'unit_cost_minor',200,'reason','Existing stock',
      'expected_movements',jsonb_build_array(jsonb_build_object('role','stock:'||catalog::text||':'||original_default::text,
        'values',jsonb_build_object('catalog_item_id',catalog,'warehouse_id',original_default,'transaction_date','2026-12-08',
          'quantity_delta_milli',500,'value_delta_minor',100)))));
  profile:='{"name":"Main","address":"","city":"","is_default":false,"archived":false}';
  edited:=pg_temp.warehouse_command(b,d,'warehouse_update','warehouse.update',gen_random_uuid(),
    jsonb_build_object('entity_id',original_default,'expected',profile,'changes','{"name":"Stockroom"}'::jsonb));
  perform pg_temp.assert_warehouse(edited#>>'{result,name}'='Stockroom','stockroom edit');
  rejected_id:=gen_random_uuid();
  begin
    perform pg_temp.warehouse_command(b,d,'warehouse_archive','warehouse.archive',rejected_id,
      jsonb_build_object('entity_id',original_default,'expected',profile||'{"name":"Stockroom"}'::jsonb));
    raise exception 'Stocked archive accepted';
  exception when check_violation then
    if sqlerrm<>'Clear stock before archiving warehouse' then raise; end if;
  end;
  perform pg_temp.assert_warehouse(public.sync_command_receipt(b,rejected_id,d,1) is null and
    (select count(*) from public.stock_movements s where s.business_id=b)=1 and
    (select s.quantity_milli=500 and s.inventory_value_minor=100 from public.stock_balances s
      where s.business_id=b and s.catalog_item_id=catalog and s.warehouse_id=original_default),
    'warehouse lifecycle preserves inventory');
end $test$;
rollback;
