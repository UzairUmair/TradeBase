-- Versioned public numbering boundary on disposable PostgreSQL only.
\set ON_ERROR_STOP on
begin;

insert into auth.users(id,email) values
  ('a3900000-0000-4000-8000-000000000001','numbering-api@example.invalid');
create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
insert into auth.sessions values
  ('e3900000-0000-4000-8000-000000000001','a3900000-0000-4000-8000-000000000001');
insert into app_private.firebase_identities(project_id,subject,user_id)
values ('tradebase-5a52c','numbering-api-owner','a3900000-0000-4000-8000-000000000001');
insert into public.businesses(id,name,owner_user_id) values
  ('b3900000-0000-4000-8000-000000000001','Approved numbering','a3900000-0000-4000-8000-000000000001'),
  ('b3900000-0000-4000-8000-000000000002','Legacy numbering','a3900000-0000-4000-8000-000000000001');
insert into public.business_members(business_id,user_id,role) values
  ('b3900000-0000-4000-8000-000000000001','a3900000-0000-4000-8000-000000000001','owner'),
  ('b3900000-0000-4000-8000-000000000002','a3900000-0000-4000-8000-000000000001','owner');
select set_config('request.jwt.claim.sub','a3900000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims','{"sub":"a3900000-0000-4000-8000-000000000001","role":"authenticated","session_id":"e3900000-0000-4000-8000-000000000001","is_anonymous":false}',true);

create function pg_temp.numbering_api_assert(value boolean,description text) returns void language plpgsql as $$
begin
  if value is distinct from true then raise exception 'FAILED: %',description; end if;
end $$;
create function pg_temp.numbering_api_env(b uuid,d uuid,op uuid,local_type text,g bigint default 1) returns jsonb language sql as $$
  select jsonb_build_object('schemaVersion',1,'accountId',auth.uid(),'businessId',b,'operationId',op,'localCommandType',local_type,
    'payloadHash',repeat('c',64),'deviceId',d,'deviceGeneration',g,'bindings','[]'::jsonb)
$$;
create temp table numbering_api_devices (business_id uuid primary key,device_id uuid not null);
grant select,insert on numbering_api_devices to authenticated;

set local role authenticated;
do $enrol$
declare b uuid; reg jsonb; d uuid;
begin
  for b in select id from public.businesses where id in (
    'b3900000-0000-4000-8000-000000000001','b3900000-0000-4000-8000-000000000002')
  loop
    reg:=public.register_sync_device(b,gen_random_uuid(),'Numbering API fixture');
    d:=(reg->>'deviceId')::uuid;
    perform public.approve_sync_device_transfer(b,d,0,(reg->>'frontier')::bigint);
    insert into numbering_api_devices values(b,d);
    perform pg_temp.numbering_api_assert(
      public.sync_document_numbering_status_v1(b,d,1)->'enabled'='false'::jsonb,'Cloud emptiness cannot activate numbering');
    begin
      perform public.reserve_sync_document_numbers_v1(b,d,1,gen_random_uuid(),'invoice',60);
      raise exception 'Unapproved business obtained a range';
    exception when object_not_in_prerequisite_state then null; end;
  end loop;
end $enrol$;

reset role;
select app_private.approve_empty_sync_document_numbering('b3900000-0000-4000-8000-000000000001');
set local role authenticated;
do $test$
declare approved uuid:='b3900000-0000-4000-8000-000000000001'; legacy uuid:='b3900000-0000-4000-8000-000000000002';
  b uuid; d uuid; approved_device uuid; reg jsonb; replacement uuid;
  op uuid; warehouse uuid; account uuid; service uuid; p jsonb; env jsonb; sealed jsonb;
  reservation uuid:=gen_random_uuid(); initial jsonb; next_range jsonb;
begin
  perform pg_temp.numbering_api_assert(
    not has_function_privilege('authenticated','app_private.approve_empty_sync_document_numbering(uuid)','execute')
    and not has_function_privilege('authenticated','app_private.sync_post_command_numbering_core(uuid,uuid,text,jsonb,jsonb)','execute')
    and not has_function_privilege('anon','public.reserve_sync_document_numbers_v1(uuid,uuid,bigint,uuid,text,integer)','execute')
    and not has_function_privilege('service_role','public.sync_post_reserved_document_v1(uuid,uuid,text,jsonb,jsonb,uuid,bigint)','execute')
    and not has_table_privilege('authenticated','app_private.sync_document_numbering_authority','insert'),
    'Direct approval, private executor and unverified client grants remain closed');
  for b,d in select business_id,device_id from numbering_api_devices order by business_id
  loop
    op:=gen_random_uuid();
    sealed:=public.sync_post_command(b,op,'business_init',
      '{"name":"Cash","warehouse":{"name":"Main","address":"","city":"","is_default":true},"units":[],"categories":[],"profile":{"name":"Numbering API","currency_code":"PKR"},"preferences":{"prefix":"INV","notes":"","terms":"","tax_inclusive":false},"default_tax_rate_bps":0}',
      pg_temp.numbering_api_env(b,d,op,'business.create'));
    select (value->>'serverId')::uuid into warehouse from jsonb_array_elements(sealed->'identities') where value->>'role'='default_warehouse';
    select (value->>'serverId')::uuid into account from jsonb_array_elements(sealed->'identities') where value->>'role'='default_financial_account';
    op:=gen_random_uuid();
    sealed:=public.sync_post_command(b,op,'catalog_create','{"name":"Numbered service","kind":"service","tracks_inventory":false}',
      pg_temp.numbering_api_env(b,d,op,'catalog.create'));
    service:=(sealed#>>'{result,id}')::uuid;
    op:=gen_random_uuid();
    p:=jsonb_build_object('transaction_date','2026-12-08','warehouse_id',warehouse,'financial_account_id',account,
      'items',jsonb_build_array(jsonb_build_object('catalog_item_id',service,'quantity_milli',1000,'unit_price_minor',100)));
    env:=pg_temp.numbering_api_env(b,d,op,'invoice.post');
    if b=legacy then
      sealed:=public.sync_post_command(b,op,'cash_sale',p,env);
      perform pg_temp.numbering_api_assert(not (sealed ? 'numberClaim') and
        sealed=public.sync_post_command(b,op,'cash_sale',p,env) and sealed=public.sync_command_receipt(b,op,d,1),
        'Legacy posting and exact receipt replay remain compatible');
      begin
        perform public.sync_post_reserved_document_v1(b,op,'cash_sale',p,env,reservation,1);
        raise exception 'Unapproved business posted through numbered route';
      exception when object_not_in_prerequisite_state then null; end;
    else
      approved_device:=d;
      perform pg_temp.numbering_api_assert(public.sync_document_numbering_status_v1(b,d,1) =
        jsonb_build_object('schemaVersion',1,'businessId',b,'deviceId',d,'generation','1','enabled',true),'Scoped approval status');
      begin
        perform public.sync_post_command(b,op,'cash_sale',p,env);
        raise exception 'Generic posting skipped reservation enforcement';
      exception when object_not_in_prerequisite_state then null; end;

      initial:=public.reserve_sync_document_numbers_v1(b,d,1,reservation,'invoice',100);
      perform pg_temp.numbering_api_assert(initial->>'firstNumber'='1' and initial->>'nextUnreserved'='101',
        'Authorized reservation uses the trusted empty frontier');
      next_range:=public.reserve_sync_document_numbers_v1(b,d,1,gen_random_uuid(),'invoice',100);
      perform pg_temp.numbering_api_assert(next_range->>'firstNumber'='101' and next_range->>'nextUnreserved'='201',
        'Second reservation does not overlap');
      begin
        perform public.reserve_sync_document_numbers_v1(b,d,1,gen_random_uuid(),'invoice',1);
        raise exception 'Excess outstanding range accepted';
      exception when object_not_in_prerequisite_state then null; end;
      perform pg_temp.numbering_api_assert(initial=public.reserve_sync_document_numbers_v1(b,d,1,reservation,'invoice',100),
        'Lost reservation response replays even when capacity is full');
      begin
        perform public.reserve_sync_document_numbers_v1(b,d,1,reservation,'invoice',99);
        raise exception 'Changed reservation retry accepted';
      exception when invalid_parameter_value then null; end;

      sealed:=public.sync_post_reserved_document_v1(b,op,'cash_sale',p,env,reservation,1);
      perform pg_temp.numbering_api_assert(sealed->'numberClaim'=
        jsonb_build_object('schemaVersion',1,'reservationId',reservation,'numberValue','1','documentNumber','INV-000001','documentType','invoice'),
        'Receipt seals exact claim and cash-sale invoice number');
      perform pg_temp.numbering_api_assert(sealed=public.sync_command_receipt(b,op,d,1) and
        sealed=public.sync_post_reserved_document_v1(b,op,'cash_sale',p,env,reservation,1), 'Lost response and exact reserved replay');
      next_range:=public.reserve_sync_document_numbers_v1(b,d,1,gen_random_uuid(),'invoice',1);
      perform pg_temp.numbering_api_assert(next_range->>'firstNumber'='201','Confirmed claim frees one capacity slot');
      begin
        perform public.sync_post_command(b,op,'cash_sale',p,env);
        raise exception 'Reserved replay was accepted without its tuple';
      exception when object_not_in_prerequisite_state then null; end;
      begin
        perform public.sync_post_reserved_document_v1(b,op,'cash_sale',p,env,reservation,2);
        raise exception 'Changed number on existing receipt accepted';
      exception when invalid_parameter_value then null; end;
    end if;
  end loop;

  reg:=public.register_sync_device(approved,gen_random_uuid(),'Replacement device');
  replacement:=(reg->>'deviceId')::uuid;
  perform public.approve_sync_device_transfer(approved,replacement,1,(reg->>'frontier')::bigint,
    'CONFIRM LOST DEVICE '||approved_device::text||' GENERATION 1');
  begin
    perform public.reserve_sync_document_numbers_v1(approved,approved_device,1,reservation,'invoice',100);
    raise exception 'Old generation replay accepted';
  exception when insufficient_privilege then null; end;
  next_range:=public.reserve_sync_document_numbers_v1(approved,replacement,2,gen_random_uuid(),'invoice',1);
  perform pg_temp.numbering_api_assert(next_range->>'generation'='2' and next_range->>'firstNumber'='202',
    'Replacement cannot reuse a lost generation range');
end $test$;
reset role;
do $historical$
begin
  begin
    perform app_private.approve_empty_sync_document_numbering('b3900000-0000-4000-8000-000000000002');
    raise exception 'Historical business approved without reconciliation';
  exception when object_not_in_prerequisite_state then null; end;
end $historical$;
rollback;
