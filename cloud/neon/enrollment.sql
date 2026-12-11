-- Apply after rpc.sql on a Neon test branch. The readiness row is absent by
-- default. Insert it only after validating the account and business cutover.
begin;

create table app_private.worker_enrollment_readiness (
  singleton boolean primary key default true check (singleton)
);
create table app_private.worker_business_origin (
  business_id uuid primary key references public.businesses(id),
  account_id uuid not null references auth.users(id),
  initialization_operation_id uuid not null,
  first_registration_id uuid
);
alter table app_private.worker_enrollment_readiness enable row level security;
alter table app_private.worker_business_origin enable row level security;
revoke all on app_private.worker_enrollment_readiness, app_private.worker_business_origin
  from public, anon, authenticated, service_role, tradebase_runtime_api, tradebase_session_api;

create function tradebase_api.issue_enrollment_session(
  p_subject text, p_token_hash bytea, p_firebase_expiry timestamptz,
  p_allow_provision boolean, p_pilot_account_id uuid
) returns table(account_id uuid, session_id uuid, expires_at timestamptz)
language plpgsql security definer set search_path = pg_catalog as $$
declare
  ready boolean := exists (select 1 from app_private.worker_enrollment_readiness);
  issued record;
begin
  select * into strict issued from tradebase_api.issue_worker_session(
    p_subject, p_token_hash, p_firebase_expiry, ready and p_allow_provision, p_pilot_account_id);
  if ready then
    perform public.record_sync_pilot_firebase_session_v1(
      issued.session_id, issued.account_id, 'tradebase-5a52c', p_subject, issued.expires_at);
  end if;
  return query select issued.account_id, issued.session_id, issued.expires_at;
end;
$$;
revoke all on function tradebase_api.issue_enrollment_session(text,bytea,timestamptz,boolean,uuid) from public;
grant execute on function tradebase_api.issue_enrollment_session(text,bytea,timestamptz,boolean,uuid)
  to tradebase_session_api;

-- Capture only fresh creation transactions executing with a resolved Worker
-- session. Importing a legacy creation receipt never grants enrollment.
create function app_private.capture_worker_business_origin() returns trigger
language plpgsql security definer set search_path = pg_catalog as $$
begin
  if auth.uid() = new.user_id
    and exists (select 1 from app_private.worker_enrollment_readiness)
    and exists (
      select 1 from auth.worker_session_tokens t
      join auth.sessions s on s.id = t.session_id
      where s.id = (auth.worker_claims()->>'session_id')::uuid
        and s.user_id = new.user_id and s.not_after > clock_timestamp()
        and t.expires_at > clock_timestamp()
    ) then
    insert into app_private.worker_business_origin (business_id, account_id, initialization_operation_id) values
      (new.business_id, new.user_id, new.operation_id);
  end if;
  return new;
end;
$$;
revoke all on function app_private.capture_worker_business_origin() from public;
create trigger worker_business_origin after insert on app_private.business_creation_operations
  for each row execute function app_private.capture_worker_business_origin();

-- Stage only the exact owner, creation operation and first installation.
-- Use the same business lock and preserve the original registration on retry.
-- The existing RPC still performs device activation, numbering, and fencing.
create function app_private.stage_worker_first_installation(
  business uuid, registration uuid, operation uuid
) returns void language plpgsql set search_path = pg_catalog as $$
declare
  actor uuid := auth.uid();
  sid uuid;
  started timestamptz := clock_timestamp();
begin
  if registration is null or operation is null
    or not exists (select 1 from app_private.worker_enrollment_readiness)
    or not exists (
      select 1 from app_private.worker_business_origin w
      where w.business_id = business and w.account_id = actor
        and w.initialization_operation_id = operation
    ) then return;
  end if;
  sid := app_private.require_sync_session();
  perform 1 from public.businesses b
    where b.id = business and b.owner_user_id = actor and b.archived_at is null for update;
  if not found or not app_private.role_has_capability(business, 'trusted_data')
    or not app_private.sync_financial_pilot_empty(business, actor)
    or not exists (
      select 1 from app_private.business_sync_state s where s.business_id = business and s.generation = 0
    )
    or exists (
      select 1 from app_private.sync_devices d where d.business_id = business
    )
    or not exists (
      select 1 from app_private.sync_pilot_firebase_sessions f
      where f.session_id = sid and f.account_id = actor and f.access_expires_at > clock_timestamp()
    ) then return;
  end if;
  insert into app_private.sync_pilot_initial_intake
    (business_id, account_id, registration_id, initialization_operation_id, approved_at, expires_at)
  values (business, actor, registration, operation, started, started + interval '7 days')
  on conflict (business_id) do update
    set approved_at = excluded.approved_at, expires_at = excluded.expires_at
    where sync_pilot_initial_intake.expires_at <= started
      and sync_pilot_initial_intake.registration_id = excluded.registration_id
      and sync_pilot_initial_intake.account_id = excluded.account_id
      and sync_pilot_initial_intake.initialization_operation_id = excluded.initialization_operation_id
      and exists (
        select 1 from app_private.worker_business_origin w
        where w.business_id=excluded.business_id and w.first_registration_id=excluded.registration_id
      );
  if found then
    update app_private.worker_business_origin w set first_registration_id = registration
      where w.business_id = business and w.first_registration_id is null;
  end if;
end;
$$;
revoke all on function app_private.stage_worker_first_installation(uuid,uuid,uuid) from public;

-- The expiry limits initial enrollment. Once the exact first installation
-- activates, its authority persists while the current device and grant are
-- valid. Historical/manual pilot grants retain their original expiry.
create or replace function app_private.sync_financial_pilot_active(b uuid,d uuid,g bigint,actor uuid) returns boolean
language sql volatile set search_path = pg_catalog as $$
  select exists (
    select 1 from app_private.sync_financial_pilot_grants x
    join public.businesses business on business.id = x.business_id
    where x.business_id=b and x.device_id=d and x.generation=g and x.account_id=actor
      and x.account_id=business.owner_user_id and business.archived_at is null
      and x.approved_at<=clock_timestamp() and x.revoked_at is null
      and (x.expires_at>clock_timestamp() or exists (
        select 1 from app_private.worker_business_origin w
        join app_private.business_sync_state s on s.business_id=w.business_id
        join app_private.sync_devices device on device.business_id=s.business_id and device.id=s.active_device_id
        where w.business_id=x.business_id and w.account_id=x.account_id
          and w.initialization_operation_id=x.initialization_operation_id
          and device.registration_id=w.first_registration_id and device.user_id=x.account_id
          and device.id=x.device_id and s.generation=x.generation
          and device.released_frontier is null
      ))
  )
$$;

alter function public.sync_pilot_enrollment_status_v1(uuid,uuid,uuid) set schema app_private;
alter function app_private.sync_pilot_enrollment_status_v1(uuid,uuid,uuid) rename to worker_enrollment_status_before_auto;
revoke all on function app_private.worker_enrollment_status_before_auto(uuid,uuid,uuid) from public, authenticated;
create function public.sync_pilot_enrollment_status_v1(
  p_business_id uuid, p_registration_id uuid, p_initialization_operation_id uuid
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
begin
  perform app_private.stage_worker_first_installation(p_business_id, p_registration_id, p_initialization_operation_id);
  return app_private.worker_enrollment_status_before_auto(p_business_id, p_registration_id, p_initialization_operation_id);
end;
$$;
revoke all on function public.sync_pilot_enrollment_status_v1(uuid,uuid,uuid) from public;
grant execute on function public.sync_pilot_enrollment_status_v1(uuid,uuid,uuid) to authenticated;

commit;
