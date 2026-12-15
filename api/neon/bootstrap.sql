-- Apply once to a fresh TradeBase PostgreSQL database, as the migration owner.
-- The application backend must use a separate, restricted login role.
begin;

do $$ begin
  if to_regnamespace('auth') is not null or to_regnamespace('storage') is not null then
    raise exception 'TradeBase bootstrap requires a fresh database';
  end if;
  if not exists (select from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select from pg_roles where rolname='service_role') then create role service_role nologin; end if;
end $$;

create schema auth;
create schema storage;
create schema extensions;
create extension pgcrypto with schema extensions;

create table auth.users (id uuid primary key, email text);
create table auth.sessions (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  not_after timestamptz not null
);
create index on auth.sessions (user_id);

-- Only a trusted server may supply these transaction-local values after
-- validating the Firebase identity and verifying its application session.
create function auth.uid() returns uuid language sql stable
set search_path = pg_catalog as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create function auth.role() returns text language sql stable
set search_path = pg_catalog as $$
  select nullif(current_setting('request.jwt.claim.role', true), '')
$$;
revoke all on function auth.uid(), auth.role() from public;
grant usage on schema auth, storage to anon, authenticated, service_role;
grant execute on function auth.uid(), auth.role() to anon, authenticated, service_role;

-- Existing attachment routines use these tables as a metadata index. File
-- bytes belong in R2. This schema alone provides no upload/download endpoint.
create table storage.buckets (
  id text primary key, name text not null, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text not null references storage.buckets(id),
  name text not null, owner uuid, owner_id text, metadata jsonb,
  created_at timestamptz default now(), updated_at timestamptz default now(),
  unique (bucket_id, name)
);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable
set search_path = pg_catalog as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name,'/'),1)-1]
$$;
create function storage.filename(name text) returns text language sql immutable
set search_path = pg_catalog as $$
  select (string_to_array(name, '/'))[array_length(string_to_array(name,'/'),1)]
$$;

commit;
