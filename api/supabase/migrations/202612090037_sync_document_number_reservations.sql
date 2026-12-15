-- Private allocation foundation. Delivery and recovery must validate a
-- reservation before the client can issue or synchronize a reserved number.
begin;

create table app_private.sync_document_number_reservations (
  business_id uuid not null,
  request_id uuid not null,
  device_id uuid not null,
  generation bigint not null check(generation>0),
  actor_user_id uuid not null references auth.users(id),
  document_type text not null check(document_type in ('invoice','purchase')),
  prefix text not null check(prefix~'^[A-Z0-9-]{1,12}$'),
  first_number bigint not null check(first_number>0),
  next_unreserved bigint not null check(next_unreserved between first_number+1 and 9007199254740991),
  reconciled_next bigint not null check(reconciled_next between 1 and 9007199254740991),
  primary key(business_id,request_id),
  foreign key(business_id,device_id) references app_private.sync_devices(business_id,id)
);
create index sync_document_number_reservation_frontier
  on app_private.sync_document_number_reservations(business_id,next_unreserved desc);
alter table app_private.sync_document_number_reservations enable row level security;
revoke all on app_private.sync_document_number_reservations from public,anon,authenticated,service_role;

create function app_private.reserve_sync_document_numbers(
  b uuid, d uuid, generation bigint, request uuid, kind text, batch integer, reconciled_next bigint
) returns jsonb language plpgsql set search_path=pg_catalog as $$
declare block app_private.sync_document_number_reservations%rowtype;
  first_available bigint; cloud_next bigint; issued_next numeric; reserved_next bigint; current_prefix text;
begin
  -- The device check holds the same business lock as posting and transfer.
  perform app_private.assert_sync_device(b,d,generation);
  if not coalesce(app_private.can_manage(b),false)
    or not coalesce(app_private.role_has_capability(b,'trusted_data'),false) then
    raise exception 'Enabled owner or admin required' using errcode='42501';
  end if;
  if request is null or kind is null or kind not in ('invoice','purchase')
    or batch is null or batch not between 1 and 100
    or reconciled_next is null or reconciled_next not between 1 and 9007199254740991 then
    raise exception 'Invalid numbering reservation request' using errcode='22023';
  end if;
  select * into block from app_private.sync_document_number_reservations r
    where r.business_id=b and r.request_id=request;
  if found then
    if (block.device_id,block.generation,block.actor_user_id,block.document_type,block.next_unreserved-block.first_number,block.reconciled_next)
      is distinct from (d,generation,auth.uid(),kind,batch::bigint,reconciled_next) then
      raise exception 'Numbering reservation request conflict' using errcode='22023';
    end if;
  else
    -- The document-number uniqueness index spans all financial document
    -- kinds. A shared numeric frontier also protects reused custom prefixes.
    select max(s.next_number) into cloud_next from app_private.financial_document_sequences s
      where s.business_id=b and s.document_type in ('invoice','purchase','sales_return','purchase_return','opening','expense');
    select max(r.next_unreserved) into reserved_next from app_private.sync_document_number_reservations r where r.business_id=b;
    if reserved_next is null then
      -- Each subsequent cloud posting allocates above the saved frontier.
      select max(substring(f.document_number from '-([0-9]+)$')::numeric)+1
        into issued_next from public.financial_documents f where f.business_id=b and f.document_number is not null;
      if issued_next>9007199254740991 then
        raise exception 'Document numbering exhausted' using errcode='55000';
      end if;
    end if;
    first_available:=greatest(reconciled_next,cloud_next,issued_next::bigint,reserved_next);
    if first_available>9007199254740991-batch then
      raise exception 'Document numbering exhausted' using errcode='55000';
    end if;
    current_prefix:='PUR';
    if kind='invoice' then
      select coalesce(s.value_json->>'prefix','INV') into current_prefix
        from public.business_settings s where s.business_id=b and s.key='invoice_preferences';
      current_prefix:=coalesce(current_prefix,'INV');
    end if;
    insert into app_private.sync_document_number_reservations (
      business_id,request_id,device_id,generation,actor_user_id,document_type,prefix,first_number,next_unreserved,reconciled_next
    ) values (b,request,d,generation,auth.uid(),kind,current_prefix,first_available,first_available+batch,reconciled_next)
    returning * into block;
  end if;
  return jsonb_build_object('schemaVersion',1,'businessId',block.business_id,'deviceId',block.device_id,
    'generation',block.generation::text,'reservationId',block.request_id,'documentType',block.document_type,
    'prefix',block.prefix,'firstNumber',block.first_number::text,'nextUnreserved',block.next_unreserved::text,'width',6);
end $$;
revoke all on function app_private.reserve_sync_document_numbers(uuid,uuid,bigint,uuid,text,integer,bigint) from public,anon,authenticated,service_role;

-- A legacy cloud allocator may continue above the entire reserved range.
-- No counter changes for businesses without a reservation. Quotation
-- numbering has a separate table and never inserts a financial document.
do $migration$
declare definition text; anchor constant text:=$old$ select next_number into n from app_private.financial_document_sequences$old$;
begin
  definition:=pg_get_functiondef('app_private.financial_next_number_005(uuid,text)'::regprocedure);
  if position(anchor in definition)=0 or position(anchor in substring(definition from position(anchor in definition)+length(anchor)))>0 then
    raise exception 'Expected reviewed financial numbering counter';
  end if;
  execute replace(definition,anchor,$new$
 if kind in ('invoice','purchase','sales_return','purchase_return','opening','expense') then
  update app_private.financial_document_sequences s
    set next_number=greatest(r.frontier, (
      select max(c.next_number) from app_private.financial_document_sequences c
      where c.business_id=b and c.document_type in ('invoice','purchase','sales_return','purchase_return','opening','expense')
    ))
    from (select max(x.next_unreserved) as frontier from app_private.sync_document_number_reservations x where x.business_id=b) r
    where s.business_id=b and s.document_type=kind and r.frontier is not null;
 end if;
$new$||anchor);
end $migration$;

commit;
