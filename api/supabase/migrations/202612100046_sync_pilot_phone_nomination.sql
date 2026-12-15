begin;

-- Allow the selected test workspace to report its installation ID. Reporting
-- an ID does not register a device or change financial write authority.
create table app_private.sync_pilot_phone_nomination (
  business_id uuid primary key references public.businesses(id),
  account_id uuid not null references auth.users(id),
  initialization_operation_id uuid not null,
  expires_at timestamptz not null,
  candidate_registration_id uuid,
  candidate_seen_at timestamptz,
  check ((candidate_registration_id is null) = (candidate_seen_at is null))
);
alter table app_private.sync_pilot_phone_nomination enable row level security;
revoke all on app_private.sync_pilot_phone_nomination from public,anon,authenticated,service_role;

alter function public.sync_pilot_enrollment_status_v1(uuid,uuid,uuid) set schema app_private;
alter function app_private.sync_pilot_enrollment_status_v1(uuid,uuid,uuid) rename to sync_pilot_enrollment_status_before_phone;
revoke all on function app_private.sync_pilot_enrollment_status_before_phone(uuid,uuid,uuid)
from public,anon,authenticated,service_role;

create function public.sync_pilot_enrollment_status_v1(
  p_business_id uuid, p_registration_id uuid, p_initialization_operation_id uuid
) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); sid uuid;
begin
  sid:=app_private.require_sync_session();
  if p_registration_id is not null and exists(
    select 1 from app_private.sync_pilot_firebase_sessions a
    where a.session_id=sid and a.account_id=actor and a.access_expires_at>clock_timestamp()
  ) then
    update app_private.sync_pilot_phone_nomination n
    set candidate_registration_id=p_registration_id,candidate_seen_at=clock_timestamp()
    from public.businesses b, app_private.business_creation_operations o
    where n.business_id=p_business_id and n.account_id=actor
      and n.initialization_operation_id=p_initialization_operation_id
      and n.expires_at>clock_timestamp() and n.candidate_registration_id is null
      and b.id=n.business_id and b.owner_user_id=actor and b.archived_at is null
      and o.business_id=n.business_id and o.user_id=actor and o.operation_id=n.initialization_operation_id
      and app_private.role_has_capability(p_business_id,'trusted_data')
      and not exists(select 1 from app_private.sync_devices d where d.business_id=p_business_id)
      and app_private.sync_financial_pilot_empty(p_business_id,actor);
  end if;
  return app_private.sync_pilot_enrollment_status_before_phone(p_business_id,p_registration_id,p_initialization_operation_id);
end $$;

revoke all on function public.sync_pilot_enrollment_status_v1(uuid,uuid,uuid)
from public,anon,authenticated,service_role;
grant execute on function public.sync_pilot_enrollment_status_v1(uuid,uuid,uuid) to authenticated;

commit;
