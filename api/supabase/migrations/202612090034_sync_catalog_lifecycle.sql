begin;

create function app_private.sync_change_catalog_lifecycle(b uuid,cmd text,p jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare table_name text; catalog boolean; entity uuid; version_before bigint;
  archived boolean; previous jsonb; updated jsonb;
begin
  if cmd not in ('category_archive','category_restore','catalog_archive','catalog_restore') then
    raise exception 'Unsupported catalog lifecycle command' using errcode='22023';
  end if;
  catalog:=cmd in ('catalog_archive','catalog_restore');
  table_name:=case when catalog then 'catalog_items' else 'categories' end;
  archived:=cmd in ('category_archive','catalog_archive');
  perform app_private.financial_keys(p,array['entity_id','expected']);
  entity:=(p->>'entity_id')::uuid;
  execute format('select to_jsonb(x) from public.%I x where x.business_id=$1 and x.id=$2 for update',table_name)
    into previous using b,entity;
  if previous is null or (previous->>'archived_at' is not null)=archived or
    (app_private.sync_values(previous)-'archived_at') is distinct from p->'expected' then
    raise exception 'Catalog lifecycle changed since local capture' using errcode='23514';
  end if;
  version_before:=(previous->>'version')::bigint;
  if catalog then
    if previous->>'image_uri' is not null then
      raise exception 'Catalog images require attachment synchronization' using errcode='23514';
    end if;
    if archived and exists (
      select 1 from public.stock_movements s where s.business_id=b and s.catalog_item_id=entity
      group by s.warehouse_id having sum(s.quantity_delta_milli)<>0 or sum(s.value_delta_minor)<>0) then
      raise exception 'Reconcile all stock and inventory value before archiving' using errcode='23514';
    end if;
    if archived and exists (
      select 1 from public.financial_drafts d where d.business_id=b and d.state='draft'
        and d.payload->'items' @> jsonb_build_array(jsonb_build_object('catalog_item_id',entity))) then
      raise exception 'Resolve draft documents and active quotations before archiving' using errcode='23514';
    end if;
    if not archived and previous->>'category_id' is not null and not exists (
      select 1 from public.categories c where c.business_id=b and c.id=(previous->>'category_id')::uuid
        and c.kind=previous->>'kind' and c.archived_at is null) then
      raise exception 'Restore the matching category before restoring this item' using errcode='23514';
    end if;
    perform public.set_master_archived(b,table_name,entity,archived,version_before,
      case when archived then 'Archived in TradeBase' else 'Restored in TradeBase' end);
    select to_jsonb(c) into updated from public.catalog_items c where c.business_id=b and c.id=entity;
  else
    if archived and (exists(select 1 from public.catalog_items c where c.business_id=b and c.category_id=entity and c.archived_at is null)
      or exists(select 1 from public.customers c where c.business_id=b and c.category_id=entity and c.archived_at is null)
      or exists(select 1 from public.suppliers s where s.business_id=b and s.category_id=entity and s.archived_at is null)) then
      raise exception 'Reassign active records before archiving this category' using errcode='23514';
    end if;
    updated:=public.update_master(b,table_name,entity,version_before,
      jsonb_build_object('archived_at',case when archived then clock_timestamp() end));
  end if;
  if updated->>'id' is distinct from entity::text or updated->>'business_id' is distinct from b::text or
    (updated->>'version')::bigint is distinct from version_before+1 or
    (updated->>'archived_at' is not null) is distinct from archived or
    (app_private.sync_values(updated)-'archived_at') is distinct from p->'expected' then
    raise exception 'Catalog lifecycle did not produce the expected state' using errcode='23514';
  end if;
  return updated;
end $$;
revoke all on function app_private.sync_change_catalog_lifecycle(uuid,text,jsonb) from public,anon,authenticated,service_role;

do $migration$
declare executor text;
  allowlist constant text:=$old$if cmd not in ('business_init',$old$;
  types constant text:=$old$when 'supplier_restore' then 'supplier.restore'$old$;
  entry constant text:=$old$result:=app_private.sync_change_party_lifecycle(b,cmd,p);$old$;
  collector constant text:=$old$collected:=app_private.sync_collect_prepared(b,op,cmd,result,env->'bindings');$old$;
  commands constant text:=$cmd$'category_archive','category_restore','catalog_archive','catalog_restore'$cmd$;
begin
  executor:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if exists(select 1 from unnest(array[allowlist,types,entry,collector]) anchor
    where position(anchor in executor)=0 or position(anchor in substring(executor from position(anchor in executor)+length(anchor)))>0) then
    raise exception 'Expected reviewed lifecycle synchronization executor';
  end if;
  executor:=replace(executor,allowlist,allowlist||commands||',');
  executor:=replace(executor,types,types||$new$
    when 'category_archive' then 'category.archive' when 'category_restore' then 'category.restore'
    when 'catalog_archive' then 'catalog.archive' when 'catalog_restore' then 'catalog.restore'$new$);
  executor:=replace(executor,entry,entry||$new$
  elsif cmd in ($new$||commands||$new$) then
    result:=app_private.sync_change_catalog_lifecycle(b,cmd,p);$new$);
  executor:=replace(executor,collector,collector||$new$
  if cmd in ($new$||commands||$new$) then
    collected:=jsonb_build_object(
      'identities',(collected->'identities')||jsonb_build_array(app_private.sync_identity('entity',
        case when cmd in ('category_archive','category_restore') then 'category' else 'catalog_item' end,(result->>'id')::uuid)),
      'effects',jsonb_build_array(app_private.sync_effect('entity',
        (app_private.sync_values(result)-'archived_at')||jsonb_build_object('archived',result->>'archived_at' is not null))),
      'records',jsonb_build_array(jsonb_build_object('table',
        case when cmd in ('category_archive','category_restore') then 'categories' else 'catalog_items' end,'row',result)));
  end if;$new$);
  execute executor;
end $migration$;
commit;
