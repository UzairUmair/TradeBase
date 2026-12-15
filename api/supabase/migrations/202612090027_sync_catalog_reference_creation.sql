-- Provision catalog lookups before dependent products and contacts can post.
begin;
do $migration$
declare executor text;
  allowlist_anchor constant text:=$old$'warehouse_create','catalog_variant_create','purchase'$old$;
  type_anchor constant text:=$old$when 'catalog_variant_create' then 'product_variant.create'$old$;
  master_anchor constant text:=$old$elsif cmd='catalog_variant_create' then
    perform app_private.financial_keys(p,$old$;
  collect_anchor constant text:=$old$if cmd='warehouse_create' then
    collected:=jsonb_build_object($old$;
begin
  executor:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if exists(select 1 from unnest(array[allowlist_anchor,type_anchor,master_anchor,collect_anchor]) anchor
    where position(anchor in executor)=0 or position(anchor in substring(executor from position(anchor in executor)+length(anchor)))>0) then
    raise exception 'Expected reviewed catalog and warehouse synchronization dispatch';
  end if;
  executor:=replace(executor,allowlist_anchor,$new$'warehouse_create','catalog_variant_create','category_create','unit_create','purchase'$new$);
  executor:=replace(executor,type_anchor,type_anchor||$new$ when 'category_create' then 'category.create' when 'unit_create' then 'unit.create'$new$);
  executor:=replace(executor,master_anchor,$new$elsif cmd in ('category_create','unit_create') then
    table_name:=case cmd when 'category_create' then 'categories' else 'units' end;
    result:=public.create_master_idempotent(b,op,table_name,gen_random_uuid(),p);
  $new$||master_anchor);
  executor:=replace(executor,collect_anchor,$new$if cmd in ('category_create','unit_create') then
    collected:=jsonb_build_object(
      'identities',(collected->'identities')||jsonb_build_array(app_private.sync_identity('entity',
        case cmd when 'category_create' then 'category' else 'unit' end,(result->>'id')::uuid)),
      'effects',jsonb_build_array(app_private.sync_effect('entity',app_private.sync_values(result))),
      'records',jsonb_build_array(jsonb_build_object('table',table_name,'row',result)));
  elsif cmd='warehouse_create' then
    collected:=jsonb_build_object($new$);
  execute executor;
end $migration$;
commit;
