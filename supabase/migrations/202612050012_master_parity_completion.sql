-- Additive completion of 006; numbering remains owned by 011.
begin;
create table app_private.master_create_receipts (
 business_id uuid not null references public.businesses(id), operation_id uuid not null,
 table_name text not null, entity_id uuid not null, payload jsonb not null,
 actor_user_id uuid not null references auth.users(id), result jsonb not null,
 created_at timestamptz not null default clock_timestamp(), primary key(business_id,operation_id)
);
revoke all on app_private.master_create_receipts from public,anon,authenticated;
create trigger master_receipt_immutable before update or delete on app_private.master_create_receipts
 for each row execute function app_private.financial_immutable();
create table public.master_audit (
 id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id),
 entity_type text not null, entity_id uuid not null,
 action text not null check(action in ('create','update','archive','restore')),
 actor_user_id uuid references auth.users(id), before_snapshot jsonb, after_snapshot jsonb not null,
 created_at timestamptz not null default clock_timestamp()
);
create index master_audit_entity_history on public.master_audit(business_id,entity_type,entity_id,created_at,id);
alter table public.master_audit enable row level security;
revoke all on public.master_audit from public,anon,authenticated;
grant select on public.master_audit to authenticated;
create policy master_audit_read on public.master_audit for select to authenticated using(app_private.can_read_financial(business_id));
create policy restricted_role_guard on public.master_audit as restrictive for all to authenticated
 using(app_private.role_has_capability(business_id,'trusted_data'))
 with check(app_private.role_has_capability(business_id,'trusted_data'));
create trigger master_audit_immutable before update or delete on public.master_audit for each row execute function app_private.financial_immutable();
create function app_private.capture_master_audit() returns trigger
language plpgsql security definer set search_path='' as $$
declare previous jsonb; current_row jsonb:=to_jsonb(new); verb text;
begin
 if tg_op='UPDATE' then previous:=to_jsonb(old); end if;
 verb:=case when tg_op='INSERT' then 'create'
  when previous->>'archived_at' is null and current_row->>'archived_at' is not null then 'archive'
  when previous->>'archived_at' is not null and current_row->>'archived_at' is null then 'restore' else 'update' end;
 insert into public.master_audit(business_id,entity_type,entity_id,action,actor_user_id,before_snapshot,after_snapshot)
 values(new.business_id,tg_table_name,new.id,verb,auth.uid(),previous,current_row);
 return new;
end $$;
revoke all on function app_private.capture_master_audit() from public,anon,authenticated;

-- Keep original create_master/update_master signatures and semantics intact.
create function public.create_master_idempotent(business_id uuid,operation_id uuid,table_name text,id uuid,fields jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b uuid:=business_id; op uuid:=operation_id; t text:=table_name; entity uuid:=id;
 receipt app_private.master_create_receipts%rowtype; result jsonb; cols text; vals text; allowed text[]; k text;
begin
 if b is null or op is null or entity is null or t is null or jsonb_typeof(fields) is distinct from 'object' then
  raise exception 'Master create arguments required' using errcode='22023'; end if;
 perform 1 from public.businesses x where x.id=b for update;
 perform 1 from public.business_members m where m.business_id=b and m.user_id=auth.uid() and m.active for share;
 if not coalesce(app_private.role_has_capability(b,'trusted_data'),false) then raise exception 'Active enabled membership required' using errcode='42501'; end if;
 select * into receipt from app_private.master_create_receipts r where r.business_id=b and r.operation_id=op;
 if found then
  if receipt.table_name<>t or receipt.entity_id<>entity or receipt.payload<>fields then
   raise exception 'Master idempotency key collision' using errcode='22023'; end if;
  return receipt.result;
 end if;
 perform app_private.require_command_access(b,'master_write');
 if t in ('categories','units','business_settings','catalog_variant_links') then
  result:=public.create_master(b,t,entity,fields);
 else
  allowed:=case t
   when 'customers' then array['name','code','contact_person','phone','email','address','city','category_id','credit_limit_minor','credit_days','notes']
   when 'suppliers' then array['name','code','contact_person','phone','email','address','city','category_id','payment_terms_days','notes']
   when 'warehouses' then array['name','address','city','is_default']
   when 'catalog_items' then array['name','kind','sku','barcode','category_id','unit_id','description','image_uri','purchase_price_minor','retail_price_minor','wholesale_price_minor','minimum_price_minor','tax_rate_bps','low_stock_milli','tracks_inventory'] end;
  if allowed is null or exists(select 1 from jsonb_object_keys(fields) x where not(x=any(allowed))) then
   raise exception 'Unsupported master creation fields' using errcode='22023'; end if;
  for k in select jsonb_object_keys(fields) loop
   if k like '%_minor' or k in ('low_stock_milli','tax_rate_bps','credit_days','payment_terms_days') then
    if jsonb_typeof(fields->k) is distinct from 'number' or fields->>k !~ '^[0-9]+$' then
     raise exception 'Nonnegative JSON integer required' using errcode='22023'; end if;
    if (fields->>k)::numeric>9007199254740991 then raise exception 'Integer exceeds client precision' using errcode='22023'; end if;
   end if;
  end loop;
  select string_agg(format('%I',x),','),string_agg(format('r.%I',x),',') into cols,vals from jsonb_object_keys(fields) x;
  execute format('insert into public.%1$I (business_id,id%2$s) select $2,$3%3$s from jsonb_populate_record(null::public.%1$I,$1) r returning to_jsonb(%1$I)',
   t,case when cols is null then '' else ','||cols end,case when vals is null then '' else ','||vals end)
   into result using fields,b,entity;
 end if;
 insert into app_private.master_create_receipts(business_id,operation_id,table_name,entity_id,payload,actor_user_id,result) values(b,op,t,entity,fields,auth.uid(),result);
 return result;
end $$;
revoke all on function public.create_master_idempotent(uuid,uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.create_master_idempotent(uuid,uuid,text,uuid,jsonb) to authenticated;

alter table public.financial_accounts add column archived_at timestamptz,
 add column created_at timestamptz, add column updated_at timestamptz,
 add column version bigint not null default 1 check(version between 1 and 9007199254740991);
-- Unknown legacy timestamps stay NULL; never backfill invented creation history.
alter table public.financial_accounts alter column created_at set default clock_timestamp();
alter table public.financial_accounts alter column updated_at set default clock_timestamp();
create function app_private.financial_account_master_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.businesses b where b.id=new.business_id for update;
 if auth.uid() is not null or current_setting('role') in ('authenticated','anon') then
  perform app_private.require_command_access(new.business_id,'account_create');
 elsif exists(select 1 from public.businesses b where b.id=new.business_id and b.archived_at is not null) then
  raise exception 'Business is archived' using errcode='55000'; end if;
 if tg_op='INSERT' then
  if new.archived_at is not null or new.version<>1 then raise exception 'Account must start active at version 1' using errcode='23514'; end if;
 else
  if (new.id,new.business_id,new.ledger_key,new.created_at,new.version) is distinct from (old.id,old.business_id,old.ledger_key,old.created_at,old.version) then
   raise exception 'Account identity and version are server controlled' using errcode='23514'; end if;
  if old.archived_at is not null and new.archived_at is not null then raise exception 'Restore account before editing' using errcode='55000'; end if;
  if new.account_type<>old.account_type and exists(select 1 from public.journal_lines l where l.business_id=old.business_id and l.financial_account_id=old.id) then
   raise exception 'Account type fixed after history' using errcode='23514'; end if;
  if old.archived_at is null and new.archived_at is not null then
   if exists(select 1 from public.business_settings s where s.business_id=new.business_id and s.key='default_financial_account_id' and s.value_json#>>'{}'=new.id::text) then
    raise exception 'Change default account before archiving' using errcode='23514'; end if;
   if exists(select 1 from public.journal_lines l join public.journal_entries e on e.business_id=l.business_id and e.id=l.journal_entry_id
    where l.business_id=new.business_id and l.financial_account_id=new.id and e.state='draft') or
    (select coalesce(sum(l.debit_minor::numeric-l.credit_minor),0) from public.journal_lines l join public.journal_entries e
     on e.business_id=l.business_id and e.id=l.journal_entry_id where l.business_id=new.business_id and l.financial_account_id=new.id and e.state='posted')<>0 then
    raise exception 'Settle account balance and drafts before archiving' using errcode='23514'; end if;
  end if;
  new.version:=old.version+1;
 end if;
 new.updated_at:=clock_timestamp();
 return new;
end $$;
create trigger financial_account_master_guard before insert or update on public.financial_accounts for each row execute function app_private.financial_account_master_guard();
revoke all on function app_private.financial_account_master_guard() from public,anon,authenticated;
create function public.update_financial_account(business_id uuid,id uuid,expected_version bigint,patch jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b uuid:=business_id; entity uuid:=id; saved public.financial_accounts%rowtype; result jsonb;
begin
 perform app_private.require_command_access(b,'account_create');
 if not coalesce(app_private.role_has_capability(b,'trusted_data'),false) then raise exception 'Role is not enabled' using errcode='42501'; end if;
 if expected_version is null or expected_version<1 or jsonb_typeof(patch) is distinct from 'object' or patch='{}'::jsonb
  or exists(select 1 from jsonb_object_keys(patch) x where x not in ('name','account_type','archived')) then
  raise exception 'Version and allowlisted account patch required' using errcode='22023'; end if;
 select * into saved from public.financial_accounts a where a.business_id=b and a.id=entity for update;
 if not found then raise exception 'Account unavailable' using errcode='42501'; end if;
 if saved.version<>expected_version then raise exception 'Account version conflict' using errcode='40001'; end if;
 if patch ? 'archived' and jsonb_typeof(patch->'archived') is distinct from 'boolean' then raise exception 'Boolean archived required' using errcode='22023'; end if;
 if patch ? 'name' and jsonb_typeof(patch->'name') is distinct from 'string' then raise exception 'Text name required' using errcode='22023'; end if;
 if patch ? 'account_type' and jsonb_typeof(patch->'account_type') is distinct from 'string' then raise exception 'Text account type required' using errcode='22023'; end if;
 update public.financial_accounts a set name=case when patch ? 'name' then patch->>'name' else a.name end,
  account_type=case when patch ? 'account_type' then patch->>'account_type' else a.account_type end,
  archived_at=case when patch ? 'archived' then case when (patch->>'archived')::boolean then clock_timestamp() else null end else a.archived_at end
  where a.business_id=b and a.id=entity returning to_jsonb(a) into result;
 return result;
end $$;
revoke all on function public.update_financial_account(uuid,uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.update_financial_account(uuid,uuid,bigint,jsonb) to authenticated;
-- Common insertion boundary covers transfers, corrections and legacy commands.
-- Restore an archived account before posting new activity against its history.
create function app_private.active_financial_account_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.financial_account_id is null then return new; end if;
 perform 1 from public.businesses b where b.id=new.business_id for update;
 if exists(select 1 from public.financial_accounts a where a.business_id=new.business_id and a.id=new.financial_account_id and a.archived_at is not null) then
  raise exception 'Active financial account required' using errcode='23514'; end if;
 return new;
end $$;
create trigger zz_active_financial_account before insert on public.journal_lines for each row execute function app_private.active_financial_account_guard();
create trigger zz_active_financial_account before insert on public.payments for each row execute function app_private.active_financial_account_guard();
revoke all on function app_private.active_financial_account_guard() from public,anon,authenticated;
do $$ declare t text; begin
 foreach t in array array['customers','suppliers','warehouses','catalog_items','categories','units','business_settings','catalog_variant_links','financial_accounts'] loop
  execute format('create trigger master_audit_capture after insert or update on public.%I for each row execute function app_private.capture_master_audit()',t);
 end loop;
end $$;
commit;
