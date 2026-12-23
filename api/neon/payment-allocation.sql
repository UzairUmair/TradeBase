-- One match per UI command. The immutable allocation ID is the operation ID,
-- linking it to its own journal independently of the original cash payment.
begin;
set local lock_timeout = '5s';
create function app_private.sync_match_payment(b uuid,op uuid,p jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare
  pay public.payments%rowtype;
  doc public.financial_documents%rowtype;
  dt date;
  amount bigint;
  j uuid;
  result jsonb;
begin
  if not app_private.has_sync_command_context(b) then raise insufficient_privilege; end if;
  perform app_private.financial_keys(p,array['transaction_date','payment_id','document_id','amount_minor']);
  dt := (p->>'transaction_date')::date;
  amount := app_private.financial_int(p,'amount_minor',1);
  if coalesce(p->>'transaction_date','') !~ '^\d{4}-\d{2}-\d{2}$' or
    exists(select from public.accounting_periods a where a.business_id=b and a.status='closed' and dt between a.start_date and a.end_date)
    then raise exception 'Invalid or closed date'; end if;
  select * into strict pay from app_private.financial_live_payments a
    where a.business_id=b and a.id=(p->>'payment_id')::uuid and a.kind in ('receipt','supplier_payment');
  perform app_private.require_command_access(b,pay.kind);
  select * into strict doc from public.financial_documents d where d.business_id=b and d.id=(p->>'document_id')::uuid
    and d.party_type=pay.party_type and d.party_id=pay.party_id and d.state='posted'
    and d.kind=case pay.kind when 'receipt' then 'invoice' else 'purchase' end;
  if dt < greatest(doc.transaction_date,pay.transaction_date) or
    exists(select from public.customers c where c.business_id=b and c.id=pay.party_id and c.is_walk_in) or
    amount > pay.amount_minor-coalesce((select sum(a.amount_minor) from public.payment_allocations a where a.business_id=b and a.payment_id=pay.id),0)
    or amount > doc.total_minor-coalesce((select sum(a.amount_minor) from app_private.financial_live_allocations a where a.business_id=b and a.document_id=doc.id),0)
      -coalesce((select sum(d.total_minor) from public.financial_documents d where d.business_id=b and d.original_id=doc.id and d.state='posted'),0)
    then raise exception 'Payment match unavailable'; end if;
  perform app_private.financial_available(b,case when pay.party_type='customer' then 'customer_advances' else 'supplier_advances' end,
    pay.party_id,dt,amount,pay.party_type='customer');
  insert into public.operations(business_id,id,command,payload,actor_user_id) values(b,op,'payment_allocation',p,auth.uid());
  insert into public.payment_allocations(id,business_id,payment_id,document_id,amount_minor) values(op,b,pay.id,doc.id,amount);
  insert into public.journal_entries(business_id,operation_id,transaction_date,source_type,actor_user_id)
    values(b,op,dt,'payment_allocation',auth.uid()) returning id into j;
  perform app_private.financial_line(b,j,case when pay.party_type='customer' then 'customer_advances' else 'accounts_payable' end,amount,pay.party_type,pay.party_id);
  perform app_private.financial_line(b,j,case when pay.party_type='customer' then 'accounts_receivable' else 'supplier_advances' end,-amount,pay.party_type,pay.party_id);
  update public.journal_entries set state='posted' where id=j;
  update public.operations o set result=jsonb_build_object('id',op,'operation_id',op,'command','payment_allocation','journal_id',j,'total_minor',amount)
    where o.business_id=b and o.id=op returning o.result into result;
  return result;
end $$;
revoke all on function app_private.sync_match_payment(uuid,uuid,jsonb) from public,anon,authenticated,service_role,tradebase_runtime_api,tradebase_session_api;

do $migration$
declare
  gate text:=pg_get_functiondef('app_private.require_sync_financial_pilot_command(uuid,uuid,bigint,uuid,text)'::regprocedure);
  executor text:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  allowlist text:=$a$if cmd not in ('business_init',$a$;
  localtype text:=$a$when 'invoice' then 'invoice.post'$a$;
  post text:='result:=public.post_command(b,op,cmd,p);';
  collect text:=$a$collected:=app_private.sync_collect_prepared(b,op,cmd,result,env->'bindings');$a$;
begin
  if exists(select from unnest(array[allowlist,localtype,post,collect]) a where cardinality(string_to_array(executor,a))<>2)
    or cardinality(string_to_array(gate,'if cmd not in ('))<>2 then raise exception 'Unexpected sync definition'; end if;
  executor:=replace(executor,allowlist,allowlist||$a$'payment_allocation',$a$);
  executor:=replace(executor,localtype,localtype||$a$
    when 'payment_allocation' then case when env->>'localCommandType' ~ '^payment\.allocate:[a-f0-9-]{36}$' then env->>'localCommandType' end$a$);
  executor:=replace(executor,post,$a$if cmd='payment_allocation' then result:=app_private.sync_match_payment(b,op,p); else $a$||post||' end if;');
  executor:=replace(executor,collect,collect||$a$
    if cmd='payment_allocation' then
      collected:=collected||jsonb_build_object(
        'identities',(collected->'identities')||jsonb_build_array(app_private.sync_identity('allocation','payment_allocation',op)),
        'effects',(collected->'effects')||jsonb_build_array(app_private.sync_effect('allocation',p-'transaction_date')),
        'records',(collected->'records')||jsonb_build_array(jsonb_build_object('table','payment_allocations','row',
          (select to_jsonb(a) from public.payment_allocations a where a.business_id=b and a.id=op))));
    end if;$a$);
  execute executor;
  execute replace(gate,'if cmd not in (',$a$if cmd not in ('payment_allocation',$a$);
end $migration$;
commit;
