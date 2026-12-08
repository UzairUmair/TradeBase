-- Revoke issued data sessions together with the identity mapping. Auth owns the
-- sessions schema; this function only removes sessions, like a global sign-out.
begin;
create or replace function public.revoke_firebase_identity(p_project_id text, p_subject text)
returns void language plpgsql security definer set search_path = '' as $$
declare canonical uuid;
begin
  if p_project_id is distinct from 'tradebase-5a52c' or p_subject is null
    or length(p_subject) not between 1 and 128 then
    raise exception 'Invalid identity' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_project_id || ':' || p_subject, 0));
  update app_private.firebase_identities
    set revoked_at = coalesce(revoked_at, clock_timestamp())
    where project_id = p_project_id and subject = p_subject
    returning user_id into canonical;
  if canonical is not null then
    -- Auth refresh_tokens.session_id cascades from auth.sessions. Access JWTs
    -- remain subject to their configured expiry, as with Supabase global logout.
    delete from auth.sessions where user_id = canonical;
  end if;
end $$;
revoke all on function public.revoke_firebase_identity(text,text) from public, anon, authenticated;
grant execute on function public.revoke_firebase_identity(text,text) to service_role;
commit;
