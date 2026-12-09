begin;

create function app_private.sync_update_party_profile(b uuid,cmd text,p jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare table_name text; entity uuid; expected_version bigint; previous jsonb; updated jsonb; fields text[];
begin
  case cmd when 'customer_update' then
    table_name:='customers';
    fields:=array['credit_limit_minor','credit_days'];
  when 'supplier_update' then
    table_name:='suppliers';
    fields:=array['payment_terms_days'];
  else raise exception 'Unsupported party update';
  end case;
  fields:=fields||array['name','contact_person','phone','email','address','city','notes','category_id'];
  perform app_private.financial_keys(p,array['entity_id','expected_version','expected','changes']);
  perform app_private.financial_keys(p->'changes',fields);
  entity:=(p->>'entity_id')::uuid;
  expected_version:=app_private.financial_int(p,'expected_version',1);
  execute format('select to_jsonb(x) from public.%I x where x.business_id=$1 and x.id=$2 for update',table_name)
    into previous using b,entity;
  if previous is null or previous->>'archived_at' is not null or previous->'is_walk_in'='true'::jsonb then
    raise exception 'Active ordinary party required' using errcode='23514';
  end if;
  if (previous->>'version')::bigint is distinct from expected_version or
    app_private.sync_values(previous) is distinct from p->'expected' then
    raise exception 'Party profile changed since local capture' using errcode='23514',
      detail=jsonb_build_object('expectedVersion',expected_version,'serverVersion',previous->'version')::text;
  end if;
  if p->'changes' ? 'email' and (jsonb_typeof(p#>'{changes,email}') is distinct from 'string' or
    (p#>>'{changes,email}'<>'' and p#>>'{changes,email}' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')) then
    raise exception 'Invalid party email' using errcode='23514';
  end if;
  updated:=public.update_master(b,table_name,entity,expected_version,p->'changes');
  if updated->'id' is distinct from previous->'id' or updated->'business_id' is distinct from previous->'business_id' or
    (updated->>'version')::bigint is distinct from expected_version+1 or
    app_private.sync_values(updated) is distinct from (p->'expected')||(p->'changes') then
    raise exception 'Party update did not produce the expected profile' using errcode='23514';
  end if;
  return updated;
end $$;
revoke all on function app_private.sync_update_party_profile(uuid,text,jsonb) from public,anon,authenticated,service_role;

do $migration$
declare executor text;
  allowlist constant text:=$old$if cmd not in ('business_init',$old$;
  types constant text:=$old$when 'period_close' then 'period.close'$old$;
  entry constant text:=$old$elsif cmd in ('category_create','unit_create') then$old$;
  collector constant text:=$old$collected:=app_private.sync_collect_prepared(b,op,cmd,result,env->'bindings');$old$;
begin
  executor:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if exists(select 1 from unnest(array[allowlist,types,entry,collector]) anchor
    where position(anchor in executor)=0 or position(anchor in substring(executor from position(anchor in executor)+length(anchor)))>0) then
    raise exception 'Expected reviewed synchronization executor with period and lookup support';
  end if;
  executor:=replace(executor,allowlist,allowlist||$new$'customer_update','supplier_update',$new$);
  executor:=replace(executor,types,types||$new$ when 'customer_update' then 'customer.update' when 'supplier_update' then 'supplier.update'$new$);
  executor:=replace(executor,entry,$new$elsif cmd in ('customer_update','supplier_update') then
    result:=app_private.sync_update_party_profile(b,cmd,p);
  $new$||entry);
  executor:=replace(executor,collector,collector||$new$
  if cmd in ('customer_update','supplier_update') then
    collected:=jsonb_build_object(
      'identities',(collected->'identities')||jsonb_build_array(app_private.sync_identity('entity',
        case cmd when 'customer_update' then 'customer' else 'supplier' end,(result->>'id')::uuid)),
      'effects',jsonb_build_array(app_private.sync_effect('entity',app_private.sync_values(result))),
      'records',jsonb_build_array(jsonb_build_object('table',case cmd when 'customer_update' then 'customers' else 'suppliers' end,'row',result)));
  end if;$new$);
  execute executor;
end $migration$;
commit;
