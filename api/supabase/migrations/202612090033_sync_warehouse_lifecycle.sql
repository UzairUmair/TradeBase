begin;

create function app_private.sync_warehouse_profile(w public.warehouses) returns jsonb
language sql stable set search_path=pg_catalog as $$
  select jsonb_build_object('name',w.name,'address',w.address,'city',w.city,
    'is_default',w.is_default,'archived',w.archived_at is not null)
$$;
revoke all on function app_private.sync_warehouse_profile(public.warehouses) from public,anon,authenticated,service_role;

create function app_private.sync_change_warehouse(b uuid,cmd text,p jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare entity uuid; prior public.warehouses%rowtype; changed public.warehouses%rowtype;
  setting public.business_settings%rowtype; current_default uuid; expected_after jsonb; patch jsonb;
begin
  if cmd='warehouse_update' then
    perform app_private.financial_keys(p,array['entity_id','expected','changes']);
  elsif cmd='warehouse_set_default' then
    perform app_private.financial_keys(p,array['entity_id','expected','expected_default_id']);
  elsif cmd in ('warehouse_archive','warehouse_restore') then
    perform app_private.financial_keys(p,array['entity_id','expected']);
  else
    raise exception 'Unsupported warehouse mutation' using errcode='22023';
  end if;
  entity:=(p->>'entity_id')::uuid;
  select * into prior from public.warehouses w where w.business_id=b and w.id=entity for update;
  if not found or (prior.archived_at is not null) is distinct from (cmd='warehouse_restore') then
    raise exception 'Warehouse unavailable for this operation' using errcode='23514';
  end if;
  if app_private.sync_warehouse_profile(prior) is distinct from p->'expected' then
    raise exception 'Warehouse profile changed since local capture' using errcode='23514';
  end if;
  expected_after:=p->'expected';
  select * into setting from public.business_settings s where s.business_id=b and s.key='default_warehouse_id' for update;
  current_default:=(setting.value_json#>>'{}')::uuid;
  if prior.is_default is distinct from coalesce(current_default=entity,false) then
    raise exception 'Warehouse default setting and flags disagree' using errcode='23514';
  end if;

  if cmd='warehouse_update' then
    patch:=p->'changes';
    perform app_private.financial_keys(patch,array['name','address','city']);
    if exists(select 1 from jsonb_each(patch) x where jsonb_typeof(x.value)<>'string') then
      raise exception 'Warehouse profile fields require text' using errcode='22023';
    end if;
    expected_after:=expected_after||patch;
    if exists(select 1 from public.warehouses w where w.business_id=b and w.id<>entity
       and w.archived_at is null and lower(w.name)=lower(expected_after->>'name')) then
      raise exception 'A warehouse with this name already exists' using errcode='23514';
    end if;
    perform public.update_master(b,'warehouses',entity,prior.version,patch);
  elsif cmd='warehouse_set_default' then
    if current_default is null or (p->>'expected_default_id')::uuid is distinct from current_default or
      not exists(select 1 from public.warehouses w where w.business_id=b and w.id=current_default and w.is_default and w.archived_at is null) then
      raise exception 'Default warehouse changed since local capture' using errcode='23514';
    end if;
    perform public.update_master(b,'business_settings',setting.id,setting.version,jsonb_build_object('value_json',entity));
    expected_after:=expected_after||'{"is_default":true}'::jsonb;
  else
    if cmd='warehouse_archive' then
      if prior.is_default then
        raise exception 'Choose another default warehouse before archiving' using errcode='23514';
      end if;
      if exists(select 1 from public.stock_balances s where s.business_id=b and s.warehouse_id=entity
          and (s.quantity_milli<>0 or s.inventory_value_minor<>0)) or
        exists(select 1 from public.stock_movements s where s.business_id=b and s.warehouse_id=entity
          group by s.catalog_item_id having sum(s.quantity_delta_milli)<>0 or sum(s.value_delta_minor)<>0) then
        raise exception 'Clear stock before archiving warehouse' using errcode='23514';
      end if;
      if exists(select 1 from public.financial_drafts d where d.business_id=b and d.state='draft'
        and d.payload->>'warehouse_id'=entity::text) then
        raise exception 'Resolve warehouse drafts before archiving' using errcode='23514';
      end if;
    elsif exists(select 1 from public.warehouses w where w.business_id=b and w.id<>entity
       and w.archived_at is null and lower(w.name)=lower(prior.name)) then
      raise exception 'A warehouse with this name already exists' using errcode='23514';
    end if;
    perform public.set_master_archived(b,'warehouses',entity,cmd='warehouse_archive',prior.version,
      case cmd when 'warehouse_archive' then 'Archived in TradeBase' else 'Restored in TradeBase' end);
    expected_after:=expected_after||jsonb_build_object('archived',cmd='warehouse_archive');
  end if;
  select * into strict changed from public.warehouses w where w.business_id=b and w.id=entity;
  if app_private.sync_warehouse_profile(changed) is distinct from expected_after then
    raise exception 'Warehouse mutation did not produce the expected state' using errcode='23514';
  end if;
  return to_jsonb(changed);
end $$;
revoke all on function app_private.sync_change_warehouse(uuid,text,jsonb) from public,anon,authenticated,service_role;

create function app_private.sync_collect_warehouse(b uuid,cmd text,result jsonb,collected jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare warehouse public.warehouses%rowtype; setting public.business_settings%rowtype; records jsonb; effects jsonb;
begin
  warehouse:=jsonb_populate_record(null::public.warehouses,result);
  records:=jsonb_build_array(jsonb_build_object('table','warehouses','row',result));
  effects:=jsonb_build_array(app_private.sync_effect('warehouse',app_private.sync_warehouse_profile(warehouse)));
  if cmd='warehouse_set_default' then
    select * into strict setting from public.business_settings s where s.business_id=b and s.key='default_warehouse_id';
    if setting.value_json is distinct from result->'id' or
      not exists(select 1 from public.warehouses w where w.business_id=b and w.id=warehouse.id
        and w.is_default and w.archived_at is null) then
      raise exception 'Default warehouse change did not preserve setting and flags' using errcode='23514';
    end if;
    records:=records||jsonb_build_array(jsonb_build_object('table','business_settings','row',to_jsonb(setting)));
    effects:=effects||jsonb_build_array(app_private.sync_effect('default_warehouse',jsonb_build_object('warehouse_id',warehouse.id)));
  end if;
  return jsonb_build_object(
    'identities',(collected->'identities')||jsonb_build_array(app_private.sync_identity('warehouse','warehouse',warehouse.id)),
    'effects',effects,'records',records);
end $$;
revoke all on function app_private.sync_collect_warehouse(uuid,text,jsonb,jsonb) from public,anon,authenticated,service_role;

do $migration$
declare executor text;
  allowlist constant text:=$old$if cmd not in ('business_init',$old$;
  types constant text:=$old$when 'warehouse_create' then 'warehouse.create'$old$;
  entry constant text:=$old$elsif cmd='warehouse_create' then
    perform app_private.financial_keys(p,$old$;
  collector constant text:=$old$collected:=app_private.sync_collect_prepared(b,op,cmd,result,env->'bindings');$old$;
  commands constant text:=$cmd$'warehouse_update','warehouse_set_default','warehouse_archive','warehouse_restore'$cmd$;
begin
  executor:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if exists(select 1 from unnest(array[allowlist,types,entry,collector]) anchor
    where position(anchor in executor)=0 or position(anchor in substring(executor from position(anchor in executor)+length(anchor)))>0) then
    raise exception 'Expected reviewed warehouse synchronization executor';
  end if;
  executor:=replace(executor,allowlist,allowlist||commands||',');
  executor:=replace(executor,types,types||$new$
    when 'warehouse_update' then 'warehouse.update' when 'warehouse_set_default' then 'warehouse.set-default'
    when 'warehouse_archive' then 'warehouse.archive' when 'warehouse_restore' then 'warehouse.restore'$new$);
  executor:=replace(executor,entry,$new$elsif cmd in ($new$||commands||$new$) then
    result:=app_private.sync_change_warehouse(b,cmd,p);
  $new$||entry);
  executor:=replace(executor,collector,collector||$new$
  if cmd in ($new$||commands||$new$) then
    collected:=app_private.sync_collect_warehouse(b,cmd,result,collected);
  end if;$new$);
  execute executor;
end $migration$;
commit;
