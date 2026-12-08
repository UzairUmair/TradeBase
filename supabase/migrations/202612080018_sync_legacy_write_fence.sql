-- Enforce device generation across legacy entry points and direct table writes.
-- The versioned sync RPC receives a transaction-scoped private context while it
-- invokes the existing financial engine; callers cannot create that context.
begin;

create table app_private.sync_command_context (
  transaction_id xid8 not null,
  backend_pid integer not null,
  business_id uuid not null,
  actor_user_id uuid not null,
  operation_id uuid not null,
  primary key(transaction_id,backend_pid,business_id,actor_user_id,operation_id)
);
alter table app_private.sync_command_context enable row level security;
revoke all on app_private.sync_command_context from public,anon,authenticated,service_role;

create function app_private.has_sync_command_context(p_business_id uuid) returns boolean
language sql volatile security definer set search_path='' as $$
  select exists(select 1 from app_private.sync_command_context c
   where c.transaction_id=pg_catalog.pg_current_xact_id()
    and c.backend_pid=pg_catalog.pg_backend_pid()
    and c.business_id=p_business_id and c.actor_user_id=auth.uid())
$$;
revoke all on function app_private.has_sync_command_context(uuid) from public,anon,authenticated,service_role;
grant execute on function app_private.has_sync_command_context(uuid) to authenticated;

create function app_private.require_device_scoped_write(p_business_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from app_private.sync_devices d where d.business_id=p_business_id)
    and not app_private.has_sync_command_context(p_business_id) then
    raise exception 'Versioned sync command with current device generation required' using errcode='42501';
  end if;
end $$;
revoke all on function app_private.require_device_scoped_write(uuid) from public,anon,authenticated,service_role;

create function app_private.sync_device_write_allowed(p_business_id uuid) returns boolean
language plpgsql volatile security definer set search_path='' as $$
begin
  -- Serialize the enrollment decision with register_sync_device, which holds
  -- this same business row FOR UPDATE until the device insert commits.
  perform 1 from public.businesses b where b.id=p_business_id for key share;
  if not found then return false; end if;
  return not exists(select 1 from app_private.sync_devices d where d.business_id=p_business_id)
    or app_private.has_sync_command_context(p_business_id);
end
$$;
revoke all on function app_private.sync_device_write_allowed(uuid) from public,anon,authenticated,service_role;
grant execute on function app_private.sync_device_write_allowed(uuid) to authenticated;

create function app_private.sync_attachment_write_allowed(p_object_path text) returns boolean
language sql volatile security definer set search_path='' as $$
  select coalesce((select app_private.sync_device_write_allowed(a.business_id)
    from public.attachment_metadata a where a.object_path=p_object_path),false)
$$;
revoke all on function app_private.sync_attachment_write_allowed(text) from public,anon,authenticated,service_role;
grant execute on function app_private.sync_attachment_write_allowed(text) to authenticated;

-- Central command authorization covers legacy financial/master RPCs and their
-- row triggers. Keep the existing command and role checks intact.
create or replace function app_private.require_command_access(b uuid,cmd text) returns void
language plpgsql security definer set search_path = '' as $$
declare actor_role text;
begin
  -- Lock before checking enrollment so a legacy writer cannot pass the check,
  -- wait behind registration, and then commit after the device is enrolled.
  perform app_private.require_active_business(b);
  perform app_private.require_device_scoped_write(b);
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

-- The archive RPC is a security-definer master mutation and bypasses table RLS.
-- Its trigger therefore needs the same device-generation check as ordinary writes.
create or replace function app_private.business_lifecycle_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null or pg_catalog.current_setting('role') in ('authenticated','anon') then
    perform app_private.require_device_scoped_write(new.id);
  end if;
  if new.archived_at is distinct from old.archived_at and not exists (
    select 1 from app_private.lifecycle_permits p where p.transaction_id=pg_catalog.txid_current()
      and p.business_id=old.id and p.entity_type='businesses' and p.entity_id=old.id) then
    raise exception 'Use lifecycle RPC to archive or restore' using errcode='42501';
  end if;
  if new.version<>old.version then raise exception 'Version is server controlled' using errcode='23514'; end if;
  new.version:=old.version+1;
  return new;
end $$;

-- Membership and ownership are replicated business state too. Their legacy
-- security-definer RPCs bypass table RLS, so fence them before they mutate an
-- enrolled business (the versioned command surface does not expose either
-- operation yet).
alter function public.set_business_member(uuid,uuid,text,boolean) set schema app_private;
alter function app_private.set_business_member(uuid,uuid,text,boolean) rename to set_business_member_before_write_fence;
revoke all on function app_private.set_business_member_before_write_fence(uuid,uuid,text,boolean)
  from public,anon,authenticated,service_role;
create function public.set_business_member(p_business_id uuid,p_user_id uuid,p_role text,p_active boolean default true)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.businesses b where b.id=p_business_id for update;
  perform app_private.require_device_scoped_write(p_business_id);
  perform app_private.set_business_member_before_write_fence(p_business_id,p_user_id,p_role,p_active);
end $$;
revoke all on function public.set_business_member(uuid,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.set_business_member(uuid,uuid,text,boolean) to authenticated;

alter function public.transfer_business_ownership(uuid,uuid) set schema app_private;
alter function app_private.transfer_business_ownership(uuid,uuid) rename to transfer_business_ownership_before_write_fence;
revoke all on function app_private.transfer_business_ownership_before_write_fence(uuid,uuid)
  from public,anon,authenticated,service_role;
create function public.transfer_business_ownership(p_business_id uuid,p_new_owner_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.businesses b where b.id=p_business_id for update;
  perform app_private.require_device_scoped_write(p_business_id);
  perform app_private.transfer_business_ownership_before_write_fence(p_business_id,p_new_owner_id);
end $$;
revoke all on function public.transfer_business_ownership(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.transfer_business_ownership(uuid,uuid) to authenticated;

-- Direct authenticated DML remains compatible before a business registers a
-- sync device. After registration, all replicated tables require the private
-- context created only by sync_post_command. Separate policies preserve reads.
do $$
declare t record; b_expr text; predicate text;
begin
  for t in
    select c.relname from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid=c.relnamespace
     where n.nspname='public' and c.relkind='r' and c.relrowsecurity
       and (c.relname='businesses' or exists(
         select 1 from pg_catalog.pg_attribute a where a.attrelid=c.oid
          and a.attname='business_id' and not a.attisdropped))
  loop
    b_expr:=case when t.relname='businesses' then 'id' else 'business_id' end;
    predicate:=format('app_private.sync_device_write_allowed(%I)',b_expr);
    execute format('create policy sync_device_write_fence_insert on public.%I as restrictive for insert to authenticated with check (%s)',t.relname,predicate);
    execute format('create policy sync_device_write_fence_update on public.%I as restrictive for update to authenticated using (%s) with check (%s)',t.relname,predicate,predicate);
    execute format('create policy sync_device_write_fence_delete on public.%I as restrictive for delete to authenticated using (%s)',t.relname,predicate);
  end loop;
end $$;

-- Storage is a separate RLS surface. Fence writes while preserving the legacy
-- authenticated SELECT policy for already enrolled businesses.
create policy sync_device_attachment_insert_fence on storage.objects as restrictive for insert to authenticated
  with check (bucket_id<>'tradebase-attachments' or app_private.sync_attachment_write_allowed(name));
create policy sync_device_attachment_update_fence on storage.objects as restrictive for update to authenticated
  using (bucket_id<>'tradebase-attachments' or app_private.sync_attachment_write_allowed(name))
  with check (bucket_id<>'tradebase-attachments' or app_private.sync_attachment_write_allowed(name));
create policy sync_device_attachment_delete_fence on storage.objects as restrictive for delete to authenticated
  using (bucket_id<>'tradebase-attachments' or app_private.sync_attachment_write_allowed(name));

-- Wrap the existing versioned executor. Context exists only within this RPC's
-- transaction, and the executor still validates session, role, device, generation,
-- payload hash, command support and receipt identity before mutation.
alter function public.sync_post_command(uuid,uuid,text,jsonb,jsonb) set schema app_private;
alter function app_private.sync_post_command(uuid,uuid,text,jsonb,jsonb) rename to sync_post_command_before_write_fence;
revoke all on function app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb) from public,anon,authenticated,service_role;
create function public.sync_post_command(business_id uuid,operation_id uuid,command text,payload jsonb,envelope jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare b uuid:=business_id; op uuid:=operation_id; actor uuid:=auth.uid(); result jsonb;
begin
  if actor is null or b is null or op is null then raise exception 'Invalid synchronization scope' using errcode='42501'; end if;
  insert into app_private.sync_command_context(transaction_id,backend_pid,business_id,actor_user_id,operation_id)
    values(pg_catalog.pg_current_xact_id(),pg_catalog.pg_backend_pid(),b,actor,op);
  result:=app_private.sync_post_command_before_write_fence(b,op,command,payload,envelope);
  delete from app_private.sync_command_context c where c.transaction_id=pg_catalog.pg_current_xact_id()
    and c.backend_pid=pg_catalog.pg_backend_pid() and c.business_id=b and c.actor_user_id=actor and c.operation_id=op;
  return result;
end $$;
revoke all on function public.sync_post_command(uuid,uuid,text,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.sync_post_command(uuid,uuid,text,jsonb,jsonb) to authenticated;

commit;
