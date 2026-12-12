-- Apply after session.sql. The runtime login receives only tradebase_runtime_api.
begin;

do $$ begin
  if not exists (select from pg_roles where rolname = 'tradebase_runtime_api') then
    create role tradebase_runtime_api nologin;
  end if;
  if not exists (select from pg_roles where rolname = 'tradebase_rpc_owner') then
    create role tradebase_rpc_owner nologin nobypassrls;
  end if;
end $$;

grant authenticated to tradebase_rpc_owner;
grant usage on schema tradebase_api to tradebase_runtime_api, tradebase_rpc_owner;

-- Managed Postgres may reserve PostgREST's request.jwt.* namespace. The
-- Worker sets a private context and the Neon port deliberately never falls
-- back to ambient PostgREST claims. Keep the historical migrations intact.
create function auth.worker_claims() returns jsonb
language sql stable set search_path = pg_catalog as $$
  select nullif(current_setting('tradebase.worker_claims', true), '')::jsonb
$$;
revoke all on function auth.worker_claims() from public;
grant execute on function auth.worker_claims() to anon, authenticated, service_role;

create or replace function auth.uid() returns uuid
language sql stable set search_path = pg_catalog as $$
  select (auth.worker_claims()->>'sub')::uuid
$$;

create or replace function auth.role() returns text
language sql stable set search_path = pg_catalog as $$
  select auth.worker_claims()->>'role'
$$;

create or replace function app_private.is_signed_in() returns boolean
language sql stable security definer set search_path = pg_catalog as $$
  select auth.uid() is not null
    and not coalesce((auth.worker_claims()->>'is_anonymous')::boolean, false)
    and app_private.firebase_user_enabled(auth.uid())
$$;

create or replace function app_private.require_sync_session() returns uuid
language plpgsql security definer set search_path = pg_catalog as $$
declare
  claims jsonb := auth.worker_claims();
  sid uuid;
begin
  if not coalesce(app_private.is_signed_in(), false)
    or claims->>'role' is distinct from 'authenticated'
    or claims->>'sub' is distinct from auth.uid()::text
    or coalesce(claims->>'session_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    raise exception 'Verified Firebase data session required' using errcode = '42501';
  end if;
  sid := (claims->>'session_id')::uuid;
  perform 1 from app_private.firebase_identities i
    where i.project_id = 'tradebase-5a52c' and i.user_id = auth.uid() and i.revoked_at is null
    for share;
  if not found or not app_private.firebase_user_enabled(auth.uid()) then
    raise exception 'Verified Firebase data session required' using errcode = '42501';
  end if;
  perform 1 from auth.sessions s where s.id = sid and s.user_id = auth.uid()
    and s.not_after > clock_timestamp() for share;
  if not found then
    raise exception 'Verified Firebase data session required' using errcode = '42501';
  end if;
  return sid;
end;
$$;

create function tradebase_api.resolve_worker_session(p_token_hash bytea)
returns table(account_id uuid, session_id uuid)
language plpgsql security definer set search_path = pg_catalog as $$
declare
  actor uuid;
  session_identifier uuid;
begin
  if p_token_hash is null or octet_length(p_token_hash) <> 32 then
    raise exception 'Session unavailable' using errcode = '28000';
  end if;
  -- Resolve the candidate first, then lock identity and session in the same
  -- order as provisioning/revocation. Hold those locks until the RPC commits.
  select s.user_id, s.id into actor, session_identifier
    from auth.worker_session_tokens t join auth.sessions s on s.id = t.session_id
    where t.token_hash = p_token_hash;
  perform 1 from app_private.firebase_identities i
    where i.user_id = actor and i.project_id = 'tradebase-5a52c' and i.revoked_at is null for share;
  if not found or not app_private.firebase_user_enabled(actor) then
    raise exception 'Session unavailable' using errcode = '28000';
  end if;
  perform 1 from auth.sessions s
    where s.id = session_identifier and s.user_id = actor and s.not_after > clock_timestamp() for share;
  if not found then raise exception 'Session unavailable' using errcode = '28000'; end if;
  perform 1 from auth.worker_session_tokens t
    where t.session_id = session_identifier and t.token_hash = p_token_hash
      and t.expires_at > clock_timestamp() for share;
  if not found then raise exception 'Session unavailable' using errcode = '28000'; end if;

  perform set_config('tradebase.worker_claims', jsonb_build_object(
    'sub', actor, 'session_id', session_identifier, 'role', 'authenticated',
    'is_anonymous', false)::text, true);
  return query select actor, session_identifier;
end;
$$;
revoke all on function tradebase_api.resolve_worker_session(bytea) from public;
grant execute on function tradebase_api.resolve_worker_session(bytea) to tradebase_rpc_owner;

-- Possession of the original bearer authorizes deletion of that session only.
-- Logout is idempotent and works after access expiry.
create function tradebase_api.revoke_worker_session(p_token_hash bytea)
returns void language sql security definer set search_path = pg_catalog as $$
  delete from auth.sessions s
    using auth.worker_session_tokens t
    where s.id = t.session_id and t.token_hash = p_token_hash
$$;
revoke all on function tradebase_api.revoke_worker_session(bytea) from public;
grant execute on function tradebase_api.revoke_worker_session(bytea) to tradebase_rpc_owner;

-- Deliberately owned by a non-login, RLS-subject role. It inherits only the
-- grants the application RLS policies and already reviewed RPCs expect.
create function tradebase_api.dispatch_worker_rpc(p_token_hash bytea, p_operation text, p_body jsonb)
returns jsonb language plpgsql security definer
set search_path = pg_catalog
as $$
declare actor uuid;
begin
  if jsonb_typeof(p_body) is distinct from 'object' then
    raise exception 'Invalid request body' using errcode = '22023';
  end if;
  if p_operation = 'logout' then
    perform tradebase_api.revoke_worker_session(p_token_hash);
    return 'null'::jsonb;
  end if;

  select s.account_id into strict actor from tradebase_api.resolve_worker_session(p_token_hash) s;
  case p_operation
    when 'user' then
      return jsonb_build_object('id', actor);
    when 'business_members' then
      if p_body ? 'user_id' and (p_body->>'user_id')::uuid is distinct from actor then
        raise exception 'Account unavailable' using errcode = '42501';
      end if;
      return (
        select coalesce(jsonb_agg(jsonb_build_object('role', m.role, 'businesses',
          jsonb_build_object('id', b.id, 'name', b.name, 'currency_code', b.currency_code,
            'owner_user_id', b.owner_user_id, 'archived_at', b.archived_at, 'version', b.version))
          order by m.business_id), '[]'::jsonb)
        from public.business_members m join public.businesses b on b.id = m.business_id
        where m.user_id = actor and m.active
      );
    when 'businesses' then
      return (
        select coalesce(jsonb_agg(to_jsonb(b)), '[]'::jsonb)
        from public.businesses b where b.id = (p_body->>'business_id')::uuid
      );
    when 'operations' then
      return (
        select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'command', o.command,
          'payload', o.payload, 'result', o.result, 'actor_user_id', o.actor_user_id)), '[]'::jsonb)
        from public.operations o where o.business_id = (p_body->>'business_id')::uuid
          and o.id = (p_body->>'operation_id')::uuid
      );
    when 'attachment_metadata' then
      return (
        select coalesce(jsonb_agg(to_jsonb(a)), '[]'::jsonb)
        from public.attachment_metadata a where a.business_id = (p_body->>'business_id')::uuid
          and a.id = (p_body->>'attachment_id')::uuid
      );
    when 'rpc/create_business' then
      return to_jsonb(public.create_business(
        p_body->>'p_name',
        p_body->>'p_currency_code',
        (p_body->>'p_operation_id')::uuid));
    when 'rpc/set_business_archived' then
      return to_jsonb(public.set_business_archived(
        (p_body->>'p_business_id')::uuid,
        (p_body->>'p_archived')::boolean,
        (p_body->>'p_expected_version')::bigint,
        p_body->>'p_reason'));
    when 'rpc/sync_post_command' then
      return to_jsonb(public.sync_post_command(
        (p_body->>'business_id')::uuid,
        (p_body->>'operation_id')::uuid,
        p_body->>'command',
        p_body->'payload',
        p_body->'envelope'));
    when 'rpc/sync_post_reserved_document_v1' then
      return to_jsonb(public.sync_post_reserved_document_v1(
        (p_body->>'business_id')::uuid,
        (p_body->>'operation_id')::uuid,
        p_body->>'command',
        p_body->'payload',
        p_body->'envelope',
        (p_body->>'reservation_id')::uuid,
        (p_body->>'number_value')::bigint));
    when 'rpc/sync_command_receipt' then
      return to_jsonb(public.sync_command_receipt(
        (p_body->>'business_id')::uuid,
        (p_body->>'operation_id')::uuid,
        (p_body->>'device_id')::uuid,
        (p_body->>'device_generation')::bigint));
    when 'rpc/reserve_sync_document_numbers_v1' then
      return to_jsonb(public.reserve_sync_document_numbers_v1(
        (p_body->>'business_id')::uuid,
        (p_body->>'device_id')::uuid,
        (p_body->>'device_generation')::bigint,
        (p_body->>'request_id')::uuid,
        p_body->>'document_type',
        (p_body->>'batch_size')::integer));
    when 'rpc/sync_document_numbering_status_v1' then
      return to_jsonb(public.sync_document_numbering_status_v1(
        (p_body->>'business_id')::uuid,
        (p_body->>'device_id')::uuid,
        (p_body->>'device_generation')::bigint));
    when 'rpc/sync_pilot_eligibility_v1' then
      return to_jsonb(public.sync_pilot_eligibility_v1(
        (p_body->>'p_business_id')::uuid,
        (p_body->>'p_device_id')::uuid,
        (p_body->>'p_device_generation')::bigint));
    when 'rpc/sync_pilot_enroll_device_proof_v1' then
      return to_jsonb(public.sync_pilot_enroll_device_proof_v1(
        (p_body->>'p_business_id')::uuid,
        (p_body->>'p_device_id')::uuid,
        (p_body->>'p_device_generation')::bigint,
        p_body->>'p_key_hex'));
    when 'rpc/sync_pilot_begin_rebind_v1' then
      return to_jsonb(public.sync_pilot_begin_rebind_v1(
        (p_body->>'p_business_id')::uuid,
        (p_body->>'p_device_id')::uuid,
        (p_body->>'p_device_generation')::bigint));
    when 'rpc/sync_pilot_finish_rebind_v1' then
      return to_jsonb(public.sync_pilot_finish_rebind_v1(
        (p_body->>'p_business_id')::uuid,
        (p_body->>'p_device_id')::uuid,
        (p_body->>'p_device_generation')::bigint,
        (p_body->>'p_challenge_id')::uuid,
        p_body->>'p_proof_hex'));
    when 'rpc/sync_pilot_enrollment_status_v1' then
      return to_jsonb(public.sync_pilot_enrollment_status_v1(
        (p_body->>'p_business_id')::uuid,
        (p_body->>'p_registration_id')::uuid,
        (p_body->>'p_initialization_operation_id')::uuid));
    when 'rpc/register_sync_device' then
      return to_jsonb(public.register_sync_device(
        (p_body->>'p_business_id')::uuid,
        (p_body->>'p_registration_id')::uuid,
        p_body->>'p_label'));
    when 'rpc/transfer_sync_device' then
      return to_jsonb(public.transfer_sync_device(
        (p_body->>'p_business_id')::uuid,
        (p_body->>'p_target_device_id')::uuid,
        (p_body->>'p_expected_generation')::bigint,
        (p_body->>'p_expected_frontier')::bigint,
        p_body->>'p_lost_confirmation'));
    when 'rpc/sync_changes' then
      return to_jsonb(public.sync_changes(
        (p_body->>'p_business_id')::uuid,
        (p_body->>'p_device_id')::uuid,
        (p_body->>'p_generation')::bigint,
        coalesce(p_body->>'p_from_cursor', '0'),
        coalesce((p_body->>'p_limit')::integer, 200),
        p_body->>'p_until_cursor'));
    when 'rpc/sync_snapshot' then
      return to_jsonb(public.sync_snapshot(
        (p_body->>'p_business_id')::uuid,
        (p_body->>'p_device_id')::uuid,
        (p_body->>'p_generation')::bigint,
        (p_body->>'p_request_id')::uuid,
        (p_body->>'p_snapshot_id')::uuid,
        coalesce(p_body->>'p_from_cursor', '0'),
        coalesce((p_body->>'p_limit')::integer, 200)));
    else
      raise exception 'Unsupported operation' using errcode = '0A000';
  end case;
end;
$$;
revoke all on function tradebase_api.dispatch_worker_rpc(bytea, text, jsonb) from public;

create function tradebase_api.invoke_worker_rpc(p_token_hash bytea, p_operation text, p_body jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare result jsonb;
begin
  perform set_config('tradebase.worker_claims', '', true);
  result := tradebase_api.dispatch_worker_rpc(p_token_hash, p_operation, p_body);
  perform set_config('tradebase.worker_claims', '', true);
  return result;
end;
$$;
revoke all on function tradebase_api.invoke_worker_rpc(bytea, text, jsonb) from public;
grant execute on function tradebase_api.invoke_worker_rpc(bytea, text, jsonb) to tradebase_runtime_api;

-- ALTER OWNER requires the new owner to have CREATE briefly. The migration
-- owner must have ADMIN on the dedicated non-login owner role.
grant create on schema tradebase_api to tradebase_rpc_owner;
grant tradebase_rpc_owner to current_user with inherit false, set true;
alter function tradebase_api.dispatch_worker_rpc(bytea, text, jsonb) owner to tradebase_rpc_owner;
alter function tradebase_api.invoke_worker_rpc(bytea, text, jsonb) owner to tradebase_rpc_owner;
revoke create on schema tradebase_api from tradebase_rpc_owner;

commit;
