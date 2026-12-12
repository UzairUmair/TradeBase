begin;

create function app_private.sync_update_catalog_profile(b uuid,p jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare entity uuid; previous public.catalog_items%rowtype; updated jsonb; next_profile jsonb;
begin
  perform app_private.financial_keys(p,array['entity_id','expected','changes']);
  perform app_private.financial_keys(p->'changes',array[
    'name','sku','barcode','description','purchase_price_minor','retail_price_minor',
    'wholesale_price_minor','minimum_price_minor','tax_rate_bps','low_stock_milli','category_id','unit_id'
  ]);
  entity:=(p->>'entity_id')::uuid;
  select * into previous from public.catalog_items c where c.business_id=b and c.id=entity for update;
  if not found or previous.archived_at is not null then
    raise exception 'Active catalog record required' using errcode='23514';
  end if;
  if previous.image_uri is not null then
    raise exception 'Catalog images require attachment synchronization' using errcode='23514';
  end if;
  if app_private.sync_values(to_jsonb(previous)) is distinct from p->'expected' then
    raise exception 'Catalog profile changed since local capture' using errcode='23514';
  end if;
  next_profile:=(p->'expected')||(p->'changes');
  if not exists(select 1 from public.units u where u.business_id=b and u.id=(next_profile->>'unit_id')::uuid
    and u.archived_at is null) then
    raise exception 'Active unit required' using errcode='23514';
  end if;
  if next_profile->>'category_id' is not null and not exists(select 1 from public.categories c
    where c.business_id=b and c.id=(next_profile->>'category_id')::uuid and c.kind=previous.kind and c.archived_at is null) then
    raise exception 'Active catalog category required' using errcode='23514';
  end if;
  -- Financial posting may advance the server version differently from SQLite.
  -- The full captured profile is the condition. The locked server version
  -- still applies the existing optimistic-master update guard.
  updated:=public.update_master(b,'catalog_items',entity,previous.version,p->'changes');
  if updated->>'id' is distinct from previous.id::text or updated->>'business_id' is distinct from b::text or
    (updated->>'version')::bigint is distinct from previous.version+1 or
    app_private.sync_values(updated) is distinct from next_profile then
    raise exception 'Catalog update did not produce the expected profile' using errcode='23514';
  end if;
  return updated;
end $$;
revoke all on function app_private.sync_update_catalog_profile(uuid,jsonb) from public,anon,authenticated,service_role;

do $migration$
declare executor text;
  allowlist constant text:=$old$if cmd not in ('business_init',$old$;
  types constant text:=$old$when 'customer_update' then 'customer.update'$old$;
  entry constant text:=$old$elsif cmd in ('customer_update','supplier_update') then$old$;
  collector constant text:=$old$collected:=app_private.sync_collect_prepared(b,op,cmd,result,env->'bindings');$old$;
begin
  executor:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if exists(select 1 from unnest(array[allowlist,types,entry,collector]) anchor
    where position(anchor in executor)=0 or position(anchor in substring(executor from position(anchor in executor)+length(anchor)))>0) then
    raise exception 'Expected reviewed synchronization executor with party update support';
  end if;
  executor:=replace(executor,allowlist,allowlist||$new$'catalog_update',$new$);
  executor:=replace(executor,types,types||$new$ when 'catalog_update' then 'catalog.update'$new$);
  executor:=replace(executor,entry,$new$elsif cmd='catalog_update' then
    result:=app_private.sync_update_catalog_profile(b,p);
  $new$||entry);
  executor:=replace(executor,collector,collector||$new$
  if cmd='catalog_update' then
    collected:=jsonb_build_object(
      'identities',(collected->'identities')||jsonb_build_array(app_private.sync_identity('entity','catalog_item',(result->>'id')::uuid)),
      'effects',jsonb_build_array(app_private.sync_effect('entity',app_private.sync_values(result))),
      'records',jsonb_build_array(jsonb_build_object('table','catalog_items','row',result)));
  end if;$new$);
  execute executor;
end $migration$;
commit;
