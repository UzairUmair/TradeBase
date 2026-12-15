begin;
do $migration$
declare definition text;
  customer_type constant text:=$old$when 'customer_update' then 'customer.update'$old$;
  supplier_type constant text:=$old$when 'supplier_update' then 'supplier.update'$old$;
  dispatch constant text:=$old$result:=app_private.sync_update_party_profile(b,cmd,p);$old$;
begin
  definition:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if exists(select 1 from unnest(array[customer_type,supplier_type,dispatch]) anchor
    where position(anchor in definition)=0 or position(anchor in substring(definition from position(anchor in definition)+length(anchor)))>0) then
    raise exception 'Expected reviewed party profile dispatch';
  end if;
  definition:=replace(definition,customer_type,$new$when 'customer_update' then
    case when env->>'localCommandType'='customer.category' then 'customer.category' else 'customer.update' end$new$);
  definition:=replace(definition,supplier_type,$new$when 'supplier_update' then
    case when env->>'localCommandType'='supplier.category' then 'supplier.category' else 'supplier.update' end$new$);
  definition:=replace(definition,dispatch,$new$
    if env->>'localCommandType' in ('customer.category','supplier.category') then
      perform app_private.financial_keys(p->'changes',array['category_id']);
      if not (p->'changes' ? 'category_id') then raise exception 'Party category assignment required'; end if;
      if p->'changes'->>'category_id' is not null and not exists(
        select 1 from public.categories c
        where c.business_id=b and c.id=(p->'changes'->>'category_id')::uuid and c.archived_at is null
          and c.kind=case when cmd='customer_update' then 'customer' else 'supplier' end
      ) then raise exception 'Party category is unavailable'; end if;
    end if;
    $new$||dispatch);
  execute definition;
end $migration$;
commit;
