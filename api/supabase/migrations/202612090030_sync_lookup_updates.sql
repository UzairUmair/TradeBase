begin;

create function app_private.sync_update_lookup(b uuid,cmd text,p jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare table_name text; fields text[]; entity uuid; previous jsonb; updated jsonb; next_profile jsonb; version_before bigint;
begin
  case cmd when 'category_update' then table_name:='categories'; fields:=array['name','kind'];
  when 'unit_update' then table_name:='units'; fields:=array['name','short_name'];
  else raise exception 'Unsupported lookup update';
  end case;
  perform app_private.financial_keys(p,array['entity_id','expected','changes']);
  perform app_private.financial_keys(p->'changes',fields);
  entity:=(p->>'entity_id')::uuid;
  execute format('select to_jsonb(x) from public.%I x where x.business_id=$1 and x.id=$2 for update',table_name)
    into previous using b,entity;
  if previous is null or previous->>'archived_at' is not null then
    raise exception 'Active lookup record required' using errcode='23514';
  end if;
  if app_private.sync_values(previous) is distinct from p->'expected' then
    raise exception 'Lookup record changed since local capture' using errcode='23514';
  end if;
  next_profile:=(p->'expected')||(p->'changes');
  if cmd='unit_update' then
    if previous->>'short_name' is distinct from next_profile->>'short_name'
      and exists(select 1 from public.catalog_items c where c.business_id=b and c.unit_id=entity) then
      raise exception 'A used unit cannot change abbreviation' using errcode='23514';
    end if;
    if exists(select 1 from public.units u where u.business_id=b and u.id<>entity
      and (lower(u.name)=lower(next_profile->>'name') or lower(u.short_name)=lower(next_profile->>'short_name'))) then
      raise exception 'Unit name or abbreviation already exists' using errcode='23514';
    end if;
  elsif exists(select 1 from public.categories c where c.business_id=b and c.id<>entity
    and c.kind=next_profile->>'kind' and lower(c.name)=lower(next_profile->>'name')) then
    raise exception 'Category name and kind already exist' using errcode='23514';
  end if;
  version_before:=(previous->>'version')::bigint;
  updated:=public.update_master(b,table_name,entity,version_before,p->'changes');
  if updated->'id' is distinct from previous->'id' or updated->'business_id' is distinct from previous->'business_id' or
    (updated->>'version')::bigint is distinct from version_before+1 or app_private.sync_values(updated) is distinct from next_profile then
    raise exception 'Lookup update did not produce the expected profile' using errcode='23514';
  end if;
  return updated;
end $$;
revoke all on function app_private.sync_update_lookup(uuid,text,jsonb) from public,anon,authenticated,service_role;

do $migration$
declare executor text;
  allowlist constant text:=$old$if cmd not in ('business_init',$old$;
  types constant text:=$old$when 'category_create' then 'category.create' when 'unit_create' then 'unit.create'$old$;
  entry constant text:=$old$elsif cmd in ('category_create','unit_create') then$old$;
  collector constant text:=$old$collected:=app_private.sync_collect_prepared(b,op,cmd,result,env->'bindings');$old$;
begin
  executor:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if exists(select 1 from unnest(array[allowlist,types,entry,collector]) anchor
    where position(anchor in executor)=0 or position(anchor in substring(executor from position(anchor in executor)+length(anchor)))>0) then
    raise exception 'Expected reviewed synchronization executor with lookup creation support';
  end if;
  executor:=replace(executor,allowlist,allowlist||$new$'category_update','unit_update',$new$);
  executor:=replace(executor,types,types||$new$ when 'category_update' then 'category.update' when 'unit_update' then 'unit.update'$new$);
  executor:=replace(executor,entry,$new$elsif cmd in ('category_update','unit_update') then
    result:=app_private.sync_update_lookup(b,cmd,p);
  $new$||entry);
  executor:=replace(executor,collector,collector||$new$
  if cmd in ('category_update','unit_update') then
    collected:=jsonb_build_object(
      'identities',(collected->'identities')||jsonb_build_array(app_private.sync_identity('entity',
        case cmd when 'category_update' then 'category' else 'unit' end,(result->>'id')::uuid)),
      'effects',jsonb_build_array(app_private.sync_effect('entity',app_private.sync_values(result))),
      'records',jsonb_build_array(jsonb_build_object('table',case cmd when 'category_update' then 'categories' else 'units' end,'row',result)));
  end if;$new$);
  execute executor;
end $migration$;
commit;
