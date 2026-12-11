-- Apply after the existing TradeBase migrations on Neon.
-- Grant tradebase_session_api only to the server-side identity exchange login.
begin;

do $$ begin
  if not exists (select from pg_roles where rolname = 'tradebase_session_api') then
    create role tradebase_session_api nologin;
  end if;
end $$;

create schema tradebase_api;
revoke all on schema tradebase_api from public;
grant usage on schema tradebase_api to tradebase_session_api;

create table auth.worker_session_tokens (
  session_id uuid primary key references auth.sessions(id) on delete cascade,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  expires_at timestamptz not null
);
revoke all on auth.worker_session_tokens from public, anon, authenticated, service_role;

-- The Worker must validate the Firebase token and provider revocation before
-- calling this routine. The bearer token itself never enters PostgreSQL.
create function tradebase_api.issue_worker_session(
  p_subject text, p_token_hash bytea, p_firebase_expiry timestamptz,
  p_allow_provision boolean default false, p_pilot_account_id uuid default null
) returns table(account_id uuid, session_id uuid, expires_at timestamptz)
language plpgsql security definer set search_path = pg_catalog as $$
declare
  canonical uuid;
  session_identifier uuid := gen_random_uuid();
  deadline timestamptz := least(p_firebase_expiry, clock_timestamp() + interval '15 minutes');
  identity_revoked timestamptz;
begin
  if p_subject is null or length(p_subject) not between 1 and 128
    or p_token_hash is null or octet_length(p_token_hash) <> 32
    or p_firebase_expiry is null or deadline <= clock_timestamp() then
    raise exception 'Invalid session input' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('tradebase-5a52c:' || p_subject, 0));
  if exists (select 1 from app_private.firebase_revocations r
    where r.project_id = 'tradebase-5a52c' and r.subject = p_subject) then
    raise exception 'Identity unavailable' using errcode = '42501';
  end if;
  select i.user_id, i.revoked_at into canonical, identity_revoked
    from app_private.firebase_identities i
    where i.project_id = 'tradebase-5a52c' and i.subject = p_subject for share;

  if canonical is null then
    if not coalesce(p_allow_provision, false) then
      raise exception 'Canonical identity unavailable' using errcode = '42501';
    end if;
    -- Preserve a canonical UUID if provisioning already reserved it.
    insert into app_private.firebase_provisioning(project_id, subject)
      values ('tradebase-5a52c', p_subject) on conflict (project_id, subject) do nothing;
    select p.user_id into strict canonical from app_private.firebase_provisioning p
      where p.project_id = 'tradebase-5a52c' and p.subject = p_subject;
    insert into auth.users(id, email) values (canonical, null);
    insert into app_private.firebase_identities(project_id, subject, user_id)
      values ('tradebase-5a52c', p_subject, canonical);
  end if;

  if identity_revoked is not null or exists (
    select 1 from app_private.firebase_revocations r where r.user_id = canonical
  ) then
    raise exception 'Identity unavailable' using errcode = '42501';
  end if;

  -- An expired bearer cannot authenticate. Retain its backing session for
  -- proof-based device rebinding, with enough lifetime to span the pilot.
  insert into auth.sessions(id, user_id, not_after)
    values (session_identifier, canonical, clock_timestamp() + interval '8 days');
  insert into auth.worker_session_tokens(session_id, token_hash, expires_at)
    values (session_identifier, p_token_hash, deadline);
  if canonical = p_pilot_account_id then
    perform public.record_sync_pilot_firebase_session_v1(
      session_identifier, canonical, 'tradebase-5a52c', p_subject, deadline);
  end if;
  return query select canonical, session_identifier, deadline;
end;
$$;

revoke all on function tradebase_api.issue_worker_session(text, bytea, timestamptz, boolean, uuid) from public;
grant execute on function tradebase_api.issue_worker_session(text, bytea, timestamptz, boolean, uuid)
  to tradebase_session_api;

commit;
