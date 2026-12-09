-- Account creation uses the existing financial command and device authority.
begin;
create function app_private.sync_collect_account_created(b uuid,result jsonb,collected jsonb)
returns jsonb language plpgsql set search_path=pg_catalog as $$
declare account public.financial_accounts%rowtype;
begin
  select * into strict account from public.financial_accounts a
    where a.business_id=b and a.id=(result->>'id')::uuid;
  return collected||jsonb_build_object(
    'identities',(collected->'identities')||jsonb_build_array(app_private.sync_identity('account','financial_account',account.id)),
    'effects',(collected->'effects')||jsonb_build_array(app_private.sync_effect('account',app_private.sync_values(to_jsonb(account)))),
    'records',(collected->'records')||jsonb_build_array(jsonb_build_object('table','financial_accounts','row',to_jsonb(account))));
end $$;
revoke all on function app_private.sync_collect_account_created(uuid,jsonb,jsonb) from public,anon,authenticated,service_role;

do $migration$
declare executor text;
  executor_collector constant text:=$old$collected:=app_private.sync_collect_prepared(b,op,cmd,result,env->'bindings');$old$;
  command_pair constant text:=$old$'owner_contribution','owner_withdrawal','purchase'$old$;
  command_type constant text:=$old$when 'owner_withdrawal' then 'owner.adjust'$old$;
begin
  executor:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if position(command_pair in executor)=0 or position(command_type in executor)=0 or position(executor_collector in executor)=0 then
    raise exception 'Expected reviewed synchronization executor';
  end if;
  executor:=replace(executor,command_pair,$new$'owner_contribution','owner_withdrawal','account_create','purchase'$new$);
  executor:=replace(executor,command_type,command_type||$new$ when 'account_create' then 'account.create'$new$);
  executor:=replace(executor,executor_collector,executor_collector||$new$
    if cmd='account_create' then collected:=app_private.sync_collect_account_created(b,result,collected); end if;$new$);
  execute executor;
end $migration$;
commit;
