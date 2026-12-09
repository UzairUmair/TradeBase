begin;

create function app_private.sync_post_period(b uuid,op uuid,cmd text,p jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare current_period public.accounting_periods%rowtype;
begin
  perform app_private.financial_keys(p,array['start_date','end_date','reason','confirmation','authority_name','expected_period_id']);
  if jsonb_typeof(p->'authority_name') is distinct from 'string' or btrim(p->>'authority_name')='' then
    raise exception 'Local period acknowledgment required' using errcode='22023';
  end if;
  select * into current_period from public.accounting_periods a where a.business_id=b
    and a.start_date=(p->>'start_date')::date and a.end_date=(p->>'end_date')::date;
  if (p->>'expected_period_id')::uuid is distinct from current_period.id
     or (cmd='period_reopen' and current_period.id is null) then
    raise exception 'Accounting period identity differs from the prepared operation' using errcode='23514';
  end if;
  if cmd='period_close' and exists(select 1 from public.journal_entries j where j.business_id=b
    and j.state='draft' and j.transaction_date between (p->>'start_date')::date and (p->>'end_date')::date) then
    raise exception 'Resolve draft journal entries before closing this period' using errcode='23514';
  end if;
  return public.post_command(b,op,cmd,p-'authority_name'-'expected_period_id');
end $$;
revoke all on function app_private.sync_post_period(uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;

create function app_private.sync_collect_period(b uuid,result jsonb,collected jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare period public.accounting_periods%rowtype;
begin
  select * into strict period from public.accounting_periods a where a.business_id=b and a.id=(result->>'id')::uuid;
  return collected||jsonb_build_object(
    'identities',(collected->'identities')||jsonb_build_array(app_private.sync_identity('period','accounting_period',period.id)),
    'effects',jsonb_build_array(app_private.sync_effect('period',app_private.sync_values(to_jsonb(period)))),
    'records',jsonb_build_array(jsonb_build_object('table','accounting_periods','row',to_jsonb(period))));
end $$;
revoke all on function app_private.sync_collect_period(uuid,jsonb,jsonb) from public,anon,authenticated,service_role;

do $migration$
declare executor text;
  allowlist constant text:=$old$if cmd not in ('business_init',$old$;
  types constant text:=$old$when 'opening' then 'opening.post'$old$;
  post_call constant text:=$old$if cmd='opening_account' then result:=app_private.sync_post_cash_opening(b,op,p);$old$;
  collector constant text:=$old$collected:=app_private.sync_collect_prepared(b,op,cmd,result,env->'bindings');$old$;
begin
  executor:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if exists(select 1 from unnest(array[allowlist,types,post_call,collector]) anchor
    where position(anchor in executor)=0 or position(anchor in substring(executor from position(anchor in executor)+length(anchor)))>0) then
    raise exception 'Expected reviewed opening synchronization executor';
  end if;
  executor:=replace(executor,allowlist,allowlist||$new$'period_close','period_reopen',$new$);
  executor:=replace(executor,types,types||$new$
    when 'period_close' then 'period.close'
    when 'period_reopen' then case when env->>'localCommandType' ~ '^period\.reopen:[0-9a-f-]{36}$' then env->>'localCommandType' end$new$);
  executor:=replace(executor,post_call,post_call||$new$
    elsif cmd in ('period_close','period_reopen') then result:=app_private.sync_post_period(b,op,cmd,p);$new$);
  executor:=replace(executor,collector,collector||$new$
    if cmd in ('period_close','period_reopen') then collected:=app_private.sync_collect_period(b,result,collected); end if;$new$);
  execute executor;
end $migration$;
commit;
