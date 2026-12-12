-- Run with psql on a disposable native database through migration 034.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values ('a3400000-0000-4000-8000-000000000001','catalog-lifecycle@example.invalid');
create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
insert into auth.sessions values ('e3400000-0000-4000-8000-000000000001','a3400000-0000-4000-8000-000000000001');
insert into app_private.firebase_identities(project_id,subject,user_id)
values ('tradebase-5a52c','catalog-lifecycle-owner','a3400000-0000-4000-8000-000000000001');
insert into public.businesses(id,name,owner_user_id)
values ('b3400000-0000-4000-8000-000000000001','Catalog lifecycle business','a3400000-0000-4000-8000-000000000001');
insert into public.business_members(business_id,user_id,role)
values ('b3400000-0000-4000-8000-000000000001','a3400000-0000-4000-8000-000000000001','owner');

set local role authenticated;
select set_config('request.jwt.claim.sub','a3400000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims','{"sub":"a3400000-0000-4000-8000-000000000001","role":"authenticated","session_id":"e3400000-0000-4000-8000-000000000001","is_anonymous":false}',true);

create function pg_temp.lifecycle_command(b uuid,d uuid,cmd text,local_type text,op uuid,p jsonb)
returns jsonb language sql as $$
  select public.sync_post_command(b,op,cmd,p,
    jsonb_build_object('schemaVersion',1,'accountId',auth.uid(),'businessId',b,'operationId',op,
      'localCommandType',local_type,'payloadHash',repeat('e',64),'deviceId',d,'deviceGeneration',1,'bindings','[]'::jsonb));
$$;

do $test$
declare b uuid:='b3400000-0000-4000-8000-000000000001'; d uuid; registration jsonb;
  unit_id jsonb; category jsonb; catalog jsonb; parent jsonb; variant jsonb; init jsonb; warehouse_id jsonb;
  category_payload jsonb; catalog_payload jsonb; variant_payload jsonb; variant_profile jsonb; entity_id uuid;
  catalog_archive jsonb; category_archive jsonb; restored jsonb; moves jsonb; stock_payload jsonb; journal_count bigint;
  category_op uuid:=gen_random_uuid(); catalog_op uuid:=gen_random_uuid(); rejected uuid:=gen_random_uuid();
begin
  registration:=public.register_sync_device(b,gen_random_uuid(),'Catalog lifecycle fixture');
  d:=(registration->>'deviceId')::uuid;
  perform public.approve_sync_device_transfer(b,d,0,(registration->>'frontier')::bigint);
  init:=pg_temp.lifecycle_command(b,d,'business_init','business.create',gen_random_uuid(),
    '{"name":"Cash","warehouse":{"name":"Main","address":"","city":"","is_default":true},"units":[{"name":"Bundle","short_name":"bdl"}],"categories":[{"name":"Stock","kind":"product"},{"name":"Services","kind":"service"}],"profile":{"name":"Catalog lifecycle business","currency_code":"PKR"},"preferences":{"prefix":"INV","notes":"","terms":"","tax_inclusive":false},"default_tax_rate_bps":0}');
  select i->'serverId' into unit_id from jsonb_array_elements(init->'identities') i where i->>'role'='unit:bdl';
  select i->'serverId' into warehouse_id from jsonb_array_elements(init->'identities') i where i->>'role'='default_warehouse';
  category:=pg_temp.lifecycle_command(b,d,'category_create','category.create',gen_random_uuid(),'{"name":"Consulting","kind":"service"}');
  catalog:=pg_temp.lifecycle_command(b,d,'catalog_create','catalog.create',gen_random_uuid(),
    jsonb_build_object('name','Consultation','sku','S-1','kind','service','unit_id',unit_id,'category_id',category#>'{result,id}','retail_price_minor',181));
  category_payload:=jsonb_build_object('entity_id',category#>'{result,id}','expected',(category#>'{effects,0,values}')-'archived_at');
  catalog_payload:=jsonb_build_object('entity_id',catalog#>'{result,id}','expected',(catalog#>'{effects,0,values}')-'archived_at');
  begin
    perform pg_temp.lifecycle_command(b,d,'category_archive','category.archive',rejected,category_payload);
    raise exception 'Referenced active category was archived';
  exception when check_violation then
    if sqlerrm<>'Reassign active records before archiving this category' then raise; end if;
  end;
  if public.sync_command_receipt(b,rejected,d,1) is not null then raise exception 'Rejected category operation received a receipt'; end if;

  catalog_archive:=pg_temp.lifecycle_command(b,d,'catalog_archive','catalog.archive',catalog_op,catalog_payload);
  category_archive:=pg_temp.lifecycle_command(b,d,'category_archive','category.archive',category_op,category_payload);
  if catalog_archive#>>'{result,archived_at}' is null or category_archive#>>'{result,archived_at}' is null or
    catalog_archive#>'{effects,0,values,archived}' is distinct from 'true'::jsonb then
    raise exception 'Lifecycle receipt did not preserve archived state';
  end if;
  begin
    perform pg_temp.lifecycle_command(b,d,'catalog_restore','catalog.restore',gen_random_uuid(),catalog_payload);
    raise exception 'Item was restored before its category';
  exception when check_violation then
    if sqlerrm<>'Restore the matching category before restoring this item' then raise; end if;
  end;
  perform pg_temp.lifecycle_command(b,d,'category_restore','category.restore',gen_random_uuid(),category_payload);
  restored:=pg_temp.lifecycle_command(b,d,'catalog_restore','catalog.restore',gen_random_uuid(),catalog_payload);
  if restored#>'{result,id}' is distinct from catalog#>'{result,id}' or
    restored#>>'{result,archived_at}' is not null or restored#>>'{result,retail_price_minor}' is distinct from '181' or
    restored#>>'{result,version}' is distinct from '3' then raise exception 'Catalog restore did not preserve identity and profile'; end if;
  if pg_temp.lifecycle_command(b,d,'catalog_archive','catalog.archive',catalog_op,catalog_payload) is distinct from catalog_archive
    or pg_temp.lifecycle_command(b,d,'category_archive','category.archive',category_op,category_payload) is distinct from category_archive then
    raise exception 'Older lifecycle receipts changed after restoration';
  end if;
  entity_id:=(catalog#>>'{result,id}')::uuid;
  if exists(select 1 from public.catalog_items c where c.business_id=b and c.id=entity_id and c.archived_at is not null) then
    raise exception 'Replayed archive changed the restored state';
  end if;

  parent:=pg_temp.lifecycle_command(b,d,'catalog_create','catalog.create',gen_random_uuid(),
    jsonb_build_object('name','Parent','sku','P-1','kind','product','unit_id',unit_id));
  variant:=pg_temp.lifecycle_command(b,d,'catalog_variant_create','product_variant.create',gen_random_uuid(),
    jsonb_build_object('catalog',jsonb_build_object('name','Parent variant','sku','V-1','kind','product','unit_id',unit_id),
      'parent_catalog_item_id',parent#>'{result,id}','label','Variant'));
  entity_id:=(variant#>>'{result,catalog,id}')::uuid;
  select x->'values' into variant_profile from jsonb_array_elements(variant->'effects') x where x->>'role'='entity';
  variant_payload:=jsonb_build_object('entity_id',entity_id,'expected',variant_profile-'archived_at');
  moves:=jsonb_build_array(jsonb_build_object('role','stock:'||entity_id::text||':'||(warehouse_id#>>'{}'),'values',
    jsonb_build_object('catalog_item_id',entity_id,'warehouse_id',warehouse_id,'transaction_date','2026-12-04','quantity_delta_milli',1000,'value_delta_minor',125)));
  stock_payload:=jsonb_build_object('catalog_item_id',entity_id,'warehouse_id',warehouse_id,'transaction_date','2026-12-04',
    'quantity_milli',1000,'unit_cost_minor',125,'reason','Opening inventory','expected_movements',moves);
  perform pg_temp.lifecycle_command(b,d,'opening_stock','opening.post',gen_random_uuid(),stock_payload);
  select count(*) into journal_count from public.journal_entries j where j.business_id=b;
  begin
    perform pg_temp.lifecycle_command(b,d,'catalog_archive','catalog.archive',gen_random_uuid(),variant_payload);
    raise exception 'A stocked variant was archived';
  exception when check_violation then
    if sqlerrm<>'Reconcile all stock and inventory value before archiving' then raise; end if;
  end;
  if (select quantity_milli from public.stock_balances s where s.business_id=b and s.catalog_item_id=entity_id) is distinct from 1000::bigint
    or (select inventory_value_minor from public.stock_balances s where s.business_id=b and s.catalog_item_id=entity_id) is distinct from 125::bigint
    or (select count(*) from public.journal_entries j where j.business_id=b) is distinct from journal_count
    or not exists(select 1 from public.catalog_variant_links l where l.business_id=b and l.child_catalog_item_id=entity_id) then
    raise exception 'Rejected lifecycle change altered stock, journals, or variant links';
  end if;
end $test$;
rollback;
