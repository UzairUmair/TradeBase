-- Local rehearsal only. Apply after billing-recovery-receipts.sql as migration owner.
begin;
create function tradebase_api.replace_recovered_billing_device(
  p_token_hash bytea, p_business_id uuid, p_device_id uuid, p_snapshot_id uuid,
  p_expected_generation bigint, p_expected_frontier bigint, p_confirmed_previous_device uuid
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  receipt jsonb;
begin
  perform tradebase_api.resolve_worker_session(p_token_hash);
  -- The private operation locks the business before checking owner, current
  -- grant and session-bound reader. Only exact replay may outlive the snapshot.
  receipt := app_private.replace_recovered_billing_device(
    p_business_id, p_device_id, p_snapshot_id, p_expected_generation,
    p_expected_frontier, p_confirmed_previous_device);
  perform set_config('tradebase.worker_claims', '', true);
  return receipt;
end $$;
revoke all on function tradebase_api.replace_recovered_billing_device(bytea,uuid,uuid,uuid,bigint,bigint,uuid) from public;
grant execute on function tradebase_api.replace_recovered_billing_device(bytea,uuid,uuid,uuid,bigint,bigint,uuid) to tradebase_runtime_api;
commit;
