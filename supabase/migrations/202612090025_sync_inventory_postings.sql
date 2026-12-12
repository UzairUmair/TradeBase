-- Conditional stock delivery through the existing authorized executor.
begin;

create function app_private.sync_collect_inventory_moves(collected jsonb,payload jsonb)
returns jsonb language plpgsql set search_path=pg_catalog as $$
declare moves jsonb; positions jsonb; identities jsonb; change_quantity bigint; adjustment_kind text;
begin
  select coalesce(jsonb_agg(effect order by (effect->>'role') collate "C"),'[]') into moves
    from jsonb_array_elements(collected->'effects') effect where effect->>'role' like 'stock:%';
  if jsonb_array_length(moves) not between 1 and 2 or moves is distinct from payload->'expected_movements' then
    raise exception 'Stock effects differ from the prepared operation' using errcode='23514';
  end if;
  if payload ? 'expected_positions' then
    select coalesce(jsonb_agg(jsonb_build_object('role',role,'values',data-array['business_id','updated_at'])
        order by role collate "C"),'[]') into positions
    from (select 'stock:'||(record#>>'{row,catalog_item_id}')||':'||(record#>>'{row,warehouse_id}') role,
          record->'row' data from jsonb_array_elements(collected->'records') record where record->>'table'='stock_balances') rows;
    if jsonb_array_length(positions)<>jsonb_array_length(moves) or positions is distinct from payload->'expected_positions' then
      raise exception 'Stock positions differ from the prepared operation' using errcode='23514';
    end if;
  end if;
  if payload ? 'adjustment_kind' then
    adjustment_kind:=payload->>'adjustment_kind';
    change_quantity:=(moves#>>'{0,values,quantity_delta_milli}')::bigint;
    if adjustment_kind is null or adjustment_kind not in ('count_correction','damaged','found') or
      (adjustment_kind='damaged' and change_quantity>0) or (adjustment_kind='found' and change_quantity<0) then
      raise exception 'Stock adjustment reason and direction differ' using errcode='23514';
    end if;
  end if;
  select jsonb_agg(app_private.sync_identity('stock:'||(record#>>'{row,catalog_item_id}')||':'||(record#>>'{row,warehouse_id}'),
    'stock_movement',(record#>>'{row,id}')::uuid)) into identities
    from jsonb_array_elements(collected->'records') record where record->>'table'='stock_movements';
  return jsonb_set(collected,'{identities}',(collected->'identities')||identities);
end $$;
revoke all on function app_private.sync_collect_inventory_moves(jsonb,jsonb) from public,anon,authenticated,service_role;

do $migration$
declare executor text;
  stock_commands constant text:=$cmd$'opening_stock','stock_adjust','stock_reconcile','stock_transfer'$cmd$;
  type_anchor constant text:=$old$when 'account_transfer' then 'account.transfer'$old$;
  master_anchor constant text:=$old$elsif cmd in ('customer_create','supplier_create','catalog_create') then$old$;
  post_anchor constant text:=$old$result:=public.post_command(b,op,cmd,p);$old$;
  collect_anchor constant text:=$old$collected:=app_private.sync_collect_prepared(b,op,cmd,result,env->'bindings');$old$;
  allowlist_anchor constant text:=$old$'account_transfer','purchase'$old$;
begin
  executor:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if exists(select 1 from unnest(array[type_anchor,master_anchor,post_anchor,collect_anchor,allowlist_anchor]) anchor
    where position(anchor in executor)=0 or position(anchor in substring(executor from position(anchor in executor)+length(anchor)))>0) then
    raise exception 'Expected the reviewed financial synchronization executor';
  end if;
  executor:=replace(executor,allowlist_anchor,$new$'account_transfer','warehouse_create','catalog_variant_create','purchase',$new$||stock_commands);
  executor:=replace(executor,type_anchor,type_anchor||$new$
    when 'warehouse_create' then 'warehouse.create' when 'catalog_variant_create' then 'product_variant.create'
    when 'opening_stock' then 'opening.post'
    when 'stock_adjust' then 'stock.adjust' when 'stock_reconcile' then 'stock.reconcile'
    when 'stock_transfer' then 'stock.transfer'$new$);
  executor:=replace(executor,master_anchor,$new$elsif cmd='warehouse_create' then
    perform app_private.financial_keys(p,array['name','address','city','is_default']);
    if p->'is_default' is distinct from 'false'::jsonb then raise exception 'New warehouse must be nondefault'; end if;
    result:=public.create_master_idempotent(b,op,'warehouses',gen_random_uuid(),p);
  elsif cmd='catalog_variant_create' then
    perform app_private.financial_keys(p,array['catalog','parent_catalog_item_id','label']);
    if p#>>'{catalog,kind}' is distinct from 'product' then raise exception 'Variant must be a product'; end if;
    x:=public.create_master_idempotent(b,op,'catalog_items',gen_random_uuid(),p->'catalog');
    result:=jsonb_build_object('catalog',x,'link',public.create_master(b,'catalog_variant_links',gen_random_uuid(),
      jsonb_build_object('parent_catalog_item_id',p->'parent_catalog_item_id','child_catalog_item_id',x->'id','label',p->'label')));
  $new$||master_anchor);
  executor:=replace(executor,post_anchor,$new$if cmd in ($new$||stock_commands||$new$) then
    if cmd<>'stock_adjust' and p ? 'adjustment_kind' then raise exception 'Stock adjustment kind is not valid for this command'; end if;
    result:=public.post_command(b,op,cmd,p-'expected_movements'-'expected_positions'-'adjustment_kind');
  else
    $new$||post_anchor||$new$
  end if;$new$);
  executor:=replace(executor,collect_anchor,collect_anchor||$new$
  if cmd='warehouse_create' then
    collected:=jsonb_build_object(
      'identities',(collected->'identities')||jsonb_build_array(app_private.sync_identity('warehouse','warehouse',(result->>'id')::uuid)),
      'effects',jsonb_build_array(app_private.sync_effect('warehouse',app_private.sync_values(result))),
      'records',jsonb_build_array(jsonb_build_object('table','warehouses','row',result)));
  elsif cmd='catalog_variant_create' then
    collected:=jsonb_build_object(
      'identities',(collected->'identities')||jsonb_build_array(
        app_private.sync_identity('entity','catalog_item',(result#>>'{catalog,id}')::uuid),
        app_private.sync_identity('variant','catalog_variant_link',(result#>>'{link,id}')::uuid)),
      'effects',jsonb_build_array(app_private.sync_effect('entity',app_private.sync_values(result->'catalog')),
        app_private.sync_effect('variant',app_private.sync_values(result->'link')||jsonb_build_object('child_catalog_item_id','@entity'))),
      'records',jsonb_build_array(jsonb_build_object('table','catalog_items','row',result->'catalog'),
        jsonb_build_object('table','catalog_variant_links','row',result->'link')));
  elsif cmd in ($new$||stock_commands||$new$) then
    collected:=app_private.sync_collect_inventory_moves(collected,p);
  end if;$new$);
  execute executor;
end $migration$;
commit;
