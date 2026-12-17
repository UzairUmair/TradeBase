-- Apply after financial-terms.sql. Legacy expenses keep a null recovery field.
begin;
alter table public.financial_documents add column expense_details jsonb
  check (expense_details is null or (kind = 'expense' and jsonb_typeof(expense_details) = 'object'));

do $migration$
declare definition text; patch record;
begin
  definition := pg_get_functiondef('app_private.post_command_v1(uuid,uuid,text,jsonb)'::regprocedure);
  for patch in select * from (values
    ($a$financial_keys(p,array['transaction_date','financial_account_id','amount_minor','reason']);$a$,
     $a$financial_keys(p,array['transaction_date','financial_account_id','amount_minor','reason','expense_details']);
   if p ? 'expense_details' then
     if cmd <> 'expense' or jsonb_typeof(p->'expense_details') is distinct from 'object' then
       raise exception 'Invalid expense details' using errcode='22023';
     end if;
     if (select count(*) from jsonb_object_keys(p->'expense_details')) <> 5
       or not ((p->'expense_details') ?& array['number','category_id','payee','description','created_at'])
       or jsonb_typeof(p->'reason') is distinct from 'string'
       or char_length(btrim(p->>'reason')) not between 1 and 512
       or jsonb_typeof(p#>'{expense_details,number}') is distinct from 'string'
       or (p#>>'{expense_details,number}') !~ '^[A-Z0-9-]{1,96}$'
       or jsonb_typeof(p#>'{expense_details,payee}') is distinct from 'string'
       or char_length(p#>>'{expense_details,payee}') > 512
       or jsonb_typeof(p#>'{expense_details,description}') is distinct from 'string'
       or char_length(p#>>'{expense_details,description}') > 4000
       or jsonb_typeof(p#>'{expense_details,created_at}') is distinct from 'string'
       or (p#>>'{expense_details,created_at}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?Z$'
       or not isfinite((p#>>'{expense_details,created_at}')::timestamptz)
       or jsonb_typeof(p#>'{expense_details,category_id}') not in ('null','string')
       or (p#>>'{expense_details,category_id}' is not null and not exists (
         select from public.categories c where c.business_id=b
           and c.id=(p#>>'{expense_details,category_id}')::uuid and c.kind='expense'
       )) then raise exception 'Invalid expense details' using errcode='22023'; end if;
   end if;$a$),
    ($a$kind,transaction_date,total_minor) values(entity,b,op,'expense',dt,total)$a$,
     $a$kind,transaction_date,total_minor,expense_details)
       values(entity,b,op,'expense',dt,total,case when p ? 'expense_details'
         then (p->'expense_details')||jsonb_build_object('title',p->>'reason','financial_account_id',account) end)$a$)
  ) as patches(before_sql,after_sql) loop
    if cardinality(string_to_array(definition,patch.before_sql)) <> 2 then
      raise exception 'Unexpected expense posting definition';
    end if;
    definition := replace(definition,patch.before_sql,patch.after_sql);
  end loop;
  execute definition;

  definition := pg_get_functiondef('app_private.sync_collect_v1(uuid,uuid,text,jsonb)'::regprocedure);
  if cardinality(string_to_array(definition,$a$if x.due_date is null then r:=r-'due_date'; end if;$a$)) <> 2 then
    raise exception 'Unexpected expense receipt definition';
  end if;
  execute replace(definition,
    $a$if x.due_date is null then r:=r-'due_date'; end if;$a$,
    $a$if x.due_date is null then r:=r-'due_date'; end if;
       if x.expense_details is null then r:=r-'expense_details'; end if;$a$);
  if to_regprocedure('app_private.require_sync_financial_pilot_command(uuid,uuid,bigint,uuid,text)') is not null then
    definition := pg_get_functiondef('app_private.require_sync_financial_pilot_command(uuid,uuid,bigint,uuid,text)'::regprocedure);
    if cardinality(string_to_array(definition,$a$'supplier_create','catalog_create','account_create'$a$)) <> 2 then
      raise exception 'Unexpected financial command gate definition';
    end if;
    -- Category creation already validates tenant membership, device authority and
    -- the supported category kinds. Keep all existing gate checks in place.
    execute replace(definition,$a$'supplier_create','catalog_create','account_create'$a$,
      $a$'supplier_create','catalog_create','account_create','category_create'$a$);
  end if;
end $migration$;

commit;
