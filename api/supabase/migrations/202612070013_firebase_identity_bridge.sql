-- Staged identity registry. Does not change existing RLS, auth.uid(), or ownership.
-- Only the server bridge may supply identities, after verifying both providers.
begin;
create table app_private.firebase_identities (
  project_id text not null check (project_id = 'tradebase-5a52c'),
  subject text not null check (length(subject) between 1 and 128),
  user_id uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  revoked_at timestamptz,
  primary key (project_id, subject),
  unique (project_id, user_id)
);
alter table app_private.firebase_identities enable row level security;
revoke all on app_private.firebase_identities from public, anon, authenticated, service_role;

-- Reserve a random canonical UUID before an external Auth create request. A
-- retry can reconcile that exact UUID without email searches or account merges.
create table app_private.firebase_provisioning (
  project_id text not null check (project_id = 'tradebase-5a52c'),
  subject text not null check (length(subject) between 1 and 128),
  user_id uuid not null default gen_random_uuid() unique,
  created_at timestamptz not null default clock_timestamp(),
  primary key(project_id, subject)
);
alter table app_private.firebase_provisioning enable row level security;
revoke all on app_private.firebase_provisioning from public, anon, authenticated, service_role;

create function public.reserve_firebase_identity(p_project_id text, p_subject text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare reserved uuid;
begin
  if p_project_id is distinct from 'tradebase-5a52c' or p_subject is null
    or length(p_subject) not between 1 and 128 then
    raise exception 'Invalid identity' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_project_id || ':' || p_subject, 0));
  if exists(select 1 from app_private.firebase_identities where project_id=p_project_id and subject=p_subject) then
    raise exception 'Identity already registered' using errcode='42501';
  end if;
  insert into app_private.firebase_provisioning(project_id,subject) values(p_project_id,p_subject)
    on conflict(project_id,subject) do nothing;
  select user_id into reserved from app_private.firebase_provisioning where project_id=p_project_id and subject=p_subject;
  return reserved;
end $$;

create function public.resolve_firebase_identity(p_project_id text, p_subject text)
returns uuid language sql stable security definer set search_path = '' as $$
  select user_id from app_private.firebase_identities
  where project_id = p_project_id and subject = p_subject and revoked_at is null
$$;

create function public.register_firebase_identity(p_project_id text, p_subject text, p_user_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare existing app_private.firebase_identities%rowtype;
begin
  if p_project_id is distinct from 'tradebase-5a52c' or p_subject is null
    or length(p_subject) not between 1 and 128 or p_user_id is null then
    raise exception 'Invalid identity' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_project_id || ':' || p_subject, 0));
  select * into existing from app_private.firebase_identities
    where project_id = p_project_id and subject = p_subject for update;
  if found then
    if existing.revoked_at is not null or existing.user_id <> p_user_id then
      raise exception 'Identity unavailable' using errcode = '42501';
    end if;
    return existing.user_id;
  end if;
  insert into app_private.firebase_identities(project_id, subject, user_id)
    values (p_project_id, p_subject, p_user_id);
  return p_user_id;
end $$;

create function public.revoke_firebase_identity(p_project_id text, p_subject text)
returns void language sql security definer set search_path = '' as $$
  update app_private.firebase_identities set revoked_at = coalesce(revoked_at, clock_timestamp())
  where project_id = p_project_id and subject = p_subject
$$;

revoke all on function public.resolve_firebase_identity(text,text),
  public.reserve_firebase_identity(text,text), public.register_firebase_identity(text,text,uuid), public.revoke_firebase_identity(text,text)
  from public, anon, authenticated;
grant execute on function public.resolve_firebase_identity(text,text),
  public.reserve_firebase_identity(text,text), public.register_firebase_identity(text,text,uuid), public.revoke_firebase_identity(text,text)
  to service_role;
commit;
