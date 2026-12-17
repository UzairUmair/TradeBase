-- Apply after billing-recovery-v2.sql. The preview conveys evidence only;
-- replacement rechecks the same conditions inside its guarded transaction.
begin;

create function tradebase_api.preview_recovered_billing_device(
  p_token_hash bytea, p_business_id uuid, p_snapshot_id uuid
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  actor uuid;
  sid uuid;
  preview jsonb;
begin
  select account_id, session_id into strict actor, sid
    from tradebase_api.resolve_worker_session(p_token_hash);
  perform app_private.require_sync_member(p_business_id);

  select jsonb_build_object('schemaVersion', 1, 'accountId', actor,
    'businessId', b.id, 'snapshotId', snapshot.id, 'deviceId', reader.id,
    'previousDeviceId', state.active_device_id, 'generation', state.generation::text,
    'frontier', state.latest_revision::text)
    into preview
    from public.businesses b
    join app_private.worker_business_origin origin
      on (origin.business_id, origin.account_id) = (b.id, actor)
    join app_private.sync_command_receipts init on init.business_id = b.id
      and init.operation_id = origin.initialization_operation_id and init.command = 'business_init'
    join app_private.business_sync_state state on state.business_id = b.id
    join app_private.sync_financial_pilot_grants writer on
      (writer.business_id, writer.account_id, writer.device_id, writer.generation) =
      (b.id, actor, state.active_device_id, state.generation) and writer.revoked_at is null
    join app_private.sync_snapshots snapshot on
      (snapshot.id, snapshot.business_id, snapshot.generation, snapshot.frontier) =
      (p_snapshot_id, b.id, state.generation, state.latest_revision)
    join app_private.sync_devices reader on
      (reader.business_id, reader.id, reader.user_id, reader.session_id) =
      (b.id, snapshot.device_id, actor, sid)
    join app_private.sync_pilot_firebase_sessions firebase
      on (firebase.session_id, firebase.account_id) = (sid, actor)
    where b.id = p_business_id and b.owner_user_id = actor and b.archived_at is null
      and firebase.access_expires_at > clock_timestamp()
      and reader.label = 'TradeBase recovery reader' and reader.released_frontier is null
      and reader.id <> state.active_device_id
      and snapshot.delivered_ordinal = snapshot.row_count and snapshot.expires_at > clock_timestamp()
      and state.generation between 1 and 9007199254740990
      and state.latest_revision between 1 and 9007199254740991;

  if preview is null then
    raise exception 'Current owner recovery snapshot required' using errcode = '42501';
  end if;
  perform set_config('tradebase.worker_claims', '', true);
  return preview;
end;
$$;

revoke all on function tradebase_api.preview_recovered_billing_device(bytea, uuid, uuid)
  from public, anon, authenticated, service_role, tradebase_session_api;
grant execute on function tradebase_api.preview_recovered_billing_device(bytea, uuid, uuid)
  to tradebase_runtime_api;

commit;
