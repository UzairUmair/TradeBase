-- Local only. Apply after the sync migrations, before opting clients in.
-- No defaults or backfills: the feed captures new rows at insert time.
begin;
alter table public.financial_documents add column due_date date
  check (due_date is null or (kind in ('invoice','purchase') and due_date >= transaction_date));
alter table public.payments add column payment_method text
  check (payment_method in ('cash','bank','card','cheque','easypaisa','jazzcash','other'));

-- Patch only the relevant allowlists and inserts. Keep the full original
-- payload in operation and receipt replay checks, including both cash children.
do $migration$
declare patch record; definition text;
begin
  for patch in select * from (values
    ('financial_post_priced_document', $a$'shipping','additional_charges']);$a$,
      $a$'shipping','additional_charges','due_date']);
 if p ? 'due_date' and (jsonb_typeof(p->'due_date') <> 'string' or (p->>'due_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') then
   raise exception 'Invalid due date';
 end if;$a$),
    ('financial_post_priced_document', $a$warehouse_id,transaction_date,total_minor,$a$, $a$warehouse_id,transaction_date,due_date,total_minor,$a$),
    ('financial_post_priced_document', $a$party,wh,dt,total,$a$, $a$party,wh,dt,(p->>'due_date')::date,total,$a$),
    ('post_command_financial', $a$'shipping','additional_charges']);$a$, $a$'shipping','additional_charges','due_date','payment_method']);$a$),
    ('post_command_financial', $a$invoice_payload:=(p-'financial_account_id')$a$, $a$invoice_payload:=(p-'financial_account_id'-'payment_method')$a$),
    ('post_command_financial', $a$receipt_op,'receipt',jsonb_build_object($a$,
      $a$receipt_op,'receipt',(case when p ? 'payment_method' then jsonb_build_object('payment_method',p->'payment_method') else '{}'::jsonb end)||jsonb_build_object($a$),
    ('post_command_v1', $a$'allocations','opening_id','reason']);$a$, $a$'allocations','opening_id','reason','payment_method']);
   if p ? 'payment_method' and jsonb_typeof(p->'payment_method') <> 'string' then raise exception 'Invalid payment method'; end if;$a$),
    ('post_command_v1', $a$opening_id,transaction_date,amount_minor) values(entity,b,op,cmd,pt,party,account,opening,dt,total)$a$,
      $a$opening_id,transaction_date,amount_minor,payment_method) values(entity,b,op,cmd,pt,party,account,opening,dt,total,p->>'payment_method')$a$)
  ) as patches(fn,old_sql,new_sql) loop
    definition:=pg_get_functiondef(('app_private.'||patch.fn||'(uuid,uuid,text,jsonb)')::regprocedure);
    if cardinality(string_to_array(definition,patch.old_sql)) <> 2 then raise exception 'Unexpected definition: % / %',patch.fn,patch.old_sql; end if;
    execute replace(definition,patch.old_sql,patch.new_sql);
  end loop;
  -- Do not add null keys to legacy effects: clients compare exact objects.
  definition:=pg_get_functiondef('app_private.sync_collect_v1(uuid,uuid,text,jsonb)'::regprocedure);
  if cardinality(string_to_array(definition,'doc:=x.id; r:=app_private.sync_values(to_jsonb(x));')) <> 2 or
     cardinality(string_to_array(definition,'pay:=x.id; r:=app_private.sync_values(to_jsonb(x));')) <> 2 then raise exception 'Unexpected receipt collector'; end if;
  execute replace(replace(definition,
    'doc:=x.id; r:=app_private.sync_values(to_jsonb(x));',
    $a$doc:=x.id; r:=app_private.sync_values(to_jsonb(x)); if x.due_date is null then r:=r-'due_date'; end if;$a$),
    'pay:=x.id; r:=app_private.sync_values(to_jsonb(x));',
    $a$pay:=x.id; r:=app_private.sync_values(to_jsonb(x)); if x.payment_method is null then r:=r-'payment_method'; end if;$a$);
end $migration$;
commit;
