-- Pilot-only proof of possession for a new verified Firebase bridge session.
-- Existing financial entry points still require the exact bound session.
begin;

create extension if not exists pgcrypto with schema extensions;

create table app_private.sync_pilot_firebase_sessions (
  session_id uuid primary key,
  account_id uuid not null,
  firebase_project text not null,
  firebase_subject text not null,
  issued_at timestamptz not null,
  access_expires_at timestamptz not null,
  foreign key (firebase_project,firebase_subject) references app_private.firebase_identities(project_id,subject)
);
create index sync_pilot_firebase_sessions_expiry on app_private.sync_pilot_firebase_sessions(access_expires_at);

create table app_private.sync_pilot_device_proofs (
  business_id uuid not null,
  device_id uuid not null,
  generation bigint not null,
  account_id uuid not null,
  firebase_project text not null,
  firebase_subject text not null,
  proof_key bytea not null check (octet_length(proof_key)=32),
  current_session_issued_at timestamptz not null,
  primary key (business_id,device_id,generation),
  foreign key (business_id,device_id) references app_private.sync_devices(business_id,id),
  foreign key (firebase_project,firebase_subject) references app_private.firebase_identities(project_id,subject)
);

create table app_private.sync_pilot_rebind_challenges (
  challenge_id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  device_id uuid not null,
  generation bigint not null,
  previous_session_id uuid not null,
  new_session_id uuid not null,
  nonce bytea not null default extensions.gen_random_bytes(32) check (octet_length(nonce)=32),
  expires_at_ms bigint not null,
  unique (business_id,device_id,generation,new_session_id),
  foreign key (business_id,device_id,generation) references app_private.sync_pilot_device_proofs
);

alter table app_private.sync_pilot_firebase_sessions enable row level security;
alter table app_private.sync_pilot_device_proofs enable row level security;
alter table app_private.sync_pilot_rebind_challenges enable row level security;
revoke all on app_private.sync_pilot_firebase_sessions,app_private.sync_pilot_device_proofs,
  app_private.sync_pilot_rebind_challenges from public,anon,authenticated,service_role;

-- Only the Firebase bridge can attest a session. Its verified provider
-- identity and authenticated account must agree with live server records.
create function public.record_sync_pilot_firebase_session_v1(
  p_session_id uuid,p_account_id uuid,p_project_id text,p_subject text,p_access_expires_at timestamptz
) returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare issued timestamptz;
begin
  if p_project_id is distinct from 'tradebase-5a52c' or p_access_expires_at is null
    or p_access_expires_at<=clock_timestamp() or p_access_expires_at>clock_timestamp()+interval '24 hours'
    or not app_private.firebase_user_enabled(p_account_id) then
    raise exception 'Verified Firebase pilot session required' using errcode='42501';
  end if;
  perform 1 from app_private.firebase_identities i where i.project_id=p_project_id
    and i.subject=p_subject and i.user_id=p_account_id and i.revoked_at is null for share;
  if not found then raise exception 'Verified Firebase pilot session required' using errcode='42501'; end if;
  select s.created_at into issued from auth.sessions s where s.id=p_session_id and s.user_id=p_account_id
    and (s.not_after is null or s.not_after>clock_timestamp()) for share;
  if issued is null or issued>clock_timestamp() then
    raise exception 'Verified Firebase pilot session required' using errcode='42501';
  end if;
  delete from app_private.sync_pilot_firebase_sessions a where a.access_expires_at<=clock_timestamp();
  insert into app_private.sync_pilot_firebase_sessions
    (session_id,account_id,firebase_project,firebase_subject,issued_at,access_expires_at)
  values (p_session_id,p_account_id,p_project_id,p_subject,issued,p_access_expires_at)
  on conflict (session_id) do nothing;
  if not exists(select 1 from app_private.sync_pilot_firebase_sessions a where a.session_id=p_session_id
    and (a.account_id,a.firebase_project,a.firebase_subject,a.issued_at,a.access_expires_at) =
      (p_account_id,p_project_id,p_subject,issued,p_access_expires_at)) then
    raise exception 'Verified Firebase pilot session required' using errcode='42501';
  end if;
  return true;
end $$;
revoke all on function public.record_sync_pilot_firebase_session_v1(uuid,uuid,text,text,timestamptz)
  from public,anon,authenticated,service_role;
grant execute on function public.record_sync_pilot_firebase_session_v1(uuid,uuid,text,text,timestamptz) to service_role;

-- Every operation uses the business lock also held by financial posting,
-- reservation, approval and revocation. The old device must still have
-- an active unreleased authority and a live Auth session record. Its
-- expired access JWT can be renewed without relaxing the binding check.
create function app_private.require_pilot_rebind_scope(b uuid,d uuid,g bigint)
returns app_private.sync_pilot_firebase_sessions language plpgsql set search_path=pg_catalog as $$
declare old_session uuid; session app_private.sync_pilot_firebase_sessions%rowtype; sid uuid;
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
  if not found then raise exception 'Current pilot billing device required' using errcode='42501'; end if;
  select a.* into session from app_private.sync_pilot_firebase_sessions a
  join auth.sessions live on live.id=a.session_id and live.user_id=a.account_id
  where a.session_id=sid and a.account_id=auth.uid() and a.access_expires_at>clock_timestamp()
    and (live.not_after is null or live.not_after>clock_timestamp());
  if not found or not exists(select 1 from app_private.firebase_identities i
    where i.project_id=session.firebase_project and i.subject=session.firebase_subject
      and i.user_id=session.account_id and i.revoked_at is null) then
    raise exception 'Verified Firebase pilot session required' using errcode='42501';
  end if;
  return session;
end $$;

create function app_private.pilot_rebind_reply(b uuid,d uuid,g bigint,is_bound boolean) returns jsonb
language sql stable set search_path=pg_catalog as $$
  select jsonb_build_object('schemaVersion',1,'accountId',auth.uid(),'businessId',b,
    'deviceId',d,'generation',g::text,'bound',is_bound)
$$;

create function app_private.pilot_rebind_message(
  c app_private.sync_pilot_rebind_challenges,s app_private.sync_pilot_firebase_sessions
) returns text language sql immutable set search_path=pg_catalog as $$
  select concat_ws(':','tradebase-pilot-device-rebind-v1',s.account_id,
    encode(sha256(convert_to(s.firebase_project||':'||s.firebase_subject,'UTF8')),'hex'),
    c.business_id,c.device_id,c.generation,c.previous_session_id,c.new_session_id,
    c.challenge_id,encode(c.nonce,'hex'),c.expires_at_ms)
$$;

-- Fixed-length comparison avoiding a first-different-byte exit.
create function app_private.pilot_proof_matches(a bytea,b bytea) returns boolean
language plpgsql immutable strict set search_path=pg_catalog as $$
declare difference integer:=0;
begin
  if octet_length(a)<>32 or octet_length(b)<>32 then return false; end if;
  for n in 0..31 loop difference:=difference | (get_byte(a,n) # get_byte(b,n)); end loop;
  return difference=0;
end $$;
revoke all on function app_private.require_pilot_rebind_scope(uuid,uuid,bigint),
  app_private.pilot_rebind_reply(uuid,uuid,bigint,boolean),
  app_private.pilot_rebind_message(app_private.sync_pilot_rebind_challenges,app_private.sync_pilot_firebase_sessions),
  app_private.pilot_proof_matches(bytea,bytea) from public,anon,authenticated,service_role;

create function public.sync_pilot_enroll_device_proof_v1(p_business_id uuid,p_device_id uuid,p_device_generation bigint,p_key_hex text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare s app_private.sync_pilot_firebase_sessions;
begin
  if p_key_hex is null or p_key_hex !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid pilot device proof key' using errcode='22023';
  end if;
  s:=app_private.require_pilot_rebind_scope(p_business_id,p_device_id,p_device_generation);
  perform app_private.assert_sync_device(p_business_id,p_device_id,p_device_generation);
  insert into app_private.sync_pilot_device_proofs
    (business_id,device_id,generation,account_id,firebase_project,firebase_subject,proof_key,current_session_issued_at)
  values (p_business_id,p_device_id,p_device_generation,s.account_id,s.firebase_project,s.firebase_subject,decode(p_key_hex,'hex'),s.issued_at)
  on conflict (business_id,device_id,generation) do nothing;
  if not exists(select 1 from app_private.sync_pilot_device_proofs k where k.business_id=p_business_id
    and k.device_id=p_device_id and k.generation=p_device_generation
    and (k.account_id,k.firebase_project,k.firebase_subject,k.current_session_issued_at) =
      (s.account_id,s.firebase_project,s.firebase_subject,s.issued_at)
    and app_private.pilot_proof_matches(k.proof_key,decode(p_key_hex,'hex'))) then
    raise exception 'Pilot possession enrollment is unavailable' using errcode='42501';
  end if;
  return app_private.pilot_rebind_reply(p_business_id,p_device_id,p_device_generation,true);
end $$;

create function public.sync_pilot_begin_rebind_v1(p_business_id uuid,p_device_id uuid,p_device_generation bigint)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare s app_private.sync_pilot_firebase_sessions; k app_private.sync_pilot_device_proofs;
  c app_private.sync_pilot_rebind_challenges; current_session uuid; now_ms bigint;
begin
  s:=app_private.require_pilot_rebind_scope(p_business_id,p_device_id,p_device_generation);
  select d.session_id into strict current_session from app_private.sync_devices d
    where d.business_id=p_business_id and d.id=p_device_id;
  select * into k from app_private.sync_pilot_device_proofs p
    where p.business_id=p_business_id and p.device_id=p_device_id and p.generation=p_device_generation
      and (p.account_id,p.firebase_project,p.firebase_subject)=(s.account_id,s.firebase_project,s.firebase_subject);
  if not found then raise exception 'Pilot possession enrollment required' using errcode='42501'; end if;
  if current_session=s.session_id then
    return app_private.pilot_rebind_reply(p_business_id,p_device_id,p_device_generation,true);
  end if;
  if s.issued_at<=k.current_session_issued_at then
    raise exception 'Newer pilot Firebase session required' using errcode='42501';
  end if;
  now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  delete from app_private.sync_pilot_rebind_challenges x where x.business_id=p_business_id and x.device_id=p_device_id
    and x.generation=p_device_generation and (x.expires_at_ms<=now_ms or x.previous_session_id<>current_session);
  insert into app_private.sync_pilot_rebind_challenges
    (business_id,device_id,generation,previous_session_id,new_session_id,expires_at_ms)
  values (p_business_id,p_device_id,p_device_generation,current_session,s.session_id,
    least(now_ms+90000,floor(extract(epoch from s.access_expires_at)*1000)::bigint))
  on conflict (business_id,device_id,generation,new_session_id) do nothing;
  select * into strict c from app_private.sync_pilot_rebind_challenges x where x.business_id=p_business_id
    and x.device_id=p_device_id and x.generation=p_device_generation and x.new_session_id=s.session_id;
  return app_private.pilot_rebind_reply(p_business_id,p_device_id,p_device_generation,false) ||
    jsonb_build_object('challengeId',c.challenge_id,'message',app_private.pilot_rebind_message(c,s),'expiresAtMs',c.expires_at_ms);
end $$;

create function public.sync_pilot_finish_rebind_v1(
  p_business_id uuid,p_device_id uuid,p_device_generation bigint,p_challenge_id uuid,p_proof_hex text
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare s app_private.sync_pilot_firebase_sessions; k app_private.sync_pilot_device_proofs;
  c app_private.sync_pilot_rebind_challenges; current_session uuid;
begin
  if p_proof_hex is null or p_proof_hex !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid pilot device proof' using errcode='22023';
  end if;
  s:=app_private.require_pilot_rebind_scope(p_business_id,p_device_id,p_device_generation);
  select d.session_id into strict current_session from app_private.sync_devices d
    where d.business_id=p_business_id and d.id=p_device_id;
  select * into k from app_private.sync_pilot_device_proofs p
    where p.business_id=p_business_id and p.device_id=p_device_id and p.generation=p_device_generation
      and (p.account_id,p.firebase_project,p.firebase_subject)=(s.account_id,s.firebase_project,s.firebase_subject);
  if not found or s.issued_at<=k.current_session_issued_at then
    raise exception 'Pilot device proof unavailable' using errcode='42501';
  end if;
  select * into c from app_private.sync_pilot_rebind_challenges x where x.challenge_id=p_challenge_id
    and (x.business_id,x.device_id,x.generation,x.previous_session_id,x.new_session_id)=
      (p_business_id,p_device_id,p_device_generation,current_session,s.session_id)
    and x.expires_at_ms>floor(extract(epoch from clock_timestamp())*1000)::bigint;
  if not found or not app_private.pilot_proof_matches(
    extensions.hmac(convert_to(app_private.pilot_rebind_message(c,s),'UTF8'),k.proof_key,'sha256'),
    decode(p_proof_hex,'hex')) then
    raise exception 'Pilot device proof unavailable' using errcode='42501';
  end if;
  update app_private.sync_devices set session_id=s.session_id
    where business_id=p_business_id and id=p_device_id and session_id=current_session;
  if not found then raise exception 'Pilot device proof unavailable' using errcode='42501'; end if;
  update app_private.sync_pilot_device_proofs set current_session_issued_at=s.issued_at
    where business_id=p_business_id and device_id=p_device_id and generation=p_device_generation;
  delete from app_private.sync_pilot_rebind_challenges where business_id=p_business_id and device_id=p_device_id
    and generation=p_device_generation;
  return app_private.pilot_rebind_reply(p_business_id,p_device_id,p_device_generation,true);
end $$;

revoke all on function public.sync_pilot_enroll_device_proof_v1(uuid,uuid,bigint,text),
  public.sync_pilot_begin_rebind_v1(uuid,uuid,bigint),public.sync_pilot_finish_rebind_v1(uuid,uuid,bigint,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.sync_pilot_enroll_device_proof_v1(uuid,uuid,bigint,text),
  public.sync_pilot_begin_rebind_v1(uuid,uuid,bigint),public.sync_pilot_finish_rebind_v1(uuid,uuid,bigint,uuid,text)
  to authenticated;

commit;
