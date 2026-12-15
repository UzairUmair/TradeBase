-- Versioned application entry points around the private 037/038 contract.
-- Cutover is a separate trusted decision. Cloud emptiness alone does not
-- establish that a billing device has never issued an offline number.
begin;

create table app_private.sync_document_numbering_authority (
  business_id uuid primary key references public.businesses(id),
  owner_user_id uuid not null references auth.users(id),
  approved_at timestamptz not null default clock_timestamp()
);
alter table app_private.sync_document_numbering_authority enable row level security;
revoke all on app_private.sync_document_numbering_authority from public,anon,authenticated,service_role;

-- The database owner calls this only after explicit approval and verification
-- of empty local invoice/purchase history. Historical cutovers require a
-- separate reconciled baseline that proves the original numbers are preserved.
create function app_private.approve_empty_sync_document_numbering(business_id uuid) returns void
language plpgsql set search_path=pg_catalog as $$
declare b uuid:=business_id; owner_id uuid;
begin
  select x.owner_user_id into owner_id from public.businesses x
    where x.id=b and x.archived_at is null for update;
  if not found or not exists(select 1 from app_private.business_sync_state s where s.business_id=b and s.generation>0) then
    raise exception 'An active billing business is required' using errcode='55000';
  end if;
  if exists(select 1 from app_private.sync_document_numbering_authority a where a.business_id=b) then return; end if;
  if exists(select 1 from public.financial_documents f where f.business_id=b and f.kind in ('invoice','purchase'))
    or exists(select 1 from app_private.financial_document_sequences s
      where s.business_id=b and s.document_type in ('invoice','purchase') and s.next_number>1)
    or exists(select 1 from app_private.sync_document_number_reservations r where r.business_id=b) then
    raise exception 'Existing document numbering requires reconciliation' using errcode='55000';
  end if;
  insert into app_private.sync_document_numbering_authority(business_id,owner_user_id) values(b,owner_id);
end $$;
revoke all on function app_private.approve_empty_sync_document_numbering(uuid) from public,anon,authenticated,service_role;

create function app_private.assert_sync_numbering_writer(b uuid,d uuid,g bigint) returns void
language plpgsql set search_path=pg_catalog as $$
begin
  perform app_private.assert_sync_device(b,d,g);
  if not coalesce(app_private.can_manage(b),false)
    or not coalesce(app_private.role_has_capability(b,'trusted_data'),false) then
    raise exception 'Enabled owner or admin required' using errcode='42501';
  end if;
end $$;
revoke all on function app_private.assert_sync_numbering_writer(uuid,uuid,bigint) from public,anon,authenticated,service_role;

create function public.sync_document_numbering_status_v1(business_id uuid,device_id uuid,device_generation bigint)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare b uuid:=business_id; d uuid:=device_id; g bigint:=device_generation;
begin
  perform app_private.assert_sync_numbering_writer(b,d,g);
  return jsonb_build_object('schemaVersion',1,'businessId',b,'deviceId',d,'generation',g::text,
    'enabled',exists(select 1 from app_private.sync_document_numbering_authority a where a.business_id=b));
end $$;
revoke all on function public.sync_document_numbering_status_v1(uuid,uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.sync_document_numbering_status_v1(uuid,uuid,bigint) to authenticated;

create index sync_document_number_reservation_active_ranges
  on app_private.sync_document_number_reservations(business_id,generation,document_type);
create index sync_document_number_claim_reservation
  on app_private.sync_document_number_claims(business_id,reservation_id);

create function public.reserve_sync_document_numbers_v1(
  business_id uuid,device_id uuid,device_generation bigint,request_id uuid,document_type text,batch_size integer
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare b uuid:=business_id; d uuid:=device_id; g bigint:=device_generation; request uuid:=request_id; kind text:=document_type;
  unclaimed numeric;
begin
  -- Serializes approval, range budgets, allocations and device transfer.
  perform app_private.assert_sync_numbering_writer(b,d,g);
  if request is null or kind is null or kind not in ('invoice','purchase') or batch_size is null or batch_size not between 1 and 100 then
    raise exception 'Invalid numbering reservation request' using errcode='22023';
  end if;
  if not exists(select 1 from app_private.sync_document_numbering_authority a where a.business_id=b) then
    raise exception 'Document numbering has not been approved' using errcode='55000';
  end if;
  if not exists(select 1 from app_private.sync_document_number_reservations r where r.business_id=b and r.request_id=request) then
    select coalesce(sum(r.next_unreserved-r.first_number-
        (select count(*) from app_private.sync_document_number_claims n where n.business_id=b and n.reservation_id=r.request_id)),0)
      into unclaimed from app_private.sync_document_number_reservations r
      where r.business_id=b and r.generation=g and r.document_type=kind;
    if unclaimed+batch_size>200 then
      raise exception 'Synchronize existing numbered documents before requesting another range' using errcode='55000';
    end if;
  end if;
  -- A verified empty cutover has a floor of one. The private allocator also
  -- reads cloud counters and all previous ranges, including old generations.
  return app_private.reserve_sync_document_numbers(b,d,g,request,kind,batch_size,1);
end $$;
revoke all on function public.reserve_sync_document_numbers_v1(uuid,uuid,bigint,uuid,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.reserve_sync_document_numbers_v1(uuid,uuid,bigint,uuid,text,integer) to authenticated;

create function app_private.sync_document_number_claim_metadata(b uuid,op uuid) returns jsonb
language sql stable set search_path=pg_catalog as $$
  select jsonb_build_object('schemaVersion',1,'reservationId',n.reservation_id,'numberValue',n.reserved_number::text,
    'documentNumber',r.prefix||'-'||lpad(n.reserved_number::text,greatest(6,length(n.reserved_number::text)),'0'),
    'documentType',r.document_type)
  from app_private.sync_document_number_claims n
  join app_private.sync_document_number_reservations r on r.business_id=n.business_id and r.request_id=n.reservation_id
  where n.business_id=b and n.operation_id=op
$$;
revoke all on function app_private.sync_document_number_claim_metadata(uuid,uuid) from public,anon,authenticated,service_role;

-- Keep the executor and receipt version rules. Store numbering metadata at
-- the original sealing point so read-after-loss does not synthesize a receipt.
do $migration$
declare definition text;
  seal constant text:=$old$ insert into app_private.sync_command_receipts values(b,op,actor,device,generation,cmd,p,env,receipt,clock_timestamp());$old$;
  upgrade constant text:=$old$  and old.receipt->'result'=new.receipt->'result'$old$;
begin
  definition:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if position(seal in definition)=0 or position(seal in substring(definition from position(seal in definition)+length(seal)))>0 then
    raise exception 'Expected exactly one synchronization receipt sealing point';
  end if;
  execute replace(definition,seal,$new$
  if cmd in ('invoice','purchase','cash_sale') and exists(select 1 from app_private.sync_document_number_claims n where n.business_id=b and n.operation_id=op) then
    receipt:=receipt||jsonb_build_object('numberClaim',app_private.sync_document_number_claim_metadata(b,op));
  end if;
$new$||seal);
  definition:=pg_get_functiondef('app_private.sync_receipt_version_upgrade()'::regprocedure);
  if position(upgrade in definition)=0 or position(upgrade in substring(definition from position(upgrade in definition)+length(upgrade)))>0 then
    raise exception 'Expected exactly one receipt version upgrade guard';
  end if;
  execute replace(definition,upgrade,
    $new$  and (old.receipt->'numberClaim') is not distinct from (new.receipt->'numberClaim')
$new$||upgrade);
end $migration$;

-- Keep the old engine private. The generic public route can deliver legacy
-- commands and retry existing unnumbered receipts. A numbered operation,
-- including replay, always uses the dedicated route and exact claim tuple.
alter function public.sync_post_command(uuid,uuid,text,jsonb,jsonb) set schema app_private;
alter function app_private.sync_post_command(uuid,uuid,text,jsonb,jsonb) rename to sync_post_command_numbering_core;
revoke all on function app_private.sync_post_command_numbering_core(uuid,uuid,text,jsonb,jsonb) from public,anon,authenticated,service_role;

do $migration$
declare definition text; route constant text:=$old$public.sync_post_command(b,op,cmd,p,env)$old$;
begin
  definition:=pg_get_functiondef('app_private.post_sync_reserved_document(uuid,uuid,text,jsonb,jsonb,uuid,bigint)'::regprocedure);
  if position(route in definition)=0 or position(route in substring(definition from position(route in definition)+length(route)))>0 then
    raise exception 'Expected exactly one reserved posting executor';
  end if;
  execute replace(definition,route,'app_private.sync_post_command_numbering_core(b,op,cmd,p,env)');
end $migration$;

create function public.sync_post_command(business_id uuid,operation_id uuid,command text,payload jsonb,envelope jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare b uuid:=business_id; op uuid:=operation_id;
begin
  if command in ('invoice','purchase','cash_sale') then
    perform app_private.assert_sync_numbering_writer(b,(envelope->>'deviceId')::uuid,
      app_private.financial_int(envelope,'deviceGeneration',1));
    if exists(select 1 from app_private.sync_document_number_claims n where n.business_id=b and n.operation_id=op)
      or (exists(select 1 from app_private.sync_document_numbering_authority a where a.business_id=b)
        and not exists(select 1 from app_private.sync_command_receipts r where r.business_id=b and r.operation_id=op)) then
      raise exception 'Reserved document posting is required' using errcode='55000';
    end if;
  end if;
  return app_private.sync_post_command_numbering_core(b,op,command,payload,envelope);
end $$;
revoke all on function public.sync_post_command(uuid,uuid,text,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.sync_post_command(uuid,uuid,text,jsonb,jsonb) to authenticated;

create function public.sync_post_reserved_document_v1(
  business_id uuid,operation_id uuid,command text,payload jsonb,envelope jsonb,reservation_id uuid,number_value bigint
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare b uuid:=business_id; op uuid:=operation_id; sealed jsonb; claim jsonb;
begin
  perform app_private.assert_sync_numbering_writer(b,(envelope->>'deviceId')::uuid,
    app_private.financial_int(envelope,'deviceGeneration',1));
  if not exists(select 1 from app_private.sync_document_numbering_authority a where a.business_id=b) then
    raise exception 'Document numbering has not been approved' using errcode='55000';
  end if;
  sealed:=app_private.post_sync_reserved_document(b,op,command,payload,envelope,reservation_id,number_value);
  claim:=app_private.sync_document_number_claim_metadata(b,op);
  if claim is null or sealed->'numberClaim' is distinct from claim then
    raise exception 'Sealed receipt has inconsistent number claim' using errcode='55000';
  end if;
  return sealed;
end $$;
revoke all on function public.sync_post_reserved_document_v1(uuid,uuid,text,jsonb,jsonb,uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.sync_post_reserved_document_v1(uuid,uuid,text,jsonb,jsonb,uuid,bigint) to authenticated;

commit;
