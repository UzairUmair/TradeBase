-- Local-command delivery boundary. No device is enabled by this migration.
-- 016 supplies app_private.assert_sync_device(uuid,uuid,bigint); calls fail closed
-- until that guard exists. Existing financial engines remain authoritative.
begin;
create table app_private.sync_command_receipts (
 business_id uuid not null references public.businesses, operation_id uuid not null,
 actor_user_id uuid not null references auth.users, device_id uuid not null,
 device_generation bigint not null, command text not null, payload jsonb not null,
 envelope jsonb not null, receipt jsonb not null, created_at timestamptz not null default clock_timestamp(),
 primary key(business_id,operation_id)
);
alter table app_private.sync_command_receipts enable row level security;
revoke all on app_private.sync_command_receipts from public,anon,authenticated;
create trigger sync_receipt_immutable before update or delete on app_private.sync_command_receipts
 for each row execute function app_private.financial_immutable();

-- Own-row IDs, timestamps, numbering and display snapshots are deliberately not
-- financial equality fields. Records below retain those authoritative values.
create function app_private.sync_values(r jsonb) returns jsonb
 language sql immutable set search_path=pg_catalog as $$
 select r - array['id','business_id','operation_id','created_at','updated_at','captured_at',
 'document_number','entry_number','business_snapshot','party_snapshot','warehouse_snapshot',
 'catalog_snapshot','financial_account_snapshot','snapshot_status','actor_user_id','version','lifecycle_order']
$$;
create function app_private.sync_identity(role text,kind text,entity uuid) returns jsonb
 language sql immutable set search_path=pg_catalog as $$
 select jsonb_build_object('role',role,'entityType',kind,'serverId',entity)
$$;
create function app_private.sync_effect(role text,p_values jsonb) returns jsonb
 language sql immutable set search_path=pg_catalog as $$ select jsonb_build_object('role',role,'values',p_values) $$;

create function app_private.sync_collect(b uuid,op uuid,cmd text,result jsonb) returns jsonb
 language plpgsql set search_path=pg_catalog as $$
declare identities jsonb:='[]'; effects jsonb:='[]'; records jsonb:='[]'; x record; r jsonb;
  role text; kind text; doc uuid; pay uuid; j uuid; ops uuid[]:=array[op]; walkin uuid;
begin
 if cmd='cash_sale' then
  ops:=ops||array[(result->>'invoice_operation_id')::uuid,(result->>'receipt_operation_id')::uuid];
  identities:=identities||jsonb_build_array(
   app_private.sync_identity('invoice_operation','operation',ops[2]),
   app_private.sync_identity('payment_operation','operation',ops[3]));
  if (result->>'walk_in')::boolean then walkin:=(result->>'party_id')::uuid; end if;
 end if;
 identities:=identities||jsonb_build_array(app_private.sync_identity('operation','operation',op));
 if cmd='business_init' then
  identities:=identities||jsonb_build_array(app_private.sync_identity('business','business',b));
  select jsonb_build_object('name',z.name,'currency_code',z.currency_code) into r from public.businesses z where z.id=b;
  effects:=effects||jsonb_build_array(app_private.sync_effect('business',r));
  select jsonb_build_array(jsonb_build_object('table','businesses','row',to_jsonb(z))) into records from public.businesses z where z.id=b;
  select coalesce(jsonb_agg(jsonb_build_object('table','ledger_accounts','row',to_jsonb(z)) order by z.key),'[]') into r from public.ledger_accounts z where z.business_id=b;
  records:=records||r;
  for x in select 'financial_accounts' t,'default_financial_account' role,'financial_account' kind,to_jsonb(a) r from public.financial_accounts a where a.business_id=b
   union all select 'warehouses','default_warehouse','warehouse',to_jsonb(w) from public.warehouses w where w.business_id=b
   union all select 'units','unit:'||u.short_name,'unit',to_jsonb(u) from public.units u where u.business_id=b
   union all select 'categories','category:'||c.kind||':'||c.name,'category',to_jsonb(c) from public.categories c where c.business_id=b
  loop
   identities:=identities||jsonb_build_array(app_private.sync_identity(x.role,x.kind,(x.r->>'id')::uuid));
   effects:=effects||jsonb_build_array(app_private.sync_effect(x.role,app_private.sync_values(x.r)));
   records:=records||jsonb_build_array(jsonb_build_object('table',x.t,'row',x.r));
  end loop;
  select jsonb_object_agg(s.key,case s.key when 'default_warehouse_id' then to_jsonb('@default_warehouse'::text)
   when 'default_financial_account_id' then to_jsonb('@default_financial_account'::text) else s.value_json end) into r from public.business_settings s where s.business_id=b;
  effects:=effects||jsonb_build_array(app_private.sync_effect('settings',r));
  select coalesce(jsonb_agg(jsonb_build_object('table','business_settings','row',to_jsonb(s)) order by s.key),'[]') into r from public.business_settings s where s.business_id=b;
  records:=records||r;
 elsif cmd in ('customer_create','supplier_create','catalog_create') then
  kind:=case cmd when 'customer_create' then 'customer' when 'supplier_create' then 'supplier' else 'catalog_item' end;
  identities:=identities||jsonb_build_array(app_private.sync_identity('entity',kind,(result->>'id')::uuid));
  effects:=effects||jsonb_build_array(app_private.sync_effect('entity',app_private.sync_values(result)));
  records:=records||jsonb_build_array(jsonb_build_object('table',case kind when 'customer' then 'customers' when 'supplier' then 'suppliers' else 'catalog_items' end,'row',result));
 end if;
 for x in select d.* from public.financial_documents d where d.business_id=b and d.operation_id=any(ops) loop
  doc:=x.id; r:=app_private.sync_values(to_jsonb(x));
  if x.party_id=walkin then r:=r||jsonb_build_object('party_id',null,'party_type',null); end if;
  identities:=identities||jsonb_build_array(app_private.sync_identity('document',x.kind,x.id));
  effects:=effects||jsonb_build_array(app_private.sync_effect('document',r));
  records:=records||jsonb_build_array(jsonb_build_object('table','financial_documents','row',to_jsonb(x)));
 end loop;
  for x in select i.* from public.financial_document_items i where i.business_id=b and i.document_id=doc loop
   role:='item:'||x.catalog_item_id::text;
  identities:=identities||jsonb_build_array(app_private.sync_identity(role,'document_item',x.id));
  effects:=effects||jsonb_build_array(app_private.sync_effect(role,app_private.sync_values(to_jsonb(x))-'document_id'));
  records:=records||jsonb_build_array(jsonb_build_object('table','financial_document_items','row',to_jsonb(x)));
 end loop;
 for x in select p.* from public.payments p where p.business_id=b and p.operation_id=any(ops) loop
  pay:=x.id; r:=app_private.sync_values(to_jsonb(x));
  if x.party_id=walkin then r:=r||jsonb_build_object('party_id',null,'party_type',null); end if;
  identities:=identities||jsonb_build_array(app_private.sync_identity('payment','payment',x.id));
  effects:=effects||jsonb_build_array(app_private.sync_effect('payment',r));
  records:=records||jsonb_build_array(jsonb_build_object('table','payments','row',to_jsonb(x)));
 end loop;
 for x in select a.* from public.payment_allocations a where a.business_id=b and a.payment_id=pay loop
  role:='allocation:'||case when x.document_id=doc then 'document' else x.document_id::text end;
  identities:=identities||jsonb_build_array(app_private.sync_identity(role,'payment_allocation',x.id));
  effects:=effects||jsonb_build_array(app_private.sync_effect(role,jsonb_build_object('document_id',case when x.document_id=doc then '@document' else x.document_id::text end,'amount_minor',x.amount_minor)));
  records:=records||jsonb_build_array(jsonb_build_object('table','payment_allocations','row',to_jsonb(x)));
 end loop;
 for x in select e.* from public.journal_entries e where e.business_id=b and e.operation_id=any(ops) loop
  role:=case when cmd='cash_sale' and x.operation_id=ops[3] then 'payment_journal' else 'journal' end;
  identities:=identities||jsonb_build_array(app_private.sync_identity(role,'journal',x.id));
  select coalesce(jsonb_agg(to_jsonb(z) order by z.account_key,z.party_type,z.party_id,z.financial_account_id),'[]') into r from (
   select l.account_key,case when l.party_id=walkin then null else l.party_type end party_type,
    case when l.party_id=walkin then null else l.party_id end party_id,l.financial_account_id,
    sum(l.debit_minor)::bigint debit_minor,sum(l.credit_minor)::bigint credit_minor
   from public.journal_lines l where l.business_id=b and l.journal_entry_id=x.id
   group by l.account_key,case when l.party_id=walkin then null else l.party_type end,
    case when l.party_id=walkin then null else l.party_id end,l.financial_account_id
  ) z;
  effects:=effects||jsonb_build_array(app_private.sync_effect(role,jsonb_build_object('transaction_date',x.transaction_date,'state',x.state,'lines',r)));
  records:=records||jsonb_build_array(jsonb_build_object('table','journal_entries','row',to_jsonb(x)));
  select coalesce(jsonb_agg(jsonb_build_object('table','journal_lines','row',to_jsonb(l)) order by l.id),'[]') into r from public.journal_lines l where l.business_id=b and l.journal_entry_id=x.id;
  records:=records||r;
 end loop;
 for x in select m.* from public.stock_movements m where m.business_id=b and m.operation_id=any(ops) loop
  role:='stock:'||x.catalog_item_id::text||':'||x.warehouse_id::text;
  effects:=effects||jsonb_build_array(app_private.sync_effect(role,app_private.sync_values(to_jsonb(x))));
  records:=records||jsonb_build_array(jsonb_build_object('table','stock_movements','row',to_jsonb(x)));
  select jsonb_build_object('table','stock_balances','row',to_jsonb(s)) into r from public.stock_balances s
   where s.business_id=b and s.catalog_item_id=x.catalog_item_id and s.warehouse_id=x.warehouse_id;
  records:=records||jsonb_build_array(r);
 end loop;
 if cmd='purchase' then
   for x in select c.* from public.catalog_items c join public.financial_document_items i on i.business_id=c.business_id and i.catalog_item_id=c.id where i.business_id=b and i.document_id=doc loop
   effects:=effects||jsonb_build_array(app_private.sync_effect('purchase_price:'||x.id::text,jsonb_build_object('purchase_price_minor',x.purchase_price_minor)));
   records:=records||jsonb_build_array(jsonb_build_object('table','catalog_items','row',to_jsonb(x)));
  end loop;
 end if;
 select jsonb_agg(v order by v->>'role') into identities from jsonb_array_elements(identities) v;
 select coalesce(jsonb_agg(v order by v->>'role'),'[]') into effects from jsonb_array_elements(effects) v;
 return jsonb_build_object('identities',identities,'effects',effects,'records',records);
end $$;

create function public.sync_post_command(business_id uuid,operation_id uuid,command text,payload jsonb,envelope jsonb)
 returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare b uuid:=business_id; op uuid:=operation_id; cmd text:=command; p jsonb:=payload; env jsonb:=envelope;
 actor uuid:=auth.uid(); device uuid; generation bigint; saved app_private.sync_command_receipts%rowtype;
 result jsonb; receipt jsonb; collected jsonb; binding jsonb; ident jsonb; x jsonb; entity uuid; table_name text;
begin
 perform app_private.financial_keys(env,array['schemaVersion','accountId','businessId','operationId','localCommandType','payloadHash','deviceId','deviceGeneration','bindings']);
 if actor is null or b is null or op is null or cmd is null or p is null
  or env->'schemaVersion' is distinct from '1'::jsonb or env->>'accountId' is distinct from actor::text
  or env->>'businessId' is distinct from b::text or env->>'operationId' is distinct from op::text
  or coalesce(env->>'payloadHash','')!~'^[a-f0-9]{64}$' or coalesce(env->>'localCommandType','')=''
  or jsonb_typeof(env->'bindings') is distinct from 'array' then raise exception 'Invalid synchronization envelope' using errcode='22023'; end if;
 device:=(env->>'deviceId')::uuid; generation:=app_private.financial_int(env,'deviceGeneration',1);
 if device is null then raise exception 'Device required' using errcode='42501'; end if;
 -- Same lock order for delivery and receipt reads. 016 must check live entitlement.
 perform 1 from public.businesses z where z.id=b for update;
 perform app_private.assert_sync_device(b,device,generation);
 if not coalesce(app_private.can_manage(b),false) or not coalesce(app_private.role_has_capability(b,'trusted_data'),false) then
  raise exception 'Enabled owner or admin required' using errcode='42501'; end if;
 select * into saved from app_private.sync_command_receipts s where s.business_id=b and s.operation_id=op;
 if found then
  if saved.actor_user_id<>actor or saved.device_id<>device or saved.device_generation<>generation or saved.command<>cmd or saved.payload<>p or saved.envelope<>env then
   raise exception 'Synchronization idempotency collision' using errcode='22023'; end if;
  return saved.receipt;
 end if;
 perform app_private.require_active_business(b);
 if exists(select 1 from public.operations o where o.business_id=b and o.id=op)
  or exists(select 1 from app_private.master_create_receipts m where m.business_id=b and m.operation_id=op) then
  raise exception 'Operation already exists outside synchronization' using errcode='22023'; end if;
   if cmd not in ('business_init','customer_create','supplier_create','catalog_create','owner_contribution','purchase','invoice','cash_sale','receipt','supplier_payment','refund','expense','sales_return','purchase_return') then
  raise exception 'Unsupported synchronization command' using errcode='22023'; end if;
 if env->>'localCommandType' is distinct from (case cmd when 'business_init' then 'business.create'
  when 'customer_create' then 'customer.create' when 'supplier_create' then 'supplier.create' when 'catalog_create' then 'catalog.create'
  when 'owner_contribution' then 'capital.contribute' when 'purchase' then 'purchase.post'
  when 'invoice' then 'invoice.post' when 'cash_sale' then 'invoice.post'
   when 'receipt' then 'payment.post' when 'supplier_payment' then 'payment.post' when 'refund' then 'refund.post'
   when 'expense' then 'expense.post' when 'sales_return' then 'sales_return.post' when 'purchase_return' then 'purchase_return.post' end) then raise exception 'Local command mismatch' using errcode='22023'; end if;
 if cmd='business_init' then
  perform app_private.financial_keys(p,array['name','warehouse','units','categories','profile','preferences','default_tax_rate_bps']);
  if exists(select 1 from public.warehouses w where w.business_id=b) or exists(select 1 from public.units u where u.business_id=b)
   or exists(select 1 from public.categories c where c.business_id=b) then raise exception 'Initialization requires empty cloud masters'; end if;
  if jsonb_typeof(p->'units') is distinct from 'array' or jsonb_typeof(p->'categories') is distinct from 'array' then raise exception 'Seed arrays required'; end if;
  result:=public.post_command(b,op,'setup',jsonb_build_object('name',p->'name'));
  perform public.create_master_idempotent(b,gen_random_uuid(),'warehouses',gen_random_uuid(),p->'warehouse');
  for x in select value from jsonb_array_elements(p->'units') loop perform public.create_master(b,'units',gen_random_uuid(),x); end loop;
  for x in select value from jsonb_array_elements(p->'categories') loop perform public.create_master(b,'categories',gen_random_uuid(),x); end loop;
  perform public.create_master(b,'business_settings',gen_random_uuid(),jsonb_build_object('key','business_profile','value_json',p->'profile'));
  perform public.create_master(b,'business_settings',gen_random_uuid(),jsonb_build_object('key','invoice_preferences','value_json',p->'preferences'));
  perform public.create_master(b,'business_settings',gen_random_uuid(),jsonb_build_object('key','default_tax_rate_bps','value_json',p->'default_tax_rate_bps'));
  perform public.create_master(b,'business_settings',gen_random_uuid(),'{"key":"negative_stock_allowed","value_json":false}');
  perform public.create_master(b,'business_settings',gen_random_uuid(),'{"key":"default_payment_method","value_json":"cash"}');
  perform public.create_master(b,'business_settings',gen_random_uuid(),jsonb_build_object('key','default_financial_account_id','value_json',result->'id'));
  select w.id into entity from public.warehouses w where w.business_id=b and w.is_default;
  perform public.create_master(b,'business_settings',gen_random_uuid(),jsonb_build_object('key','default_warehouse_id','value_json',entity));
 elsif cmd in ('customer_create','supplier_create','catalog_create') then
  table_name:=case cmd when 'customer_create' then 'customers' when 'supplier_create' then 'suppliers' else 'catalog_items' end;
  result:=public.create_master_idempotent(b,op,table_name,gen_random_uuid(),p);
 else
  result:=public.post_command(b,op,cmd,p);
  if cmd='purchase' then
   -- Match the local purchase service's explicit last purchase-price side effect.
   update public.catalog_items c set purchase_price_minor=i.unit_price_minor
    from public.financial_document_items i where i.business_id=b and i.document_id=(result->>'id')::uuid and c.business_id=b and c.id=i.catalog_item_id;
  end if;
 end if;
 collected:=app_private.sync_collect(b,op,cmd,result);
 if exists(select 1 from jsonb_array_elements(env->'bindings') v group by v->>'role' having count(*)>1)
  or exists(select 1 from jsonb_array_elements(env->'bindings') v group by v->>'entityType',v->>'localId' having count(*)>1) then raise exception 'Duplicate identity binding'; end if;
 for binding in select value from jsonb_array_elements(env->'bindings') loop
  perform app_private.financial_keys(binding,array['role','entityType','localId']);
  if coalesce(binding->>'localId','')='' then raise exception 'Local identity required'; end if;
  select value into ident from jsonb_array_elements(collected->'identities') where value->>'role'=binding->>'role' and value->>'entityType'=binding->>'entityType';
  if ident is null then raise exception 'Unknown authoritative identity role'; end if;
 end loop;
 receipt:=jsonb_build_object('receiptVersion',1,'serverRevision',gen_random_uuid()::text,
  'accountId',actor,'businessId',b,'operationId',op,'command',cmd,'payload',p,'envelope',env,'result',result)||collected;
 insert into app_private.sync_command_receipts values(b,op,actor,device,generation,cmd,p,env,receipt,clock_timestamp());
 return receipt;
end $$;

create function public.sync_command_receipt(business_id uuid,operation_id uuid,device_id uuid,device_generation bigint)
 returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare b uuid:=business_id; op uuid:=operation_id; device uuid:=device_id; generation bigint:=device_generation; saved app_private.sync_command_receipts%rowtype;
begin
 perform 1 from public.businesses z where z.id=b for update;
 perform app_private.assert_sync_device(b,device,generation);
 if auth.uid() is null or not coalesce(app_private.can_manage(b),false) or not coalesce(app_private.role_has_capability(b,'trusted_data'),false) then raise exception 'Enabled owner or admin required' using errcode='42501'; end if;
 select * into saved from app_private.sync_command_receipts s where s.business_id=b and s.operation_id=op;
 if not found then return null; end if;
 if saved.actor_user_id<>auth.uid() or saved.device_id is distinct from device or saved.device_generation is distinct from generation then raise exception 'Receipt scope mismatch' using errcode='42501'; end if;
 return saved.receipt;
end $$;
revoke all on function public.sync_post_command(uuid,uuid,text,jsonb,jsonb),public.sync_command_receipt(uuid,uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.sync_post_command(uuid,uuid,text,jsonb,jsonb),public.sync_command_receipt(uuid,uuid,uuid,bigint) to authenticated;
revoke all on function app_private.sync_values(jsonb),app_private.sync_identity(text,text,uuid),app_private.sync_effect(text,jsonb),app_private.sync_collect(uuid,uuid,text,jsonb) from public,anon,authenticated;
commit;
