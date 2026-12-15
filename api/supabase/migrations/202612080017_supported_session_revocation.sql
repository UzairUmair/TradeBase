-- Supersedes 014 without writing service-owned Auth relations. Revocation is
-- permanent at the application boundary; Auth logout is separate orchestration.
begin;

create table app_private.firebase_revocations (
  project_id text not null check(project_id='tradebase-5a52c'),
  subject text not null check(length(subject) between 1 and 128),
  -- May be a reserved UUID whose Auth user has not been created yet.
  user_id uuid,
  revoked_at timestamptz not null default clock_timestamp(),
  auth_logout_confirmed_at timestamptz,
  primary key(project_id,subject)
);
create index firebase_revocations_user on app_private.firebase_revocations(user_id) where user_id is not null;
alter table app_private.firebase_revocations enable row level security;
revoke all on app_private.firebase_revocations from public,anon,authenticated,service_role;
insert into app_private.firebase_revocations(project_id,subject,user_id,revoked_at)
  select project_id,subject,user_id,revoked_at from app_private.firebase_identities where revoked_at is not null;

create function app_private.firebase_user_enabled(p_user_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select p_user_id is not null
    and not exists(select 1 from app_private.firebase_revocations r where r.user_id=p_user_id)
    and not exists(select 1 from app_private.firebase_identities i where i.user_id=p_user_id and i.revoked_at is not null)
$$;
revoke all on function app_private.firebase_user_enabled(uuid) from public,anon,authenticated,service_role;

-- Preserve the OID referenced by existing membership/capability/RLS functions.
-- Legacy unmapped users keep their existing authorization semantics.
create or replace function app_private.is_signed_in() returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null
    and not coalesce((nullif(pg_catalog.current_setting('request.jwt.claims',true),'')::jsonb ->> 'is_anonymous')::boolean,false)
    and app_private.firebase_user_enabled(auth.uid())
$$;
revoke all on function app_private.is_signed_in() from public,anon,authenticated;
grant execute on function app_private.is_signed_in() to authenticated;

create or replace function public.revoke_firebase_identity(p_project_id text,p_subject text)
returns void language plpgsql security definer set search_path='' as $$
declare canonical uuid;
begin
  if p_project_id is distinct from 'tradebase-5a52c' or p_subject is null or length(p_subject) not between 1 and 128 then
    raise exception 'Invalid identity' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_project_id || ':' || p_subject,0));
  select i.user_id into canonical from app_private.firebase_identities i where i.project_id=p_project_id and i.subject=p_subject;
  if canonical is null then
    select p.user_id into canonical from app_private.firebase_provisioning p where p.project_id=p_project_id and p.subject=p_subject;
  end if;
  insert into app_private.firebase_revocations(project_id,subject,user_id) values(p_project_id,p_subject,canonical)
    on conflict(project_id,subject) do update set user_id=coalesce(app_private.firebase_revocations.user_id,excluded.user_id);
  update app_private.firebase_identities set revoked_at=coalesce(revoked_at,clock_timestamp())
    where project_id=p_project_id and subject=p_subject;
end $$;
revoke all on function public.revoke_firebase_identity(text,text) from public,anon,authenticated;
grant execute on function public.revoke_firebase_identity(text,text) to service_role;

-- Keep 013 immutable. The original routines become inaccessible implementation
-- details, and the new entry points serialize against the same revocation lock.
alter function public.reserve_firebase_identity(text,text) set schema app_private;
alter function app_private.reserve_firebase_identity(text,text) rename to reserve_firebase_identity_before_017;
revoke all on function app_private.reserve_firebase_identity_before_017(text,text) from public,anon,authenticated,service_role;
create function public.reserve_firebase_identity(p_project_id text,p_subject text)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  if p_project_id is distinct from 'tradebase-5a52c' or p_subject is null or length(p_subject) not between 1 and 128 then
    raise exception 'Invalid identity' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_project_id || ':' || p_subject,0));
  if exists(select 1 from app_private.firebase_revocations where project_id=p_project_id and subject=p_subject) then
    raise exception 'Identity unavailable' using errcode='42501';
  end if;
  return app_private.reserve_firebase_identity_before_017(p_project_id,p_subject);
end $$;

alter function public.register_firebase_identity(text,text,uuid) set schema app_private;
alter function app_private.register_firebase_identity(text,text,uuid) rename to register_firebase_identity_before_017;
revoke all on function app_private.register_firebase_identity_before_017(text,text,uuid) from public,anon,authenticated,service_role;
create function public.register_firebase_identity(p_project_id text,p_subject text,p_user_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  if p_project_id is distinct from 'tradebase-5a52c' or p_subject is null or length(p_subject) not between 1 and 128 or p_user_id is null then
    raise exception 'Invalid identity' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_project_id || ':' || p_subject,0));
  if exists(select 1 from app_private.firebase_revocations where project_id=p_project_id and subject=p_subject)
    or not app_private.firebase_user_enabled(p_user_id) then
    raise exception 'Identity unavailable' using errcode='42501';
  end if;
  return app_private.register_firebase_identity_before_017(p_project_id,p_subject,p_user_id);
end $$;

create or replace function public.resolve_firebase_identity(p_project_id text,p_subject text)
returns uuid language sql stable security definer set search_path='' as $$
  select i.user_id from app_private.firebase_identities i
  where i.project_id=p_project_id and i.subject=p_subject and i.revoked_at is null
    and app_private.firebase_user_enabled(i.user_id)
    and not exists(select 1 from app_private.firebase_revocations r where r.project_id=p_project_id and r.subject=p_subject)
$$;
revoke all on function public.reserve_firebase_identity(text,text),public.register_firebase_identity(text,text,uuid),
  public.resolve_firebase_identity(text,text) from public,anon,authenticated;
grant execute on function public.reserve_firebase_identity(text,text),public.register_firebase_identity(text,text,uuid),
  public.resolve_firebase_identity(text,text) to service_role;

-- Service-only orchestration: the UUID comes from the fenced registry, never an
-- untrusted caller's UUID/email. A null UUID still represents a durable tombstone.
create function public.fence_firebase_identity(p_project_id text,p_subject text)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  perform public.revoke_firebase_identity(p_project_id,p_subject);
  return (select r.user_id from app_private.firebase_revocations r where r.project_id=p_project_id and r.subject=p_subject);
end $$;
create function public.confirm_firebase_auth_logout(p_project_id text,p_subject text,p_user_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  update app_private.firebase_revocations set auth_logout_confirmed_at=coalesce(auth_logout_confirmed_at,clock_timestamp())
    where project_id=p_project_id and subject=p_subject and user_id=p_user_id;
  if not found then raise exception 'Revocation unavailable' using errcode='42501'; end if;
end $$;
revoke all on function public.fence_firebase_identity(text,text),public.confirm_firebase_auth_logout(text,text,uuid) from public,anon,authenticated;
grant execute on function public.fence_firebase_identity(text,text),public.confirm_firebase_auth_logout(text,text,uuid) to service_role;

-- The gateway resolver uses a service JWT and an explicit verified user, so it
-- cannot inherit is_signed_in(). Keep its existing session/metadata checks too.
alter function public.resolve_private_attachment_download(uuid,uuid,uuid,uuid) set schema app_private;
alter function app_private.resolve_private_attachment_download(uuid,uuid,uuid,uuid) rename to resolve_private_attachment_download_before_017;
revoke all on function app_private.resolve_private_attachment_download_before_017(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
create function public.resolve_private_attachment_download(p_user_id uuid,p_session_id uuid,p_business_id uuid,p_attachment_id uuid)
returns table(bucket_id text,object_path text,name text,mime_type text,size_bytes bigint,expected_sha256 text)
language sql stable security definer set search_path='' as $$
  select d.* from app_private.resolve_private_attachment_download_before_017(p_user_id,p_session_id,p_business_id,p_attachment_id) d
  where app_private.firebase_user_enabled(p_user_id)
$$;
revoke all on function public.resolve_private_attachment_download(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.resolve_private_attachment_download(uuid,uuid,uuid,uuid) to service_role;
commit;
