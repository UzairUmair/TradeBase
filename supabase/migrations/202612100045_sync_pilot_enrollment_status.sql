begin;

-- Creating a device engages legacy-write fencing. Require a reviewed exact
-- scope before any ordinary client can enter the registration routine.
create table app_private.sync_pilot_initial_intake (
  business_id uuid primary key references public.businesses(id),
  account_id uuid not null references auth.users(id),
  registration_id uuid not null,
  initialization_operation_id uuid not null,
  approved_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null check(expires_at>approved_at and expires_at<=approved_at+interval '7 days')
);
alter table app_private.sync_pilot_initial_intake enable row level security;
revoke all on app_private.sync_pilot_initial_intake from public,anon,authenticated,service_role;

create function app_private.sync_pilot_intake_expiry(b uuid,r uuid,o uuid,actor uuid,sid uuid)
returns timestamptz language sql volatile set search_path=pg_catalog as $$
  select i.expires_at from app_private.sync_pilot_initial_intake i
  join public.businesses business on business.id=i.business_id and business.owner_user_id=actor
  join app_private.business_creation_operations operation on operation.business_id=business.id
    and operation.user_id=actor and operation.operation_id=i.initialization_operation_id
  join app_private.sync_pilot_firebase_sessions attestation on attestation.session_id=sid
    and attestation.account_id=actor and attestation.access_expires_at>clock_timestamp()
  where i.business_id=b and i.registration_id=r and i.initialization_operation_id=o and i.account_id=actor
    and i.approved_at<=clock_timestamp() and i.expires_at>clock_timestamp() and business.archived_at is null
    and app_private.role_has_capability(b,'trusted_data')
$$;
revoke all on function app_private.sync_pilot_intake_expiry(uuid,uuid,uuid,uuid,uuid)
from public,anon,authenticated,service_role;

alter function public.register_sync_device(uuid,uuid,text) set schema app_private;
alter function app_private.register_sync_device(uuid,uuid,text) rename to register_sync_device_before_pilot_intake;
revoke all on function app_private.register_sync_device_before_pilot_intake(uuid,uuid,text)
from public,anon,authenticated,service_role;

create function public.register_sync_device(p_business_id uuid,p_registration_id uuid,p_label text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); sid uuid; init uuid; expiry timestamptz; state record; reply jsonb; device uuid;
begin
  sid:=app_private.require_sync_session();
  select i.initialization_operation_id into init from app_private.sync_pilot_initial_intake i
    where i.business_id=p_business_id and i.account_id=actor and i.registration_id=p_registration_id;
  if p_label is distinct from 'TradeBase financial pilot' or
    app_private.sync_pilot_intake_expiry(p_business_id,p_registration_id,init,actor,sid) is null then
    raise exception 'Approved initial pilot registration required' using errcode='42501';
  end if;
  perform app_private.require_sync_member(p_business_id);
  select * into state from app_private.business_sync_state s where s.business_id=p_business_id;
  expiry:=app_private.sync_pilot_intake_expiry(p_business_id,p_registration_id,init,actor,sid);
  if expiry is null then raise exception 'Approved initial pilot registration required' using errcode='42501'; end if;
  if state.generation=0 then
    if not app_private.sync_financial_pilot_empty(p_business_id,actor) then
      raise exception 'An empty pilot business is required' using errcode='55000';
    end if;
    reply:=app_private.register_sync_device_before_pilot_intake(p_business_id,p_registration_id,p_label);
    device:=(reply->>'deviceId')::uuid;
    insert into app_private.sync_financial_pilot_grants
      (business_id,account_id,device_id,generation,initialization_operation_id,expires_at)
      values(p_business_id,actor,device,1,init,expiry);
    reply:=public.approve_sync_device_transfer(p_business_id,device,0,state.latest_revision);
    perform app_private.approve_empty_sync_document_numbering(p_business_id);
    return reply;
  end if;
  if state.generation=1 and exists(
    select 1 from app_private.sync_devices d where d.business_id=p_business_id and d.id=state.active_device_id
      and d.registration_id=p_registration_id and d.user_id=actor and d.session_id=sid and d.released_frontier is null
      and app_private.sync_financial_pilot_active(p_business_id,d.id,1,actor)
  ) then
    return public.sync_device_state(p_business_id,state.active_device_id);
  end if;
  raise exception 'Approved initial pilot registration required' using errcode='42501';
end $$;
revoke all on function public.register_sync_device(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.register_sync_device(uuid,uuid,text) to authenticated;

-- Discover a reviewed scope without provisioning a device or granting access.
create function public.sync_pilot_enrollment_status_v1(
  p_business_id uuid, p_registration_id uuid, p_initialization_operation_id uuid
) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); sid uuid; approved_device uuid;
begin
  sid:=app_private.require_sync_session();
  select d.id into approved_device
  from app_private.sync_financial_pilot_grants grant_row
  join app_private.business_sync_state s on s.business_id=grant_row.business_id
    and s.generation=grant_row.generation and s.active_device_id=grant_row.device_id
  join app_private.sync_devices d on d.business_id=s.business_id and d.id=s.active_device_id
  join app_private.sync_document_numbering_authority n on n.business_id=s.business_id
    and n.owner_user_id=actor
  join app_private.business_creation_operations o on o.business_id=s.business_id
    and o.user_id=actor and o.operation_id=grant_row.initialization_operation_id
  where grant_row.business_id=p_business_id and grant_row.account_id=actor and grant_row.generation=1
    and grant_row.initialization_operation_id=p_initialization_operation_id
    and d.user_id=actor and d.session_id=sid and d.registration_id=p_registration_id
    and d.label='TradeBase financial pilot' and d.released_frontier is null
    and app_private.role_has_capability(p_business_id,'trusted_data')
    and app_private.sync_financial_pilot_active(p_business_id,d.id,s.generation,actor);

  return jsonb_build_object('schemaVersion',1,'accountId',actor,'businessId',p_business_id,
    'registrationId',p_registration_id,'initializationOperationId',p_initialization_operation_id,
    'deviceId',approved_device,'registrationAllowed',approved_device is null
      and app_private.sync_pilot_intake_expiry(p_business_id,p_registration_id,p_initialization_operation_id,actor,sid) is not null
      and not exists(select 1 from app_private.business_sync_state s where s.business_id=p_business_id and s.generation<>0)
      and app_private.sync_financial_pilot_empty(p_business_id,actor));
end $$;

revoke all on function public.sync_pilot_enrollment_status_v1(uuid,uuid,uuid)
from public,anon,authenticated,service_role;
grant execute on function public.sync_pilot_enrollment_status_v1(uuid,uuid,uuid) to authenticated;

commit;
