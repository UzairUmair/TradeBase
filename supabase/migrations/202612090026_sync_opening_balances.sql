begin;

-- Cash openings have no party document. Their completed operation holds the
-- immutable account, source note and effective date, including zero openings.
create function app_private.sync_post_cash_opening(b uuid,op uuid,p jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare account_id uuid; dt date; amount bigint; actor uuid:=auth.uid(); j uuid; result jsonb;
begin
  perform app_private.require_command_access(b,'opening');
  if not app_private.has_sync_command_context(b) then
    raise exception 'Synchronization context required' using errcode='42501';
  end if;
  perform app_private.financial_keys(p,array['transaction_date','financial_account_id','amount_minor','reason']);
  if coalesce(p->>'transaction_date','')!~'^\d{4}-\d{2}-\d{2}$'
    or jsonb_typeof(p->'reason') is distinct from 'string' or btrim(p->>'reason')='' then
    raise exception 'Opening date and source reason required';
  end if;
  dt:=(p->>'transaction_date')::date;
  amount:=app_private.financial_int(p,'amount_minor');
  account_id:=(p->>'financial_account_id')::uuid;
  if not exists(select 1 from public.financial_accounts a where a.business_id=b and a.id=account_id and a.archived_at is null) then
    raise exception 'Active financial account required';
  end if;
  if exists(select 1 from public.accounting_periods a where a.business_id=b and a.status='closed' and dt between a.start_date and a.end_date) then
    raise exception 'Accounting period is closed';
  end if;
  if exists(select 1 from public.journal_lines l where l.business_id=b and l.financial_account_id=account_id)
    or exists(select 1 from public.operations o where o.business_id=b and o.command='opening_account'
      and o.payload->>'financial_account_id'=account_id::text) then
    raise exception 'Opening must precede financial account activity';
  end if;
  insert into public.operations(business_id,id,command,payload,actor_user_id) values(b,op,'opening_account',p,actor);
  if amount>0 then
    insert into public.journal_entries(business_id,operation_id,transaction_date,source_type,actor_user_id)
      values(b,op,dt,'opening_account',actor) returning id into j;
    perform app_private.financial_line(b,j,'cash',amount);
    perform app_private.financial_line(b,j,'owner_equity',-amount);
    update public.journal_entries set state='posted' where id=j;
  end if;
  update public.operations o set result=jsonb_build_object(
    'id',op,'operation_id',op,'command','opening_account','journal_id',j,'total_minor',amount)
    where o.business_id=b and o.id=op returning o.result into result;
  return result;
end $$;
revoke all on function app_private.sync_post_cash_opening(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

create function app_private.sync_collect_cash_opening(b uuid,op uuid,collected jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare opening public.operations%rowtype;
begin
  select * into strict opening from public.operations o where o.business_id=b and o.id=op and o.command='opening_account';
  return collected||jsonb_build_object(
    'identities',(collected->'identities')||jsonb_build_array(app_private.sync_identity('opening','opening',op)),
    'effects',(collected->'effects')||jsonb_build_array(app_private.sync_effect('opening',opening.payload)),
    'records',(collected->'records')||jsonb_build_array(jsonb_build_object('table','operations','row',to_jsonb(opening))));
end $$;
revoke all on function app_private.sync_collect_cash_opening(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

-- Use the existing party opening, settlement and advance journal engines.
-- Preserve the source note for synchronized openings and allow a zero setup
-- marker with no journal for this path. Historical direct commands retain
-- their existing payload and nonzero checks.
do $migration$
declare core text; executor text;
  journal_insert constant text:=$old$insert into public.journal_entries(business_id,operation_id,transaction_date,source_type,actor_user_id) values(b,op,dt,cmd,actor) returning id into j;$old$;
  opening_branch constant text:=$old$elsif cmd='opening' then
   perform app_private.financial_keys(p,array['transaction_date','party_type','party_id','amount_minor']);$old$;
  nonzero_branch constant text:=$old$if signed_amount=0 then raise exception 'Nonzero opening required'; end if;$old$;
  posted_clause constant text:=$old$update public.journal_entries set state='posted' where id=j;$old$;
  allowlist constant text:=$old$if cmd not in ('business_init',$old$;
  type_check constant text:=$old$if env->>'localCommandType' is distinct from (case cmd when 'business_init' then 'business.create'$old$;
  post_call constant text:=$old$result:=public.post_command(b,op,cmd,p);$old$;
  collect_call constant text:=$old$collected:=app_private.sync_collect_prepared(b,op,cmd,result,env->'bindings');$old$;
begin
  core:=pg_get_functiondef('app_private.post_command_v1(uuid,uuid,text,jsonb)'::regprocedure);
  if position(journal_insert in core)=0 or position(opening_branch in core)=0 or position(nonzero_branch in core)=0
    or position(posted_clause in core)=0 then raise exception 'Expected reviewed party opening journal branch'; end if;
  core:=replace(core,journal_insert,$new$
    if not (cmd='opening' and p->'amount_minor'='0'::jsonb and app_private.has_sync_command_context(b)) then
      $new$||journal_insert||$new$
    end if;$new$);
  core:=replace(core,opening_branch,$new$elsif cmd='opening' then
   if app_private.has_sync_command_context(b) then
     perform app_private.financial_keys(p,array['transaction_date','party_type','party_id','amount_minor','reason']);
     if jsonb_typeof(p->'reason') is distinct from 'string' or btrim(p->>'reason')='' then raise exception 'Opening source reason required'; end if;
   else
     perform app_private.financial_keys(p,array['transaction_date','party_type','party_id','amount_minor']);
   end if;$new$);
  core:=replace(core,nonzero_branch,$new$
   if signed_amount=0 and not app_private.has_sync_command_context(b) then raise exception 'Nonzero opening required'; end if;
   if app_private.has_sync_command_context(b)
     and exists(select 1 from public.journal_lines l where l.business_id=b and l.party_type=pt and l.party_id=party) then
     raise exception 'Opening must precede party activity';
   end if;$new$);
  execute core;

  executor:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if position(allowlist in executor)=0 or position(type_check in executor)=0 or position(post_call in executor)=0
    or position(collect_call in executor)=0 then raise exception 'Expected reviewed synchronization executor'; end if;
  executor:=replace(executor,allowlist,allowlist||$new$'opening','opening_account','opening_settlement','advance_application',$new$);
  executor:=replace(executor,type_check,type_check||$new$
   when 'opening' then 'opening.post'
   when 'opening_account' then 'opening.post'
   when 'opening_settlement' then case when env->>'localCommandType' ~ '^opening\.settle:[0-9a-f-]{36}$'
     then env->>'localCommandType' end
   when 'advance_application' then case when env->>'localCommandType' ~ '^payment\.allocate:[0-9a-f-]{36}$'
     and p->>'opening_id' is not null then env->>'localCommandType' end$new$);
  executor:=replace(executor,post_call,$new$
    if cmd='opening_account' then result:=app_private.sync_post_cash_opening(b,op,p);
    else $new$||post_call||$new$ end if;$new$);
  executor:=replace(executor,collect_call,collect_call||$new$
    if cmd='opening_account' then collected:=app_private.sync_collect_cash_opening(b,op,collected); end if;$new$);
  execute executor;
end $migration$;
commit;
