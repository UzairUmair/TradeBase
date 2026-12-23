-- Neon only, after stock-recovery.sql. No billing writer, number, or receipt changes.
begin;
set local lock_timeout = '5s';

create or replace function app_private.worker_device_rebind_scope(b uuid,d uuid,g bigint)
returns app_private.sync_pilot_firebase_sessions language plpgsql set search_path=pg_catalog as $$
declare old_session uuid; session app_private.sync_pilot_firebase_sessions%rowtype; sid uuid; prior_live boolean;
begin
  sid:=app_private.require_sync_member(b);
  if not app_private.sync_financial_pilot_active(b,d,g,auth.uid())
    or not exists(select 1 from app_private.sync_document_numbering_authority a
      where a.business_id=b and a.owner_user_id=auth.uid()) then
    raise exception 'Current pilot billing device required' using errcode='42501';
  end if;
  select device.session_id into old_session from app_private.business_sync_state s
  join app_private.sync_devices device on device.business_id=s.business_id and device.id=s.active_device_id
  where s.business_id=b and s.generation=g and device.id=d and device.user_id=auth.uid()
    and device.released_frontier is null;
  if old_session is null then raise exception 'Current pilot billing device required' using errcode='42501'; end if;
  perform 1 from auth.sessions a where a.id=old_session and a.user_id=auth.uid()
    and (a.not_after is null or a.not_after>clock_timestamp()) for share;
  prior_live := found;
  select a.* into session from app_private.sync_pilot_firebase_sessions a
  join auth.sessions live on live.id=a.session_id and live.user_id=a.account_id
  where a.session_id=sid and a.account_id=auth.uid() and a.access_expires_at>clock_timestamp()
    and (live.not_after is null or live.not_after>clock_timestamp());
  if not found or not exists(select 1 from app_private.firebase_identities i
    where i.project_id=session.firebase_project and i.subject=session.firebase_subject
      and i.user_id=session.account_id and i.revoked_at is null) then
    raise exception 'Verified Firebase pilot session required' using errcode='42501';
  end if;
  -- Logout deletes the former Worker session. It is never restored or
  -- trusted. Only the current, independently authenticated owner may
  -- attempt the existing challenge with an already enrolled device key.
  if not prior_live and not exists (
    select 1 from app_private.sync_pilot_device_proofs k
    join app_private.worker_business_origin o on o.business_id=k.business_id and o.account_id=k.account_id
    join auth.worker_session_tokens t on t.session_id=sid and t.expires_at>clock_timestamp()
    where (k.business_id,k.device_id,k.generation,k.account_id,k.firebase_project,k.firebase_subject)
      = (b,d,g,session.account_id,session.firebase_project,session.firebase_subject)
      and sid<>old_session and session.issued_at>k.current_session_issued_at
      and not exists (select from auth.sessions prior where prior.id=old_session and prior.user_id<>session.account_id)
  ) then
    raise exception 'Active owner and existing billing device proof required' using errcode='42501';
  end if;
  return session;
end $$;

revoke all on function app_private.worker_device_rebind_scope(uuid,uuid,bigint)
  from public,anon,authenticated,service_role,tradebase_runtime_api,tradebase_session_api;

-- Only challenge issuance and verification use this scope. Enrollment
-- and billing receipt replay keep the original session requirements.
do $migration$
declare
  target regprocedure;
  definition text;
  anchor constant text := 'app_private.require_pilot_rebind_scope(';
begin
  foreach target in array array[
    'public.sync_pilot_begin_rebind_v1(uuid,uuid,bigint)'::regprocedure,
    'public.sync_pilot_finish_rebind_v1(uuid,uuid,bigint,uuid,text)'::regprocedure
  ] loop
    definition := pg_get_functiondef(target);
    if position(anchor in definition)=0 then raise exception 'Unexpected rebind function definition'; end if;
    execute replace(definition,anchor,'app_private.worker_device_rebind_scope(');
  end loop;
end;
$migration$;

-- Count readers with unfinished pages, including on a second download
-- by a previously idle reader. An in-flight request can always resume.
do $migration$
declare
  definition text;
  anchor constant text := '  if not found then' || chr(10) || '    if (select count(*) from app_private.sync_devices d join auth.sessions s on s.id=d.session_id';
  finish constant text := 'and t.expires_at>clock_timestamp()) >= 4 then';
begin
  definition := pg_get_functiondef('tradebase_api.read_recovery_snapshot(bytea,uuid,uuid,uuid,uuid,text,integer)'::regprocedure);
  definition := replace(definition, chr(13), '');
  if position(anchor in definition)=0 or position(finish in definition)=0 or position('stock_recovery_v1' in definition)=0 then
    raise exception 'Unexpected recovery snapshot definition';
  end if;
  definition := replace(definition,anchor,$start$  if not found or not exists (
    select from app_private.sync_snapshots pending
    where pending.business_id=p_business_id and pending.device_id=reader.id
      and pending.generation=state.generation and pending.expires_at>clock_timestamp()
      and pending.delivered_ordinal<pending.row_count
  ) then
    if (select count(*) from app_private.sync_devices d join auth.sessions s on s.id=d.session_id$start$);
  definition := replace(definition,finish,$quota$and t.expires_at>clock_timestamp()
        and d.id is distinct from state.active_device_id
        and exists (select from app_private.sync_snapshots pending
          where pending.business_id=p_business_id and pending.device_id=d.id
            and pending.generation=state.generation and pending.expires_at>clock_timestamp()
            and pending.delivered_ordinal<pending.row_count)) >= 4 then$quota$);
  execute replace(definition,'    insert into app_private.sync_devices(business_id,user_id,session_id,registration_id,label)',
    '  end if;
  if reader.id is null then
    insert into app_private.sync_devices(business_id,user_id,session_id,registration_id,label)');
end;
$migration$;
commit;
