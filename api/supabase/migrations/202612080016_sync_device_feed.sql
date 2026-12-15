-- Phase 4B additive device and raw-record download boundary. Legacy RPCs retain
-- their existing grants; the new command RPC must call assert_sync_device.
begin;

create table app_private.sync_devices (
  business_id uuid not null references public.businesses(id),
  id uuid not null default gen_random_uuid(), user_id uuid not null references auth.users(id),
  session_id uuid not null, registration_id uuid not null,
  label text not null check(length(btrim(label)) between 1 and 120),
  created_at timestamptz not null default clock_timestamp(),
  delivered_revision bigint not null default 0 check(delivered_revision >= 0),
  acknowledged_revision bigint not null default 0 check(acknowledged_revision between 0 and delivered_revision),
  released_frontier bigint check(released_frontier >= 0),
  primary key(business_id,id), unique(business_id,user_id,registration_id)
);
create table app_private.business_sync_state (
  business_id uuid primary key references public.businesses(id),
  latest_revision bigint not null default 0 check(latest_revision >= 0),
  generation bigint not null default 0 check(generation >= 0), active_device_id uuid,
  foreign key(business_id,active_device_id) references app_private.sync_devices(business_id,id),
  check((generation=0)=(active_device_id is null))
);
create table app_private.sync_device_transfers (
  business_id uuid not null references public.businesses(id), generation bigint not null,
  previous_device_id uuid, target_device_id uuid not null, actor_user_id uuid not null,
  frontier bigint not null, lost_device_confirmed boolean not null,
  created_at timestamptz not null default clock_timestamp(), primary key(business_id,generation)
);

-- Explicit reviewed table and key allowlist. In particular, do not add operations,
-- command receipts/mappings, Auth, Storage, gateway locations, or private tables.
-- Drafts are excluded: member RLS hides purchase drafts, so raw replication of
-- that table would widen access. Audits can embed command results and are excluded.
create table app_private.sync_feed_tables (
  table_name text primary key, key_columns text[] not null
);
insert into app_private.sync_feed_tables values
  ('businesses',array['id']), ('business_members',array['business_id','user_id']),
  ('customers',array['id']), ('suppliers',array['id']), ('warehouses',array['id']),
  ('catalog_items',array['id']), ('categories',array['id']), ('units',array['id']),
  ('catalog_variant_links',array['id']), ('business_settings',array['id']),
  ('ledger_accounts',array['business_id','key']), ('financial_accounts',array['id']),
  ('accounting_periods',array['id']), ('journal_entries',array['id']),
  ('journal_lines',array['id']), ('financial_documents',array['id']),
  ('financial_document_items',array['id']), ('payments',array['id']),
  ('payment_allocations',array['id']),
  ('stock_balances',array['business_id','catalog_item_id','warehouse_id']),
  ('stock_movements',array['id']), ('financial_corrections',array['id']),
  ('attachment_metadata',array['business_id','id']);

create table app_private.sync_changes (
  business_id uuid not null references public.businesses(id), revision bigint not null check(revision > 0),
  table_name text not null references app_private.sync_feed_tables(table_name),
  record_key jsonb not null check(jsonb_typeof(record_key)='object'),
  row_data jsonb, deleted boolean not null,
  primary key(business_id,revision),
  check((deleted and row_data is null) or (not deleted and jsonb_typeof(row_data)='object'))
);
create table app_private.sync_current_rows (
  business_id uuid not null references public.businesses(id),
  table_name text not null references app_private.sync_feed_tables(table_name),
  record_key jsonb not null, row_data jsonb not null,
  primary key(business_id,table_name,record_key)
);
-- Snapshot copies are transactionally materialized, then read in bounded pages.
-- Page retries remain identical even when live application records change.
create table app_private.sync_snapshots (
  id uuid primary key default gen_random_uuid(), business_id uuid not null,
  device_id uuid not null, generation bigint not null, request_id uuid not null,
  frontier bigint not null, row_count bigint not null default 0,
  delivered_ordinal bigint not null default 0 check(delivered_ordinal between 0 and row_count),
  expires_at timestamptz not null default (clock_timestamp()+interval '1 hour'),
  foreign key(business_id,device_id) references app_private.sync_devices(business_id,id),
  unique(business_id,device_id,generation,request_id)
);
create table app_private.sync_snapshot_rows (
  snapshot_id uuid not null references app_private.sync_snapshots(id) on delete cascade,
  ordinal bigint not null, table_name text not null, record_key jsonb not null, row_data jsonb not null,
  primary key(snapshot_id,ordinal)
);
do $$ declare t text; begin
  foreach t in array array['sync_devices','business_sync_state','sync_device_transfers','sync_feed_tables',
    'sync_changes','sync_current_rows','sync_snapshots','sync_snapshot_rows'] loop
    execute format('alter table app_private.%I enable row level security',t);
    execute format('revoke all on app_private.%I from public,anon,authenticated,service_role',t);
  end loop;
end $$;

-- A Firebase-linked canonical identity AND an existing verified data session are
-- required. Read Auth's interfaces only; this migration never manages Auth rows.
-- A revoked mapping invalidates still-unexpired JWTs at this boundary immediately.
create function app_private.require_sync_session() returns uuid
language plpgsql security definer set search_path='' as $$
declare claims jsonb; sid uuid;
begin
  if not coalesce(app_private.is_signed_in(),false) then
    raise exception 'Verified Firebase data session required' using errcode='42501'; end if;
  claims:=nullif(pg_catalog.current_setting('request.jwt.claims',true),'')::jsonb;
  if claims->>'role' is distinct from 'authenticated' or claims->>'sub' is distinct from auth.uid()::text
    or coalesce(claims->>'session_id','') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    raise exception 'Verified Firebase data session required' using errcode='42501'; end if;
  sid:=(claims->>'session_id')::uuid;
  perform 1 from app_private.firebase_identities i where i.project_id='tradebase-5a52c'
    and i.user_id=auth.uid() and i.revoked_at is null for share;
  if not found then raise exception 'Verified Firebase data session required' using errcode='42501'; end if;
  if pg_catalog.to_regclass('app_private.firebase_revocations') is not null then
    if exists(select 1 from app_private.firebase_revocations r where r.user_id=auth.uid()) then
      raise exception 'Verified Firebase data session required' using errcode='42501'; end if;
  end if;
  perform 1 from auth.sessions s where s.id=sid and s.user_id=auth.uid() for share;
  if not found then raise exception 'Verified Firebase data session required' using errcode='42501'; end if;
  return sid;
end $$;

create function app_private.require_sync_member(p_business_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare sid uuid;
begin
  sid:=app_private.require_sync_session();
  if not coalesce(app_private.role_has_capability(p_business_id,'trusted_data'),false) then
    raise exception 'Enabled membership required' using errcode='42501'; end if;
  -- Shared by capture, pages, transfers and new sync commands; held through COMMIT.
  perform 1 from public.businesses b where b.id=p_business_id for update;
  if not found then raise exception 'Business unavailable' using errcode='42501'; end if;
  perform 1 from public.business_members m where m.business_id=p_business_id and m.user_id=auth.uid() and m.active for share;
  if not coalesce(app_private.role_has_capability(p_business_id,'trusted_data'),false) then
    raise exception 'Enabled membership required' using errcode='42501'; end if;
  insert into app_private.business_sync_state(business_id) values(p_business_id) on conflict do nothing;
  return sid;
end $$;

-- Released devices retain read/ack access until transfer but cannot post commands.
create function app_private.assert_sync_reader(p_business_id uuid,p_device_id uuid,p_generation bigint) returns void
language plpgsql security definer set search_path='' as $$
declare sid uuid;
begin
  sid:=app_private.require_sync_member(p_business_id);
  if p_generation is null or p_generation<1 or not exists(
    select 1 from app_private.business_sync_state s join app_private.sync_devices d
      on d.business_id=s.business_id and d.id=s.active_device_id
    where s.business_id=p_business_id and s.generation=p_generation and d.id=p_device_id
      and d.user_id=auth.uid() and d.session_id=sid) then
    raise exception 'Active sync device and current generation required' using errcode='42501'; end if;
end $$;
create function app_private.assert_sync_device(p_business_id uuid,p_device_id uuid,p_generation bigint) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform app_private.assert_sync_reader(p_business_id,p_device_id,p_generation);
  if exists(select 1 from app_private.sync_devices d where d.business_id=p_business_id
    and d.id=p_device_id and d.released_frontier is not null) then
    raise exception 'Device released for transfer' using errcode='42501'; end if;
  if exists(select 1 from public.businesses b where b.id=p_business_id and b.archived_at is not null) then
    raise exception 'Business is archived' using errcode='55000'; end if;
end $$;

create function public.register_sync_device(p_business_id uuid,p_registration_id uuid,p_label text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare sid uuid; device app_private.sync_devices%rowtype; state app_private.business_sync_state%rowtype;
begin
  sid:=app_private.require_sync_member(p_business_id);
  if p_registration_id is null or coalesce(length(btrim(p_label)),0) not between 1 and 120 then
    raise exception 'Registration ID and device label required' using errcode='22023'; end if;
  select * into device from app_private.sync_devices d where d.business_id=p_business_id
    and d.user_id=auth.uid() and d.registration_id=p_registration_id;
  if found then
    if device.session_id<>sid or device.label<>btrim(p_label) then
      raise exception 'Registration already used with different session or label' using errcode='22023'; end if;
  else
    insert into app_private.sync_devices(business_id,user_id,session_id,registration_id,label)
      values(p_business_id,auth.uid(),sid,p_registration_id,btrim(p_label)) returning * into device;
  end if;
  select * into state from app_private.business_sync_state s where s.business_id=p_business_id;
  return jsonb_build_object('schemaVersion',1,'businessId',p_business_id,'deviceId',device.id,
    'generation',state.generation::text,'frontier',state.latest_revision::text,
    'active',state.active_device_id is not distinct from device.id);
end $$;

create function public.sync_device_state(p_business_id uuid,p_device_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare sid uuid; device app_private.sync_devices%rowtype; state app_private.business_sync_state%rowtype;
begin
  sid:=app_private.require_sync_member(p_business_id);
  select * into device from app_private.sync_devices d where d.business_id=p_business_id and d.id=p_device_id
    and d.user_id=auth.uid() and d.session_id=sid;
  if not found then raise exception 'Device unavailable' using errcode='42501'; end if;
  select * into state from app_private.business_sync_state s where s.business_id=p_business_id;
  return jsonb_build_object('schemaVersion',1,'businessId',p_business_id,'deviceId',device.id,
    'generation',state.generation::text,'frontier',state.latest_revision::text,
    'activeDeviceId',state.active_device_id,'active',state.active_device_id is not distinct from device.id,
    'deliveredRevision',device.delivered_revision::text,'acknowledgedRevision',device.acknowledged_revision::text,
    'releasedFrontier',device.released_frontier::text);
end $$;

create function public.approve_sync_device_transfer(p_business_id uuid,p_target_device_id uuid,
  p_expected_generation bigint,p_expected_frontier bigint,p_lost_confirmation text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare state app_private.business_sync_state%rowtype; target app_private.sync_devices%rowtype;
  old_device app_private.sync_devices%rowtype; lost boolean;
begin
  perform app_private.require_sync_member(p_business_id);
  if not exists(select 1 from public.businesses b where b.id=p_business_id and b.owner_user_id=auth.uid()) then
    raise exception 'Primary owner approval required' using errcode='42501'; end if;
  select * into state from app_private.business_sync_state s where s.business_id=p_business_id;
  if p_expected_generation is distinct from state.generation or p_expected_frontier is distinct from state.latest_revision then
    raise exception 'Stale generation or frontier' using errcode='40001'; end if;
  select * into target from app_private.sync_devices d where d.business_id=p_business_id and d.id=p_target_device_id;
  if not found or not exists(select 1 from public.business_members m where m.business_id=p_business_id
    and m.user_id=target.user_id and m.active and m.role in ('owner','admin','member'))
    or not exists(select 1 from auth.sessions s where s.id=target.session_id and s.user_id=target.user_id)
    or not exists(select 1 from app_private.firebase_identities i where i.project_id='tradebase-5a52c'
      and i.user_id=target.user_id and i.revoked_at is null) then
    raise exception 'Target device unavailable' using errcode='42501'; end if;
  lost:=p_lost_confirmation is not null;
  if lost and p_lost_confirmation is distinct from ('CONFIRM LOST DEVICE '||coalesce(state.active_device_id::text,'NONE')||' GENERATION '||state.generation::text) then
    raise exception 'Exact lost-device confirmation required' using errcode='22023'; end if;
  if state.active_device_id is not null then
    select * into old_device from app_private.sync_devices d where d.business_id=p_business_id and d.id=state.active_device_id;
    if not lost and (old_device.released_frontier is distinct from state.latest_revision
      or old_device.acknowledged_revision<>state.latest_revision) then
      raise exception 'Old device must synchronize and release, or owner must confirm loss' using errcode='55000'; end if;
  elsif lost then
    raise exception 'No device to declare lost' using errcode='22023';
  end if;
  update app_private.business_sync_state set generation=generation+1,active_device_id=p_target_device_id
    where business_id=p_business_id returning * into state;
  update app_private.sync_devices set delivered_revision=0,acknowledged_revision=0,released_frontier=null
    where business_id=p_business_id and id=p_target_device_id;
  insert into app_private.sync_device_transfers(business_id,generation,previous_device_id,target_device_id,
    actor_user_id,frontier,lost_device_confirmed) values(p_business_id,state.generation,old_device.id,
      p_target_device_id,auth.uid(),state.latest_revision,lost);
  return jsonb_build_object('schemaVersion',1,'businessId',p_business_id,'deviceId',p_target_device_id,
    'generation',state.generation::text,'frontier',state.latest_revision::text,'active',true);
end $$;

-- No sequence: writers acquire the SAME business row lock before allocating a
-- revision and hold it until commit/rollback. A later revision cannot commit first.
create function app_private.record_sync_change(b uuid,t text,k jsonb,r jsonb,is_deleted boolean) returns void
language plpgsql security definer set search_path='' as $$
declare revision_id bigint;
begin
  perform 1 from public.businesses x where x.id=b for update;
  if not found then raise exception 'Sync business unavailable' using errcode='23514'; end if;
  insert into app_private.business_sync_state(business_id) values(b) on conflict do nothing;
  update app_private.business_sync_state set latest_revision=latest_revision+1 where business_id=b
    returning latest_revision into revision_id;
  insert into app_private.sync_changes(business_id,revision,table_name,record_key,row_data,deleted)
    values(b,revision_id,t,k,case when is_deleted then null else r end,is_deleted);
  if is_deleted then
    delete from app_private.sync_current_rows where business_id=b and table_name=t and record_key=k;
  else
    insert into app_private.sync_current_rows(business_id,table_name,record_key,row_data) values(b,t,k,r)
      on conflict(business_id,table_name,record_key) do update set row_data=excluded.row_data;
  end if;
end $$;
create function app_private.capture_sync_change() returns trigger
language plpgsql security definer set search_path='' as $$
declare r jsonb; previous jsonb; b uuid; k jsonb; previous_key jsonb; columns text[];
begin
  if tg_table_schema<>'public' then raise exception 'Sync table is not allowlisted'; end if;
  select key_columns into columns from app_private.sync_feed_tables where table_name=tg_table_name;
  if not found then raise exception 'Sync table is not allowlisted'; end if;
  if tg_op='DELETE' then r:=to_jsonb(old); else r:=to_jsonb(new); end if;
  b:=case when tg_table_name='businesses' then (r->>'id')::uuid else (r->>'business_id')::uuid end;
  select jsonb_object_agg(x,r->x) into k from unnest(columns) x;
  if tg_op='UPDATE' then
    previous:=to_jsonb(old);
    select jsonb_object_agg(x,previous->x) into previous_key from unnest(columns) x;
    if k is distinct from previous_key or (tg_table_name<>'businesses' and r->'business_id' is distinct from previous->'business_id') then
      raise exception 'Replicated record identity is immutable' using errcode='23514'; end if;
  end if;
  perform app_private.record_sync_change(b,tg_table_name,k,r,tg_op='DELETE');
  return null;
end $$;

-- Install capture and seed existing rows while all allowlisted source tables are
-- write-locked. Upgrades therefore have no seed/capture gap or invented tombstones.
do $$ declare t record; r jsonb; b uuid; k jsonb; begin
  for t in select * from app_private.sync_feed_tables order by table_name loop
    execute format('lock table public.%I in share row exclusive mode',t.table_name);
  end loop;
  for t in select * from app_private.sync_feed_tables order by table_name loop
    execute format('create trigger sync_capture after insert or update or delete on public.%I for each row execute function app_private.capture_sync_change()',t.table_name);
    for r in execute format('select to_jsonb(x) from public.%I x',t.table_name) loop
      b:=case when t.table_name='businesses' then (r->>'id')::uuid else (r->>'business_id')::uuid end;
      select jsonb_object_agg(x,r->x) into k from unnest(t.key_columns) x;
      perform app_private.record_sync_change(b,t.table_name,k,r,false);
    end loop;
  end loop;
end $$;

create function public.read_sync_feed(p_business_id uuid,p_device_id uuid,p_generation bigint,
  p_after_revision bigint default 0,p_limit integer default 200,p_until_revision bigint default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare frontier bigint; boundary bigint; next_revision bigint; records jsonb;
begin
  perform app_private.assert_sync_reader(p_business_id,p_device_id,p_generation);
  select latest_revision into frontier from app_private.business_sync_state where business_id=p_business_id;
  boundary:=coalesce(p_until_revision,frontier);
  if p_after_revision is null or p_after_revision<0 or p_after_revision>boundary or boundary>frontier
    or boundary<0 or p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'Invalid feed cursor, boundary or limit' using errcode='22023'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('revision',revision::text,'table',table_name,
      'key',record_key,'row',row_data,'deleted',deleted) order by revision),'[]'::jsonb),
    coalesce(max(revision),p_after_revision) into records,next_revision
  from (select * from app_private.sync_changes where business_id=p_business_id
    and revision>p_after_revision and revision<=boundary order by revision limit p_limit) page;
  -- Skipping to a caller-chosen revision must not attest delivery of skipped rows.
  update app_private.sync_devices set delivered_revision=greatest(delivered_revision,next_revision)
    where business_id=p_business_id and id=p_device_id and delivered_revision>=p_after_revision;
  return jsonb_build_object('schemaVersion',1,'cursorVersion',1,'recordFormat','raw_postgres_rows',
    'revisionEncoding','decimal_string','businessId',p_business_id,'deviceId',p_device_id,
    'generation',p_generation::text,'afterRevision',p_after_revision::text,'nextRevision',next_revision::text,
    'untilRevision',boundary::text,'hasMore',next_revision<boundary,'records',records);
end $$;

create function public.begin_sync_snapshot(p_business_id uuid,p_device_id uuid,p_generation bigint,p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare snapshot app_private.sync_snapshots%rowtype; tables jsonb;
begin
  perform app_private.assert_sync_reader(p_business_id,p_device_id,p_generation);
  if p_request_id is null then raise exception 'Snapshot request ID required' using errcode='22023'; end if;
  select * into snapshot from app_private.sync_snapshots s where s.business_id=p_business_id
    and s.device_id=p_device_id and s.generation=p_generation and s.request_id=p_request_id;
  if found then
    if snapshot.expires_at<=clock_timestamp() then raise exception 'Snapshot expired; use a new request ID' using errcode='55000'; end if;
  else
    -- Bound retained snapshots per device, without silently replacing a live retry.
    delete from app_private.sync_snapshots s where s.business_id=p_business_id and s.device_id=p_device_id
      and (s.expires_at<=clock_timestamp() or s.generation<>p_generation);
    if (select count(*) from app_private.sync_snapshots s where s.business_id=p_business_id and s.device_id=p_device_id)>=2 then
      raise exception 'Two snapshots already retained; finish or wait for expiry' using errcode='54000'; end if;
    insert into app_private.sync_snapshots(business_id,device_id,generation,request_id,frontier)
      select p_business_id,p_device_id,p_generation,p_request_id,latest_revision
      from app_private.business_sync_state where business_id=p_business_id returning * into snapshot;
    insert into app_private.sync_snapshot_rows(snapshot_id,ordinal,table_name,record_key,row_data)
      select snapshot.id,row_number() over(order by table_name collate "C",record_key),table_name,record_key,row_data
      from app_private.sync_current_rows where business_id=p_business_id;
    update app_private.sync_snapshots set row_count=(select count(*) from app_private.sync_snapshot_rows r where r.snapshot_id=snapshot.id)
      where id=snapshot.id returning * into snapshot;
  end if;
  select jsonb_agg(table_name order by table_name) into tables from app_private.sync_feed_tables;
  return jsonb_build_object('schemaVersion',1,'cursorVersion',1,'recordFormat','raw_postgres_rows',
    'revisionEncoding','decimal_string','businessId',p_business_id,'deviceId',p_device_id,'generation',p_generation::text,
    'snapshotId',snapshot.id,'frontier',snapshot.frontier::text,'rowCount',snapshot.row_count::text,
    'expiresAt',snapshot.expires_at,'tables',tables);
end $$;

create function public.read_sync_snapshot(p_business_id uuid,p_device_id uuid,p_generation bigint,
  p_snapshot_id uuid,p_after_ordinal bigint default 0,p_limit integer default 200) returns jsonb
language plpgsql security definer set search_path='' as $$
declare snapshot app_private.sync_snapshots%rowtype; records jsonb; next_ordinal bigint;
begin
  perform app_private.assert_sync_reader(p_business_id,p_device_id,p_generation);
  select * into snapshot from app_private.sync_snapshots s where s.id=p_snapshot_id and s.business_id=p_business_id
    and s.device_id=p_device_id and s.generation=p_generation;
  if not found then raise exception 'Snapshot unavailable' using errcode='42501'; end if;
  if snapshot.expires_at<=clock_timestamp() then raise exception 'Snapshot expired' using errcode='55000'; end if;
  if p_after_ordinal is null or p_after_ordinal<0 or p_after_ordinal>snapshot.row_count
    or p_limit is null or p_limit not between 1 and 1000 then
    raise exception 'Invalid snapshot cursor or limit' using errcode='22023'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('ordinal',ordinal::text,'table',table_name,'key',record_key,
    'row',row_data,'deleted',false) order by ordinal),'[]'::jsonb),coalesce(max(ordinal),p_after_ordinal)
    into records,next_ordinal from (select * from app_private.sync_snapshot_rows where snapshot_id=snapshot.id
      and ordinal>p_after_ordinal order by ordinal limit p_limit) page;
  if p_after_ordinal<=snapshot.delivered_ordinal then
    update app_private.sync_snapshots set delivered_ordinal=greatest(delivered_ordinal,next_ordinal)
      where id=snapshot.id returning * into snapshot;
  end if;
  if snapshot.delivered_ordinal=snapshot.row_count then
    update app_private.sync_devices set delivered_revision=greatest(delivered_revision,snapshot.frontier)
      where business_id=p_business_id and id=p_device_id;
  end if;
  return jsonb_build_object('schemaVersion',1,'cursorVersion',1,'recordFormat','raw_postgres_rows',
    'revisionEncoding','decimal_string','businessId',p_business_id,'deviceId',p_device_id,'generation',p_generation::text,
    'snapshotId',snapshot.id,'frontier',snapshot.frontier::text,'afterOrdinal',p_after_ordinal::text,
    'nextOrdinal',next_ordinal::text,'hasMore',next_ordinal<snapshot.row_count,'records',records);
end $$;

-- Acknowledgement is the caller's applied-download assertion, bounded by data
-- the server delivered. It cannot prove an unsubmitted local outbox is empty.
create function public.acknowledge_sync_frontier(p_business_id uuid,p_device_id uuid,p_generation bigint,p_revision bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare device app_private.sync_devices%rowtype;
begin
  perform app_private.assert_sync_reader(p_business_id,p_device_id,p_generation);
  select * into device from app_private.sync_devices d where d.business_id=p_business_id and d.id=p_device_id;
  if p_revision is null or p_revision<device.acknowledged_revision or p_revision>device.delivered_revision then
    raise exception 'Acknowledgement exceeds delivery or moves backwards' using errcode='22023'; end if;
  update app_private.sync_devices set acknowledged_revision=p_revision where business_id=p_business_id and id=p_device_id;
  return jsonb_build_object('schemaVersion',1,'businessId',p_business_id,'deviceId',p_device_id,
    'generation',p_generation::text,'acknowledgedRevision',p_revision::text);
end $$;
create function public.release_sync_device(p_business_id uuid,p_device_id uuid,p_generation bigint,p_frontier bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare frontier bigint;
begin
  perform app_private.assert_sync_reader(p_business_id,p_device_id,p_generation);
  select latest_revision into frontier from app_private.business_sync_state where business_id=p_business_id;
  if p_frontier is distinct from frontier or not exists(select 1 from app_private.sync_devices d
    where d.business_id=p_business_id and d.id=p_device_id and d.acknowledged_revision=frontier) then
    raise exception 'Synchronize and acknowledge the current frontier before release' using errcode='55000'; end if;
  update app_private.sync_devices set released_frontier=frontier where business_id=p_business_id and id=p_device_id;
  return jsonb_build_object('schemaVersion',1,'businessId',p_business_id,'deviceId',p_device_id,
    'generation',p_generation::text,'releasedFrontier',frontier::text);
end $$;

-- Client transport contract. Keep the lower-level RPCs available for explicit
-- acknowledgement/release; this facade uses the fixed cloud RPC allowlist.
create function public.transfer_sync_device(p_business_id uuid,p_target_device_id uuid,
  p_expected_generation bigint,p_expected_frontier bigint,p_lost_confirmation text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  return public.approve_sync_device_transfer(p_business_id,p_target_device_id,p_expected_generation,
    p_expected_frontier,p_lost_confirmation);
end $$;
create function public.sync_changes(p_business_id uuid,p_device_id uuid,p_generation bigint,
  p_from_cursor text default '0',p_limit integer default 200,p_until_cursor text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare page jsonb; changes jsonb;
begin
  if p_from_cursor is null or p_from_cursor !~ '^(0|[1-9][0-9]{0,18})$'
    or (p_until_cursor is not null and p_until_cursor !~ '^(0|[1-9][0-9]{0,18})$')
    or p_from_cursor::numeric>9223372036854775807
    or (p_until_cursor is not null and p_until_cursor::numeric>9223372036854775807) then
    raise exception 'Invalid decimal revision cursor' using errcode='22023'; end if;
  page:=public.read_sync_feed(p_business_id,p_device_id,p_generation,p_from_cursor::bigint,p_limit,p_until_cursor::bigint);
  select coalesce(jsonb_agg(jsonb_build_object('revision',x->'revision','table',x->'table',
    'key',x->'key','row',x->'row') order by ord),'[]'::jsonb) into changes
    from jsonb_array_elements(page->'records') with ordinality as item(x,ord);
  return jsonb_build_object('schemaVersion',1,'cursorVersion',1,'accountId',auth.uid(),
    'businessId',p_business_id,'deviceId',p_device_id,'deviceGeneration',p_generation::text,
    'fromCursor',page->'afterRevision','nextCursor',page->'nextRevision','untilCursor',page->'untilRevision',
    'hasMore',page->'hasMore','changes',changes,'recordFormat','raw_postgres_rows');
end $$;
create function public.sync_snapshot(p_business_id uuid,p_device_id uuid,p_generation bigint,
  p_request_id uuid,p_snapshot_id uuid default null,p_from_cursor text default '0',p_limit integer default 200) returns jsonb
language plpgsql security definer set search_path='' as $$
declare snapshot jsonb; page jsonb; changes jsonb;
begin
  if p_from_cursor is null or p_from_cursor !~ '^(0|[1-9][0-9]{0,18})$'
    or p_from_cursor::numeric>9223372036854775807 then
    raise exception 'Invalid decimal snapshot cursor' using errcode='22023'; end if;
  snapshot:=public.begin_sync_snapshot(p_business_id,p_device_id,p_generation,p_request_id);
  if p_snapshot_id is not null and p_snapshot_id is distinct from (snapshot->>'snapshotId')::uuid then
    raise exception 'Snapshot request identity mismatch' using errcode='42501'; end if;
  page:=public.read_sync_snapshot(p_business_id,p_device_id,p_generation,(snapshot->>'snapshotId')::uuid,
    p_from_cursor::bigint,p_limit);
  select coalesce(jsonb_agg(jsonb_build_object('revision',page->'frontier','ordinal',x->'ordinal',
    'table',x->'table','key',x->'key','row',x->'row') order by ord),'[]'::jsonb) into changes
    from jsonb_array_elements(page->'records') with ordinality as item(x,ord);
  return jsonb_build_object('schemaVersion',1,'cursorVersion',1,'accountId',auth.uid(),
    'businessId',p_business_id,'deviceId',p_device_id,'deviceGeneration',p_generation::text,
    'snapshotId',snapshot->'snapshotId','frontier',snapshot->'frontier','rowCount',snapshot->'rowCount',
    'expiresAt',snapshot->'expiresAt','tables',snapshot->'tables',
    'fromCursor',page->'afterOrdinal','nextCursor',page->'nextOrdinal','hasMore',page->'hasMore',
    'changes',changes,'recordFormat','raw_postgres_rows');
end $$;

revoke all on function app_private.require_sync_session(),app_private.require_sync_member(uuid),
  app_private.assert_sync_reader(uuid,uuid,bigint),app_private.assert_sync_device(uuid,uuid,bigint),
  app_private.record_sync_change(uuid,text,jsonb,jsonb,boolean),app_private.capture_sync_change()
  from public,anon,authenticated,service_role;
revoke all on function public.register_sync_device(uuid,uuid,text),public.sync_device_state(uuid,uuid),
  public.approve_sync_device_transfer(uuid,uuid,bigint,bigint,text),
  public.read_sync_feed(uuid,uuid,bigint,bigint,integer,bigint),
  public.begin_sync_snapshot(uuid,uuid,bigint,uuid),public.read_sync_snapshot(uuid,uuid,bigint,uuid,bigint,integer),
  public.acknowledge_sync_frontier(uuid,uuid,bigint,bigint),public.release_sync_device(uuid,uuid,bigint,bigint)
  from public,anon,authenticated,service_role;
revoke all on function public.transfer_sync_device(uuid,uuid,bigint,bigint,text),
  public.sync_changes(uuid,uuid,bigint,text,integer,text),
  public.sync_snapshot(uuid,uuid,bigint,uuid,uuid,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.transfer_sync_device(uuid,uuid,bigint,bigint,text),
  public.sync_changes(uuid,uuid,bigint,text,integer,text),
  public.sync_snapshot(uuid,uuid,bigint,uuid,uuid,text,integer) to authenticated;
grant execute on function public.register_sync_device(uuid,uuid,text),public.sync_device_state(uuid,uuid),
  public.approve_sync_device_transfer(uuid,uuid,bigint,bigint,text),
  public.read_sync_feed(uuid,uuid,bigint,bigint,integer,bigint),
  public.begin_sync_snapshot(uuid,uuid,bigint,uuid),public.read_sync_snapshot(uuid,uuid,bigint,uuid,bigint,integer),
  public.acknowledge_sync_frontier(uuid,uuid,bigint,bigint),public.release_sync_device(uuid,uuid,bigint,bigint)
  to authenticated;
commit;
