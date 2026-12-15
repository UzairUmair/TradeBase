begin;

create function app_private.sync_change_party_lifecycle(b uuid,cmd text,p jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare table_name text; party_kind text; entity uuid; expected_version bigint; archived boolean; previous jsonb; updated jsonb;
begin
  if cmd not in ('customer_archive','customer_restore','supplier_archive','supplier_restore') then
    raise exception 'Unsupported party lifecycle command' using errcode='22023';
  end if;
  party_kind:=split_part(cmd,'_',1);
  table_name:=party_kind||'s';
  archived:=split_part(cmd,'_',2)='archive';
  perform app_private.financial_keys(p,array['entity_id','expected_version','expected']);
  entity:=(p->>'entity_id')::uuid;
  expected_version:=app_private.financial_int(p,'expected_version',1);
  execute format('select to_jsonb(x) from public.%I x where x.business_id=$1 and x.id=$2 for update',table_name)
    into previous using b,entity;
  if previous is null or previous->'is_walk_in'='true'::jsonb then
    raise exception 'Ordinary party required' using errcode='23514';
  end if;
  if (previous->>'version')::bigint is distinct from expected_version or
    app_private.sync_values(previous)-'archived_at' is distinct from p->'expected' or
    (previous->>'archived_at' is not null)=archived then
    raise exception 'Party lifecycle changed since local capture' using errcode='23514';
  end if;
  if archived and exists(select 1 from public.financial_drafts d where d.business_id=b and d.state='draft'
      and d.payload->>'party_id'=entity::text and (d.kind=case party_kind when 'customer' then 'invoice' else 'purchase' end
        or (party_kind='customer' and d.kind='quotation'))) then
    raise exception 'Resolve party drafts before archiving' using errcode='23514';
  end if;
  if archived and exists(
    select 1 from public.financial_documents d
    where d.business_id=b and d.party_id=entity and d.party_type=party_kind and d.state='posted'
      and d.kind=case party_kind when 'customer' then 'invoice' else 'purchase' end
      and d.total_minor>coalesce((select sum(a.amount_minor) from public.payment_allocations a
        where a.business_id=b and a.document_id=d.id),0)
        +coalesce((select sum(r.total_minor) from public.financial_documents r
          where r.business_id=b and r.original_id=d.id and r.state='posted'
            and r.kind=case party_kind when 'customer' then 'sales_return' else 'purchase_return' end),0)) then
    raise exception 'Settle open party documents before archiving' using errcode='23514';
  end if;
  perform public.set_master_archived(b,table_name,entity,archived,expected_version,
    case when archived then 'Archived in TradeBase' else 'Restored in TradeBase' end);
  execute format('select to_jsonb(x) from public.%I x where x.business_id=$1 and x.id=$2',table_name)
    into updated using b,entity;
  if (updated->>'version')::bigint is distinct from expected_version+1 or
    (updated->>'archived_at' is not null) is distinct from archived or
    app_private.sync_values(updated)-'archived_at' is distinct from p->'expected' then
    raise exception 'Party lifecycle did not produce the expected state' using errcode='23514';
  end if;
  return updated;
end $$;
revoke all on function app_private.sync_change_party_lifecycle(uuid,text,jsonb) from public,anon,authenticated,service_role;

do $migration$
declare executor text;
  allowlist constant text:=$old$if cmd not in ('business_init',$old$;
  types constant text:=$old$when 'supplier_update' then 'supplier.update'$old$;
  entry constant text:=$old$result:=app_private.sync_update_party_profile(b,cmd,p);$old$;
  collector constant text:=$old$collected:=app_private.sync_collect_prepared(b,op,cmd,result,env->'bindings');$old$;
  commands constant text:=$cmd$'customer_archive','customer_restore','supplier_archive','supplier_restore'$cmd$;
begin
  executor:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if exists(select 1 from unnest(array[allowlist,types,entry,collector]) anchor
    where position(anchor in executor)=0 or position(anchor in substring(executor from position(anchor in executor)+length(anchor)))>0) then
    raise exception 'Expected reviewed party synchronization executor';
  end if;
  executor:=replace(executor,allowlist,allowlist||commands||',');
  executor:=replace(executor,types,types||$new$
    when 'customer_archive' then 'customer.archive' when 'customer_restore' then 'customer.restore'
    when 'supplier_archive' then 'supplier.archive' when 'supplier_restore' then 'supplier.restore'$new$);
  executor:=replace(executor,entry,entry||$new$
  elsif cmd in ($new$||commands||$new$) then
    result:=app_private.sync_change_party_lifecycle(b,cmd,p);$new$);
  executor:=replace(executor,collector,collector||$new$
  if cmd in ($new$||commands||$new$) then
    collected:=jsonb_build_object(
      'identities',(collected->'identities')||jsonb_build_array(app_private.sync_identity('entity',
        split_part(cmd,'_',1),(result->>'id')::uuid)),
      'effects',jsonb_build_array(app_private.sync_effect('entity',
        (app_private.sync_values(result)-'archived_at')||jsonb_build_object('archived',result->>'archived_at' is not null))),
      'records',jsonb_build_array(jsonb_build_object('table',split_part(cmd,'_',1)||'s','row',result)));
  end if;$new$);
  execute executor;
end $migration$;
commit;
