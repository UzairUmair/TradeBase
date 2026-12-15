-- Apply after enrollment.sql. These endpoints grant snapshot access only.
begin;

create table app_private.worker_recovery_reads (
  transaction_id xid8 primary key,
  business_id uuid not null,
  device_id uuid not null,
  generation bigint not null,
  session_id uuid not null
);
alter table app_private.worker_recovery_reads enable row level security;
revoke all on app_private.worker_recovery_reads from public, anon, authenticated, service_role;

alter function app_private.assert_sync_reader(uuid,uuid,bigint) rename to assert_active_sync_reader;
create function app_private.assert_sync_reader(
  p_business_id uuid, p_device_id uuid, p_generation bigint
) returns void language plpgsql security definer set search_path = pg_catalog as $$
begin
  if exists (
    select 1 from app_private.worker_recovery_reads r
    where r.transaction_id=pg_current_xact_id_if_assigned()
      and (r.business_id,r.device_id,r.generation)=(p_business_id,p_device_id,p_generation)
      and r.session_id=(auth.worker_claims()->>'session_id')::uuid
  ) then return; end if;
  perform app_private.assert_active_sync_reader(p_business_id,p_device_id,p_generation);
end;
$$;
revoke all on function app_private.assert_sync_reader(uuid,uuid,bigint) from public, anon, authenticated, service_role;

create function tradebase_api.read_recovery_snapshot(
  p_token_hash bytea, p_business_id uuid, p_registration_id uuid,
  p_request_id uuid, p_snapshot_id uuid, p_cursor text, p_limit integer
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  actor uuid;
  sid uuid;
  state app_private.business_sync_state%rowtype;
  reader app_private.sync_devices%rowtype;
  result jsonb;
begin
  if p_business_id is null or p_registration_id is null or p_request_id is null
    or p_limit is null or p_limit not between 1 and 200 then
    raise exception 'Invalid recovery snapshot request' using errcode='22023';
  end if;
  select s.account_id, s.session_id into strict actor, sid
    from tradebase_api.resolve_worker_session(p_token_hash) s;
  perform app_private.require_sync_member(p_business_id);
  -- Serialize reader allocation for this member without locking billing state.
  perform pg_advisory_xact_lock(hashtextextended('tradebase-recovery:' || p_business_id::text || ':' || actor::text, 0));
  select * into state from app_private.business_sync_state s where s.business_id=p_business_id;
  if state.generation<1 or not exists (
    select 1 from public.businesses b
    join app_private.worker_business_origin o on o.business_id=b.id and o.account_id=b.owner_user_id
    join app_private.sync_financial_pilot_grants g on g.business_id=b.id and g.revoked_at is null
    join app_private.sync_command_receipts r on r.business_id=b.id
      and r.operation_id=o.initialization_operation_id and r.command='business_init'
    where b.id=p_business_id and b.archived_at is null
  ) then raise exception 'Recoverable business unavailable' using errcode='42501'; end if;

  select * into reader from app_private.sync_devices d
    where d.business_id=p_business_id and d.user_id=actor and d.registration_id=p_registration_id;
  if not found then
    -- An app restart can lose its registration cache while the bearer remains
    -- valid. Reuse the reader of that same authenticated session.
    select * into reader from app_private.sync_devices d
      where d.business_id=p_business_id and d.user_id=actor and d.session_id=sid
        and d.label='TradeBase recovery reader' and d.released_frontier is null
        and d.id is distinct from state.active_device_id
      order by d.created_at, d.id limit 1;
  end if;
  if not found then
    if (select count(*) from app_private.sync_devices d join auth.sessions s on s.id=d.session_id
      join auth.worker_session_tokens t on t.session_id=s.id
      where d.business_id=p_business_id and d.user_id=actor and d.label='TradeBase recovery reader'
        and d.released_frontier is null and s.not_after>clock_timestamp()
        and t.expires_at>clock_timestamp()) >= 4 then
      raise exception 'Recovery device limit reached' using errcode='54000';
    end if;
    insert into app_private.sync_devices(business_id,user_id,session_id,registration_id,label)
      values(p_business_id,actor,sid,p_registration_id,'TradeBase recovery reader')
      returning * into reader;
  end if;
  if reader.session_id<>sid or reader.id=state.active_device_id
    or reader.label<>'TradeBase recovery reader' or reader.released_frontier is not null then
    raise exception 'Recovery installation unavailable' using errcode='42501';
  end if;

  delete from app_private.sync_snapshots s
    where s.business_id=p_business_id and s.device_id=reader.id and s.expires_at<=clock_timestamp();
  if not exists (select 1 from app_private.sync_snapshots s
    where s.business_id=p_business_id and s.device_id=reader.id and s.generation=state.generation
      and s.request_id=p_request_id) and (select count(*) from app_private.sync_snapshots s
    where s.business_id=p_business_id and s.device_id=reader.id) >= 2 then
    raise exception 'Recovery snapshot limit reached' using errcode='54000';
  end if;

  insert into app_private.worker_recovery_reads values
    (pg_current_xact_id(),p_business_id,reader.id,state.generation,sid);
  result := public.sync_snapshot(p_business_id,reader.id,state.generation,
    p_request_id,p_snapshot_id,p_cursor,p_limit);
  if octet_length(result::text)>2097152 then
    raise exception 'Recovery page too large; retry with a smaller limit' using errcode='54000';
  end if;
  delete from app_private.worker_recovery_reads p where p.transaction_id=pg_current_xact_id();
  perform set_config('tradebase.worker_claims','',true);
  return result;
end;
$$;
revoke all on function tradebase_api.read_recovery_snapshot(bytea,uuid,uuid,uuid,uuid,text,integer) from public;
grant execute on function tradebase_api.read_recovery_snapshot(bytea,uuid,uuid,uuid,uuid,text,integer) to tradebase_runtime_api;

commit;
