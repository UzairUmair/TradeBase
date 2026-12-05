-- Phase 3B lifecycle. Keep the Phase 3A command implementation intact.
begin;

alter table public.businesses add column archived_at timestamptz,
  add column version bigint not null default 1 check (version > 0);
do $$ declare t text; begin
  foreach t in array array['customers','suppliers','warehouses','catalog_items'] loop
    execute format('alter table public.%I add column version bigint not null default 1 check (version > 0)',t);
  end loop;
end $$;

create table public.lifecycle_audit (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  entity_type text not null, entity_id uuid not null,
  action text not null check(action in ('archive','restore')),
  version bigint not null, actor_user_id uuid not null references auth.users(id),
  reason text not null check(length(btrim(reason)) between 1 and 1000),
  created_at timestamptz not null default now(),
  unique(business_id,entity_type,entity_id,version)
);
alter table public.lifecycle_audit enable row level security;
revoke all on public.lifecycle_audit from public,anon,authenticated;
grant select on public.lifecycle_audit to authenticated;
create policy lifecycle_member_read on public.lifecycle_audit for select to authenticated
  using(app_private.is_member(business_id));
create trigger lifecycle_audit_immutable before update or delete on public.lifecycle_audit
  for each row execute function app_private.financial_immutable();

-- A private, transaction-scoped permit cannot be forged with a request GUC.
create table app_private.lifecycle_permits (
  transaction_id bigint not null, business_id uuid not null, entity_type text not null,
  entity_id uuid not null, primary key(transaction_id,business_id,entity_type,entity_id)
);
revoke all on app_private.lifecycle_permits from public,anon,authenticated;

create function app_private.require_active_business(b uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare archived timestamptz;
begin
  if not coalesce(app_private.is_member(b),false) then
    raise exception 'Active membership required' using errcode='42501';
  end if;
  select x.archived_at into archived from public.businesses x where x.id=b for update;
  if not found then raise exception 'Business unavailable' using errcode='42501'; end if;
  perform 1 from public.business_members m where m.business_id=b and m.user_id=auth.uid() and m.active for share;
  if not coalesce(app_private.is_member(b),false) then
    raise exception 'Active membership required' using errcode='42501';
  end if;
  if archived is not null then raise exception 'Business is archived' using errcode='55000'; end if;
end $$;

-- All new commands must enter here AFTER checking an already-committed retry.
-- New business roles remain unassignable until their complete read surfaces exist.
create function app_private.require_command_access(b uuid,cmd text) returns void
language plpgsql security definer set search_path = '' as $$
declare actor_role text;
begin
  perform app_private.require_active_business(b);
  select m.role into actor_role from public.business_members m
    where m.business_id=b and m.user_id=auth.uid() and m.active;
  if actor_role is null or actor_role not in ('owner','admin','member') then
    raise exception 'Role is not enabled' using errcode='42501';
  end if;
  if cmd is null or cmd not in ('master_write','attachment_write','setup','owner_contribution','owner_withdrawal',
    'purchase','invoice','receipt','supplier_payment','advance_application','refund','expense',
    'sales_return','opening','opening_settlement','period_close','period_reopen','correct',
    'account_create','account_transfer','account_transfer_reversal','cash_sale','opening_stock',
    'stock_adjustment','stock_transfer','stock_reconcile','purchase_return') then
    raise exception 'Unsupported command: %',cmd using errcode='22023';
  end if;
  if actor_role='member' and cmd in ('setup','owner_contribution','owner_withdrawal','opening',
    'period_close','period_reopen','correct','account_create','account_transfer','account_transfer_reversal',
    'opening_stock','stock_adjustment','stock_transfer','stock_reconcile','purchase_return') then
    raise exception 'Owner or admin required' using errcode='42501';
  end if;
end $$;

-- Suitable for the categories/units migration too: requires archived_at/version.
create function app_private.master_lifecycle_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare permitted boolean;
begin
  -- Migration/fixture writers have no JWT; API roles always pass membership checks.
  if auth.uid() is not null or pg_catalog.current_setting('role') in ('authenticated','anon') then
    perform app_private.require_command_access(new.business_id,'master_write');
  else
    perform 1 from public.businesses b where b.id=new.business_id for update;
    if exists(select 1 from public.businesses b where b.id=new.business_id and b.archived_at is not null) then
      raise exception 'Business is archived' using errcode='55000';
    end if;
  end if;
  select exists(select 1 from app_private.lifecycle_permits p where
    p.transaction_id=pg_catalog.txid_current() and p.business_id=new.business_id
    and p.entity_type=tg_table_name and p.entity_id=new.id) into permitted;
  if tg_op='INSERT' then
    if new.archived_at is not null or new.version<>1 then
      raise exception 'New masters must be active at version 1' using errcode='23514';
    end if;
  else
    if new.id is distinct from old.id or new.business_id is distinct from old.business_id then
      raise exception 'Master identity is immutable' using errcode='23514';
    end if;
    if not permitted and (old.archived_at is not null or new.archived_at is distinct from old.archived_at) then
      raise exception 'Use lifecycle RPC to archive or restore' using errcode='42501';
    end if;
    if new.version<>old.version then raise exception 'Version is server controlled' using errcode='23514'; end if;
    new.version:=old.version+1;
    if tg_table_name='catalog_items' and (to_jsonb(new)->>'kind') is distinct from (to_jsonb(old)->>'kind')
      and (exists(select 1 from public.financial_document_items i where i.business_id=old.business_id and i.catalog_item_id=old.id)
        or exists(select 1 from public.stock_movements s where s.business_id=old.business_id and s.catalog_item_id=old.id)) then
      raise exception 'Catalog kind is immutable after history' using errcode='23514';
    end if;
  end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['customers','suppliers','warehouses','catalog_items'] loop
    execute format('create trigger lifecycle_guard before insert or update on public.%I for each row execute function app_private.master_lifecycle_guard()',t);
  end loop;
end $$;

create function app_private.business_lifecycle_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.archived_at is distinct from old.archived_at and not exists (
    select 1 from app_private.lifecycle_permits p where p.transaction_id=pg_catalog.txid_current()
      and p.business_id=old.id and p.entity_type='businesses' and p.entity_id=old.id) then
    raise exception 'Use lifecycle RPC to archive or restore' using errcode='42501';
  end if;
  if new.version<>old.version then raise exception 'Version is server controlled' using errcode='23514'; end if;
  new.version:=old.version+1;
  return new;
end $$;
create trigger lifecycle_guard before update on public.businesses
  for each row execute function app_private.business_lifecycle_guard();

create function public.set_business_archived(p_business_id uuid,p_archived boolean,p_expected_version bigint,p_reason text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare current_row public.businesses%rowtype; next_version bigint;
begin
  if not coalesce(app_private.can_manage(p_business_id),false) then raise exception 'Management denied' using errcode='42501'; end if;
  select * into current_row from public.businesses where id=p_business_id for update;
  if not coalesce(app_private.can_manage(p_business_id),false) then raise exception 'Management denied' using errcode='42501'; end if;
  if p_archived is null or coalesce(length(btrim(p_reason)),0) not between 1 and 1000 then
    raise exception 'Archive state and reason required' using errcode='22023'; end if;
  if p_expected_version is distinct from current_row.version then raise exception 'Stale business version' using errcode='40001'; end if;
  if p_archived=(current_row.archived_at is not null) then return current_row.version; end if;
  insert into app_private.lifecycle_permits values(pg_catalog.txid_current(),p_business_id,'businesses',p_business_id);
  update public.businesses set archived_at=case when p_archived then pg_catalog.clock_timestamp() else null end
    where id=p_business_id returning version into next_version;
  delete from app_private.lifecycle_permits where transaction_id=pg_catalog.txid_current() and business_id=p_business_id and entity_type='businesses' and entity_id=p_business_id;
  insert into public.lifecycle_audit(business_id,entity_type,entity_id,action,version,actor_user_id,reason)
    values(p_business_id,'businesses',p_business_id,case when p_archived then 'archive' else 'restore' end,next_version,auth.uid(),btrim(p_reason));
  return next_version;
end $$;

create function public.set_master_archived(p_business_id uuid,p_entity_type text,p_entity_id uuid,
  p_archived boolean,p_expected_version bigint,p_reason text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare current_version bigint; archived timestamptz; next_version bigint;
begin
  perform app_private.require_active_business(p_business_id);
  if not coalesce(app_private.can_manage(p_business_id),false) then raise exception 'Management denied' using errcode='42501'; end if;
  if p_entity_type is null or p_entity_type not in ('customers','suppliers','warehouses','catalog_items')
    or p_archived is null or coalesce(length(btrim(p_reason)),0) not between 1 and 1000 then
    raise exception 'Invalid lifecycle arguments' using errcode='22023'; end if;
  execute format('select version,archived_at from public.%I where business_id=$1 and id=$2 for update',p_entity_type)
    into current_version,archived using p_business_id,p_entity_id;
  if current_version is null then raise exception 'Master unavailable' using errcode='22023'; end if;
  if p_expected_version is distinct from current_version then raise exception 'Stale master version' using errcode='40001'; end if;
  if p_archived=(archived is not null) then return current_version; end if;
  if p_archived and p_entity_type in ('catalog_items','warehouses') and exists (
    select 1 from public.stock_balances s where s.business_id=p_business_id
      and ((p_entity_type='catalog_items' and s.catalog_item_id=p_entity_id)
        or (p_entity_type='warehouses' and s.warehouse_id=p_entity_id))
      and (s.quantity_milli<>0 or s.inventory_value_minor<>0)) then
    raise exception 'Clear stock before archiving' using errcode='23514'; end if;
  if p_archived and p_entity_type in ('customers','suppliers') and exists (
    select 1 from public.journal_lines l join public.journal_entries e
      on e.business_id=l.business_id and e.id=l.journal_entry_id
    where l.business_id=p_business_id and l.party_id=p_entity_id
      and l.party_type=case when p_entity_type='customers' then 'customer' else 'supplier' end and e.state='posted'
    group by l.account_key having sum(l.debit_minor::numeric-l.credit_minor)<>0) then
    raise exception 'Settle party balances before archiving' using errcode='23514'; end if;
  insert into app_private.lifecycle_permits values(pg_catalog.txid_current(),p_business_id,p_entity_type,p_entity_id);
  execute format('update public.%I set archived_at=$3 where business_id=$1 and id=$2 returning version',p_entity_type)
    into next_version using p_business_id,p_entity_id,case when p_archived then pg_catalog.clock_timestamp() else null end;
  delete from app_private.lifecycle_permits where transaction_id=pg_catalog.txid_current() and business_id=p_business_id and entity_type=p_entity_type and entity_id=p_entity_id;
  insert into public.lifecycle_audit(business_id,entity_type,entity_id,action,version,actor_user_id,reason)
    values(p_business_id,p_entity_type,p_entity_id,case when p_archived then 'archive' else 'restore' end,next_version,auth.uid(),btrim(p_reason));
  return next_version;
end $$;

create function app_private.require_active_command_masters(b uuid,cmd text,p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare pt text; party uuid; line jsonb;
begin
  -- Historical returns/corrections deliberately retain access to archived masters.
  if cmd in ('sales_return','correct') then return; end if;
  if cmd in ('invoice','purchase') then
    if not exists(select 1 from public.warehouses w where w.business_id=b and w.id=(p->>'warehouse_id')::uuid and w.archived_at is null) then
      raise exception 'Active warehouse required' using errcode='23514'; end if;
    for line in select value from pg_catalog.jsonb_array_elements(p->'items') loop
      if not exists(select 1 from public.catalog_items c where c.business_id=b and c.id=(line->>'catalog_item_id')::uuid and c.archived_at is null) then
        raise exception 'Active catalog item required' using errcode='23514'; end if;
    end loop;
  end if;
  if cmd in ('invoice','receipt') then pt:='customer';
  elsif cmd in ('purchase','supplier_payment') then pt:='supplier';
  elsif cmd in ('opening','advance_application','refund','opening_settlement') then pt:=p->>'party_type';
  else return; end if;
  party:=(p->>'party_id')::uuid;
  if pt='customer' and exists(select 1 from public.customers c where c.business_id=b and c.id=party and c.archived_at is null) then return; end if;
  if pt='supplier' and exists(select 1 from public.suppliers s where s.business_id=b and s.id=party and s.archived_at is null) then return; end if;
  raise exception 'Active party required' using errcode='23514';
end $$;

alter function public.post_command(uuid,uuid,text,jsonb) set schema app_private;
alter function app_private.post_command(uuid,uuid,text,jsonb) rename to post_command_v1;
revoke all on function app_private.post_command_v1(uuid,uuid,text,jsonb) from public,anon,authenticated;
create function public.post_command(business_id uuid,operation_id uuid,command text,payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare b uuid:=business_id; op uuid:=operation_id; cmd text:=command; p jsonb:=payload;
begin
  if not coalesce(app_private.is_member(b),false) then raise exception 'Active membership required' using errcode='42501'; end if;
  perform 1 from public.businesses x where x.id=b for update;
  perform 1 from public.business_members m where m.business_id=b and m.user_id=auth.uid() and m.active for share;
  if not coalesce(app_private.is_member(b),false) then raise exception 'Active membership required' using errcode='42501'; end if;
  if exists(select 1 from public.operations o where o.business_id=b and o.id=op and o.result is not null) then
    -- The original implementation validates both command and payload collisions.
    return app_private.post_command_v1(b,op,cmd,p);
  end if;
  perform app_private.require_command_access(b,cmd);
  perform app_private.require_active_command_masters(b,cmd,p);
  return app_private.post_command_v1(b,op,cmd,p);
end $$;

-- Even privileged future role insertion cannot expose financial data by accident.
create function app_private.can_read_financial(b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.is_signed_in() and exists(select 1 from public.business_members m
    where m.business_id=b and m.user_id=auth.uid() and m.active and m.role in ('owner','admin','member'))
$$;
do $$ declare t text; begin
  foreach t in array array['ledger_accounts','financial_accounts','operations','accounting_periods','journal_entries',
    'journal_lines','financial_documents','financial_document_items','payments','payment_allocations','stock_balances','stock_movements'] loop
    execute format('alter policy financial_member_read on public.%I using(app_private.can_read_financial(business_id))',t);
  end loop;
end $$;

revoke all on function app_private.require_active_business(uuid),app_private.require_command_access(uuid,text),
  app_private.master_lifecycle_guard(),app_private.business_lifecycle_guard(),
  app_private.require_active_command_masters(uuid,text,jsonb),app_private.can_read_financial(uuid)
  from public,anon,authenticated;
grant execute on function app_private.can_read_financial(uuid) to authenticated;
revoke all on function public.post_command(uuid,uuid,text,jsonb),
  public.set_business_archived(uuid,boolean,bigint,text),public.set_master_archived(uuid,text,uuid,boolean,bigint,text)
  from public,anon,authenticated;
grant execute on function public.post_command(uuid,uuid,text,jsonb),
  public.set_business_archived(uuid,boolean,bigint,text),public.set_master_archived(uuid,text,uuid,boolean,bigint,text)
  to authenticated;
commit;
