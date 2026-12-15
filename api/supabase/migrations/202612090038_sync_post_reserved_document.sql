-- Bind a reserved number to one sealed posting. Client grants are deferred
-- until the local issuance and verified reconciliation contracts are available.
begin;

create table app_private.sync_document_number_claims (
  business_id uuid not null,
  operation_id uuid not null,
  reservation_id uuid not null,
  reserved_number bigint not null check(reserved_number between 1 and 9007199254740990),
  document_operation_id uuid not null,
  primary key(business_id,operation_id),
  unique(business_id,reserved_number),
  unique(business_id,document_operation_id),
  foreign key(business_id,reservation_id) references app_private.sync_document_number_reservations(business_id,request_id)
);
alter table app_private.sync_document_number_claims enable row level security;
revoke all on app_private.sync_document_number_claims from public,anon,authenticated,service_role;

create function app_private.sync_claimed_document_number(b uuid, doc_operation uuid, kind text) returns text
language sql stable set search_path=pg_catalog as $$
  select r.prefix||'-'||lpad(n.reserved_number::text,greatest(6,length(n.reserved_number::text)),'0')
    from app_private.sync_document_number_claims n
    join app_private.sync_document_number_reservations r on r.business_id=n.business_id and r.request_id=n.reservation_id
    join app_private.sync_command_context c on c.business_id=n.business_id and c.operation_id=n.operation_id
      and c.actor_user_id=r.actor_user_id and c.transaction_id=pg_current_xact_id() and c.backend_pid=pg_backend_pid()
    where n.business_id=b and n.document_operation_id=doc_operation and r.document_type=kind
$$;
revoke all on function app_private.sync_claimed_document_number(uuid,uuid,text) from public,anon,authenticated,service_role;

do $migration$
declare definition text;
  anchor constant text:=$old$if tg_table_name='financial_documents' then
  new.document_number:=app_private.financial_next_number(new.business_id,new.kind);$old$;
begin
  definition:=pg_get_functiondef('app_private.financial_capture_history()'::regprocedure);
  -- The same text also appears in the payments branch. Modify only the
  -- financial-document branch because a cash sale also issues a payment.
  if position(anchor in definition)=0 or position(anchor in substring(definition from position(anchor in definition)+length(anchor)))>0 then
    raise exception 'Expected exactly one financial document numbering hook';
  end if;
  execute replace(definition,anchor,$new$if tg_table_name='financial_documents' then
  new.document_number:=coalesce(app_private.sync_claimed_document_number(new.business_id,new.operation_id,new.kind),
    app_private.financial_next_number(new.business_id,new.kind));$new$);
end $migration$;

create function app_private.post_sync_reserved_document(
  b uuid, op uuid, cmd text, p jsonb, env jsonb, reservation uuid, number_value bigint
) returns jsonb language plpgsql set search_path=pg_catalog as $$
declare assignment app_private.sync_document_number_claims%rowtype;
  reserved app_private.sync_document_number_reservations%rowtype; kind text;
  device uuid:=(env->>'deviceId')::uuid; device_generation bigint:=app_private.financial_int(env,'deviceGeneration',1);
  doc_operation uuid; expected_number text; sealed jsonb;
begin
  kind:=case cmd when 'cash_sale' then 'invoice' when 'invoice' then 'invoice' when 'purchase' then 'purchase' end;
  if kind is null or op is null or reservation is null or number_value is null then
    raise exception 'Invalid numbered synchronization command' using errcode='22023';
  end if;
  perform app_private.assert_sync_device(b,device,device_generation);
  if not coalesce(app_private.can_manage(b),false)
    or not coalesce(app_private.role_has_capability(b,'trusted_data'),false) then
    raise exception 'Enabled owner or admin required' using errcode='42501';
  end if;
  select * into reserved from app_private.sync_document_number_reservations r
    where r.business_id=b and r.request_id=reservation and r.device_id=device and r.generation=device_generation
      and r.actor_user_id=auth.uid() and r.document_type=kind;
  if not found then raise exception 'Number reservation unavailable for this device' using errcode='42501'; end if;
  if number_value<reserved.first_number or number_value>=reserved.next_unreserved then
    raise exception 'Document number outside reservation range' using errcode='22023';
  end if;
  doc_operation:=case when cmd='cash_sale' then app_private.financial_derived_uuid(b,op,'cash-sale.invoice') else op end;
  select * into assignment from app_private.sync_document_number_claims n where n.business_id=b and n.operation_id=op;
  if found then
    if (assignment.reservation_id,assignment.reserved_number,assignment.document_operation_id)
        is distinct from (reservation,number_value,doc_operation) then
      raise exception 'Numbered posting conflicts with prior operation' using errcode='22023';
    end if;
  else
    if exists(select 1 from app_private.sync_command_receipts s where s.business_id=b and s.operation_id=op) then
      raise exception 'Existing posting has no reservation claim' using errcode='22023';
    end if;
    insert into app_private.sync_document_number_claims values(b,op,reservation,number_value,doc_operation);
  end if;
  sealed:=public.sync_post_command(b,op,cmd,p,env);
  expected_number:=reserved.prefix||'-'||lpad(number_value::text,greatest(6,length(number_value::text)),'0');
  if (select count(*) from jsonb_array_elements(sealed->'records') x where x->>'table'='financial_documents'
    and x#>>'{row,business_id}'=b::text and x#>>'{row,operation_id}'=doc_operation::text
    and x#>>'{row,id}'=sealed#>>'{result,id}' and x#>>'{row,kind}'=kind
    and x#>>'{row,document_number}'=expected_number)<>1 then
    raise exception 'Sealed document number does not match reservation' using errcode='55000';
  end if;
  return sealed;
end $$;
revoke all on function app_private.post_sync_reserved_document(uuid,uuid,text,jsonb,jsonb,uuid,bigint) from public,anon,authenticated,service_role;

commit;
