-- Requires Supabase auth.users, auth.uid(), anon and authenticated.
begin;
create schema if not exists app_private;
revoke all on schema app_private from public, anon, authenticated;
grant usage on schema app_private to authenticated;

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 200),
  currency_code text not null default 'PKR' check (currency_code ~ '^[A-Z]{3}$'),
  owner_user_id uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
create table public.business_members (
  business_id uuid not null references public.businesses(id),
  user_id uuid not null references auth.users(id),
  role text not null check (role in ('owner', 'admin', 'member')),
  active boolean not null default true,
  primary key (business_id, user_id)
);
create index business_members_user_idx on public.business_members(user_id, business_id) where active;
create function app_private.prevent_membership_move() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.business_id is distinct from old.business_id or new.user_id is distinct from old.user_id then
    raise exception 'Membership identity is immutable' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger immutable_membership before update on public.business_members
for each row execute function app_private.prevent_membership_move();
create table app_private.business_creation_operations (
  user_id uuid not null references auth.users(id),
  operation_id uuid not null,
  business_id uuid not null references public.businesses(id),
  name text not null,
  currency_code text not null,
  primary key (user_id, operation_id)
);
revoke all on app_private.business_creation_operations from public, anon, authenticated;

create function app_private.is_signed_in() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null
    and not coalesce((nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb ->> 'is_anonymous')::boolean, false)
$$;
create function app_private.is_member(p_business_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.is_signed_in() and exists (
    select 1 from public.business_members m
    where m.business_id = p_business_id and m.user_id = auth.uid() and m.active
  )
$$;
create function app_private.can_manage(p_business_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.is_signed_in() and exists (
    select 1 from public.business_members m where m.business_id = p_business_id
      and m.user_id = auth.uid() and m.active and m.role in ('owner', 'admin')
  )
$$;

-- Deferred checks allow atomic creation and ownership transfer, while enforcing
-- the primary owner invariant at transaction end (including privileged writes).
create function app_private.check_business_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_business uuid;
begin
  if tg_table_name = 'businesses' then
    v_business := new.id;
  elsif tg_op = 'DELETE' then
    v_business := old.business_id;
  else
    v_business := new.business_id;
  end if;
  if exists (select 1 from public.businesses b where b.id = v_business
    and not exists (select 1 from public.business_members m
      where m.business_id = b.id and m.user_id = b.owner_user_id
        and m.role = 'owner' and m.active)) then
    raise exception 'Business must retain its active primary owner' using errcode = '23514';
  end if;
  return null;
end $$;
create constraint trigger businesses_owner_consistency
after insert or update on public.businesses deferrable initially deferred
for each row execute function app_private.check_business_owner();
create constraint trigger members_owner_consistency
after insert or update or delete on public.business_members deferrable initially deferred
for each row execute function app_private.check_business_owner();

create function public.create_business(p_name text, p_currency_code text, p_operation_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_id uuid; v_previous app_private.business_creation_operations%rowtype;
  v_name text := btrim(p_name); v_currency text := upper(btrim(coalesce(p_currency_code, 'PKR')));
begin
  if not app_private.is_signed_in() then raise exception 'Sign in required' using errcode = '42501'; end if;
  if p_operation_id is null or v_name is null or length(v_name) not between 1 and 200
    or v_currency !~ '^[A-Z]{3}$' then
    raise exception 'Invalid business or operation' using errcode = '22023';
  end if;
  -- Same-user retries serialize before either business or membership is written.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user::text || ':' || p_operation_id::text, 0));
  select o.* into v_previous from app_private.business_creation_operations o
    where o.user_id = v_user and o.operation_id = p_operation_id;
  if found then
    if v_previous.name <> v_name or v_previous.currency_code <> v_currency then
      raise exception 'Operation already used with different input' using errcode = '22023';
    end if;
    return v_previous.business_id;
  end if;
  insert into public.businesses(name, currency_code, owner_user_id)
    values (v_name, v_currency, v_user) returning id into v_id;
  insert into public.business_members(business_id, user_id, role) values (v_id, v_user, 'owner');
  insert into app_private.business_creation_operations values (v_user, p_operation_id, v_id, v_name, v_currency);
  return v_id;
end $$;

create function public.set_business_member(p_business_id uuid, p_user_id uuid, p_role text, p_active boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
declare v_actor_role text; v_target_role text; v_primary uuid;
begin
  if not app_private.can_manage(p_business_id) then raise exception 'Management denied' using errcode = '42501'; end if;
  select b.owner_user_id into v_primary from public.businesses b where b.id = p_business_id for update;
  -- Recheck after serialization: permissions may have changed while waiting.
  if not app_private.can_manage(p_business_id) then raise exception 'Management denied' using errcode = '42501'; end if;
  select m.role into v_actor_role from public.business_members m
    where m.business_id = p_business_id and m.user_id = auth.uid() and m.active;
  select m.role into v_target_role from public.business_members m
    where m.business_id = p_business_id and m.user_id = p_user_id;
  if p_role is null or p_role not in ('owner', 'admin', 'member') or p_active is null then
    raise exception 'Invalid membership' using errcode = '22023';
  end if;
  if v_actor_role <> 'owner' and (p_role <> 'member' or coalesce(v_target_role, 'member') <> 'member') then
    raise exception 'Only owners manage elevated roles' using errcode = '42501';
  end if;
  if p_user_id = v_primary and (p_role <> 'owner' or not p_active) then
    raise exception 'Transfer primary ownership first' using errcode = '23514';
  end if;
  insert into public.business_members(business_id, user_id, role, active)
    values (p_business_id, p_user_id, p_role, p_active)
    on conflict (business_id, user_id) do update set role = excluded.role, active = excluded.active;
end $$;

create function public.transfer_business_ownership(p_business_id uuid, p_new_owner_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_primary uuid;
begin
  if not app_private.is_member(p_business_id) then raise exception 'Ownership denied' using errcode = '42501'; end if;
  select b.owner_user_id into v_primary from public.businesses b where b.id = p_business_id for update;
  if v_primary is distinct from auth.uid() or not app_private.is_member(p_business_id) then
    raise exception 'Only primary owner can transfer ownership' using errcode = '42501';
  end if;
  if not exists (select 1 from public.business_members m where m.business_id = p_business_id
    and m.user_id = p_new_owner_id and m.active) then
    raise exception 'New owner must be an active member' using errcode = '22023';
  end if;
  update public.business_members set role = 'owner' where business_id = p_business_id and user_id = p_new_owner_id;
  update public.businesses set owner_user_id = p_new_owner_id where id = p_business_id;
end $$;

alter table public.businesses enable row level security;
alter table public.business_members enable row level security;
revoke all on public.businesses, public.business_members from public, anon, authenticated;
grant select on public.businesses, public.business_members to authenticated;
create policy businesses_select on public.businesses for select to authenticated using (app_private.is_member(id));
create policy members_select on public.business_members for select to authenticated using (app_private.is_member(business_id));

create function app_private.prevent_business_move() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.business_id is distinct from old.business_id or new.id is distinct from old.id then
    raise exception 'Business and record identity are immutable' using errcode = '23514';
  end if;
  return new;
end $$;

create table public.customers (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id),
  name text not null check (length(btrim(name)) between 1 and 200),
  created_at timestamptz not null default now(), archived_at timestamptz,
  unique (business_id, id)
);
create table public.suppliers (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id),
  name text not null check (length(btrim(name)) between 1 and 200),
  created_at timestamptz not null default now(), archived_at timestamptz,
  unique (business_id, id)
);
create table public.warehouses (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id),
  name text not null check (length(btrim(name)) between 1 and 200),
  created_at timestamptz not null default now(), archived_at timestamptz,
  unique (business_id, id)
);
create table public.catalog_items (
  id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id),
  name text not null check (length(btrim(name)) between 1 and 200), sku text,
  kind text not null default 'product' check (kind in ('product', 'service')),
  created_at timestamptz not null default now(), archived_at timestamptz,
  unique (business_id, id)
);
do $$ declare v_table text; begin
  foreach v_table in array array['customers', 'suppliers', 'warehouses', 'catalog_items'] loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('revoke all on public.%I from public, anon, authenticated', v_table);
    execute format('grant select, insert, update on public.%I to authenticated', v_table);
    execute format('create policy member_select on public.%I for select to authenticated using (app_private.is_member(business_id))', v_table);
    execute format('create policy member_insert on public.%I for insert to authenticated with check (app_private.is_member(business_id))', v_table);
    execute format('create policy member_update on public.%I for update to authenticated using (app_private.is_member(business_id)) with check (app_private.is_member(business_id))', v_table);
    execute format('create trigger immutable_business before update on public.%I for each row execute function app_private.prevent_business_move()', v_table);
  end loop;
end $$;

revoke all on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.is_signed_in(), app_private.is_member(uuid), app_private.can_manage(uuid) to authenticated;
revoke all on function public.create_business(text,text,uuid), public.set_business_member(uuid,uuid,text,boolean), public.transfer_business_ownership(uuid,uuid) from public, anon, authenticated;
grant execute on function public.create_business(text,text,uuid), public.set_business_member(uuid,uuid,text,boolean), public.transfer_business_ownership(uuid,uuid) to authenticated;
commit;
