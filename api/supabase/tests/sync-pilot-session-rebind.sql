\set ON_ERROR_STOP on
begin;
create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
alter table auth.sessions add column created_at timestamptz not null default clock_timestamp();
alter table auth.sessions add column not_after timestamptz;
insert into auth.users(id,email) values
 ('a4400000-0000-4000-8000-000000000001','pilot-rebind@example.invalid'),
 ('a4400000-0000-4000-8000-000000000002','other-rebind@example.invalid');
insert into app_private.firebase_identities(project_id,subject,user_id) values
 ('tradebase-5a52c','pilot-rebind','a4400000-0000-4000-8000-000000000001'),
 ('tradebase-5a52c','other-rebind','a4400000-0000-4000-8000-000000000002');
insert into auth.sessions(id,user_id,created_at)
select ('e4400000-0000-4000-8000-00000000000'||n)::uuid,
  case when n=6 then 'a4400000-0000-4000-8000-000000000002'::uuid else 'a4400000-0000-4000-8000-000000000001'::uuid end,
  clock_timestamp()-(7-n)*interval '1 minute'
from generate_series(1,6) n;
insert into public.businesses(id,name,owner_user_id) values
 ('b4400000-0000-4000-8000-000000000001','Rebind fixture','a4400000-0000-4000-8000-000000000001'),
 ('b4400000-0000-4000-8000-000000000002','Foreign business','a4400000-0000-4000-8000-000000000002');
insert into public.business_members(business_id,user_id,role)
select id,owner_user_id,'owner' from public.businesses where id in
 ('b4400000-0000-4000-8000-000000000001','b4400000-0000-4000-8000-000000000002');

create function pg_temp.rebind_claims(n integer, a integer default 1) returns void language plpgsql as $$
declare sid text:='e4400000-0000-4000-8000-00000000000'||n; actor text:='a4400000-0000-4000-8000-00000000000'||a;
begin
  perform set_config('request.jwt.claim.sub',actor,true);
  perform set_config('request.jwt.claim.role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'session_id',sid,'role','authenticated','is_anonymous',false)::text,true);
end $$;
create temp table rebind_fixture(b uuid primary key,d uuid,frontier bigint,init uuid,receipt jsonb,
  sale_id uuid,sale_reservation uuid,sale_input jsonb,sale_receipt jsonb) on commit drop;
create temp table rebind_attempts(name text primary key,result jsonb) on commit drop;
grant select,insert,update on rebind_fixture,rebind_attempts to authenticated;
create function pg_temp.rebind_secret() returns text language sql immutable as $$
  select encode(sha256(convert_to('disposable-local-rebind-fixture','UTF8')),'hex')
$$;
create function pg_temp.sign_rebind(message text) returns text language sql security definer set search_path=pg_catalog as $$
  select encode(extensions.hmac(convert_to(message,'UTF8'),decode(pg_temp.rebind_secret(),'hex'),'sha256'),'hex')
$$;
create function pg_temp.rebind_envelope(b uuid,d uuid,op uuid,local_type text) returns jsonb language sql as $$
  select jsonb_build_object('schemaVersion',1,'accountId',auth.uid(),
    'businessId',b,'operationId',op,'localCommandType',local_type,'deviceId',d,'deviceGeneration',1,
    'bindings','[]'::jsonb,'payloadHash',repeat('a',64))
$$;
create function pg_temp.rebind_post(b uuid,d uuid,op uuid,cmd text,local_type text,p jsonb)
returns jsonb language sql as $$
  select public.sync_post_command(b,op,cmd,p,pg_temp.rebind_envelope(b,d,op,local_type))
$$;

set local role service_role;
-- Session 4 belongs to the same mapped UUID but was never issued by the
-- Firebase bridge. It must not be eligible for a challenge.
select public.record_sync_pilot_firebase_session_v1(
  ('e4400000-0000-4000-8000-00000000000'||n)::uuid,'a4400000-0000-4000-8000-000000000001',
  'tradebase-5a52c','pilot-rebind',clock_timestamp()+interval '1 hour')
from unnest(array[1,2,3,5]) n;
select public.record_sync_pilot_firebase_session_v1(
  'e4400000-0000-4000-8000-000000000006','a4400000-0000-4000-8000-000000000002',
  'tradebase-5a52c','other-rebind',clock_timestamp()+interval '1 hour');
reset role;

set local role authenticated;
select pg_temp.rebind_claims(1);
insert into rebind_fixture(b,d,frontier,init)
select b,(registration->>'deviceId')::uuid,(registration->>'frontier')::bigint,gen_random_uuid()
from (select 'b4400000-0000-4000-8000-000000000001'::uuid b) choice
cross join lateral public.register_sync_device(b,gen_random_uuid(),'Rebind fixture') registration;
reset role;
insert into app_private.sync_financial_pilot_grants
  (business_id,account_id,device_id,generation,initialization_operation_id,expires_at)
select b,auth.uid(),d,1,init,clock_timestamp()+interval '2 hours' from rebind_fixture;
set local role authenticated;
select public.approve_sync_device_transfer(b,d,0,frontier) from rebind_fixture;
reset role;
select app_private.approve_empty_sync_document_numbering(b) from rebind_fixture;

set local role authenticated;
do $test$
declare x rebind_fixture; p jsonb; init_receipt jsonb; service uuid; warehouse uuid; account uuid;
  sale uuid:=gen_random_uuid(); reservation uuid:=gen_random_uuid();
begin
  select * into strict x from rebind_fixture;
  if has_table_privilege('authenticated','app_private.sync_pilot_device_proofs','select,insert,update,delete')
    or has_table_privilege('service_role','app_private.sync_pilot_device_proofs','select,insert,update,delete')
    or has_function_privilege('authenticated','public.record_sync_pilot_firebase_session_v1(uuid,uuid,text,text,timestamp with time zone)','execute')
    or has_function_privilege('anon','public.sync_pilot_begin_rebind_v1(uuid,uuid,bigint)','execute') then
    raise exception 'Pilot possession state or private authorization exposed';
  end if;
  begin
    perform public.sync_pilot_begin_rebind_v1(x.b,x.d,1);
    raise exception 'Unenrolled device admitted';
  exception when insufficient_privilege then null; end;
  perform public.sync_pilot_enroll_device_proof_v1(x.b,x.d,1,pg_temp.rebind_secret());
  perform public.sync_pilot_enroll_device_proof_v1(x.b,x.d,1,pg_temp.rebind_secret());
  begin
    perform public.sync_pilot_enroll_device_proof_v1(x.b,x.d,1,repeat('4',64));
    raise exception 'Proof key overwritten';
  exception when insufficient_privilege then null; end;
  if (public.sync_pilot_begin_rebind_v1(x.b,x.d,1)->>'bound') is distinct from 'true' then
    raise exception 'Original binding not recognized';
  end if;
  p:='{"name":"Cash","warehouse":{"name":"Main","address":"","city":"","is_default":true},"units":[],"categories":[],"profile":{"name":"Rebind fixture","currency_code":"PKR"},"preferences":{"prefix":"INV","notes":"","terms":"","tax_inclusive":false},"default_tax_rate_bps":0}';
  init_receipt:=pg_temp.rebind_post(x.b,x.d,x.init,'business_init','business.create',p);
  perform public.reserve_sync_document_numbers_v1(x.b,x.d,1,reservation,'invoice',64);
  perform public.reserve_sync_document_numbers_v1(x.b,x.d,1,gen_random_uuid(),'purchase',64);
  select (value->>'serverId')::uuid into strict warehouse from jsonb_array_elements(init_receipt->'identities')
    where value->>'role'='default_warehouse';
  select (value->>'serverId')::uuid into strict account from jsonb_array_elements(init_receipt->'identities')
    where value->>'role'='default_financial_account';
  service:=(pg_temp.rebind_post(x.b,x.d,gen_random_uuid(),'catalog_create','catalog.create',
    '{"name":"Synthetic rebind service","kind":"service","tracks_inventory":false}')#>>'{result,id}')::uuid;
  p:=jsonb_build_object('transaction_date','2026-12-08','warehouse_id',warehouse,'financial_account_id',account,
    'items',jsonb_build_array(jsonb_build_object('catalog_item_id',service,'quantity_milli',1000,'unit_price_minor',100)));
  update rebind_fixture set receipt=init_receipt,sale_id=sale,sale_reservation=reservation,sale_input=p,
    sale_receipt=public.sync_post_reserved_document_v1(x.b,sale,'cash_sale',p,
      pg_temp.rebind_envelope(x.b,x.d,sale,'invoice.post'),reservation,1);
end $test$;
reset role;
create temp table rebind_numbers as select * from app_private.sync_document_number_reservations
where business_id='b4400000-0000-4000-8000-000000000001';
create temp table rebind_consumed as select * from app_private.sync_document_number_claims
where business_id='b4400000-0000-4000-8000-000000000001';
create temp table rebind_counts(count bigint);
insert into rebind_counts select count(*) from public.operations where business_id='b4400000-0000-4000-8000-000000000001';

set local role authenticated;
do $test$
declare x rebind_fixture; c jsonb;
begin
  select * into strict x from rebind_fixture;
  perform pg_temp.rebind_claims(4);
  begin
    perform public.sync_pilot_begin_rebind_v1(x.b,x.d,1);
    raise exception 'Unattested same-account session admitted';
  exception when insufficient_privilege then null; end;
  perform pg_temp.rebind_claims(6,2);
  begin
    perform public.sync_pilot_begin_rebind_v1(x.b,x.d,1);
    raise exception 'Foreign account admitted';
  exception when insufficient_privilege then null; end;
  perform pg_temp.rebind_claims(2);
  begin
    perform public.sync_pilot_begin_rebind_v1('b4400000-0000-4000-8000-000000000002',x.d,1);
    raise exception 'Foreign business admitted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.sync_pilot_begin_rebind_v1(x.b,x.d,2);
    raise exception 'Wrong generation admitted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.sync_pilot_begin_rebind_v1(x.b,gen_random_uuid(),1);
    raise exception 'Wrong device admitted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.sync_pilot_enroll_device_proof_v1(x.b,x.d,1,repeat('4',64));
    raise exception 'New session enrolled a replacement key';
  exception when insufficient_privilege then null; end;
  begin
    perform public.sync_command_receipt(x.b,x.init,x.d,1);
    raise exception 'New session could read before proving possession';
  exception when insufficient_privilege then null; end;
  c:=public.sync_pilot_begin_rebind_v1(x.b,x.d,1);
  if c->>'bound' is distinct from 'false' or c is distinct from public.sync_pilot_begin_rebind_v1(x.b,x.d,1) then
    raise exception 'Challenge request was not idempotent';
  end if;
  insert into rebind_attempts values ('renewed',c);
  begin
    perform public.sync_pilot_finish_rebind_v1(x.b,x.d,1,(c->>'challengeId')::uuid,repeat('4',64));
    raise exception 'Copied device ID proved possession';
  exception when insufficient_privilege then null; end;
  perform pg_temp.rebind_claims(3);
  insert into rebind_attempts values ('competing',public.sync_pilot_begin_rebind_v1(x.b,x.d,1));
  begin
    perform public.sync_pilot_finish_rebind_v1(x.b,x.d,1,(c->>'challengeId')::uuid,pg_temp.sign_rebind(c->>'message'));
    raise exception 'A different new session reused a proof';
  exception when insufficient_privilege then null; end;
end $test$;
reset role;

-- A challenge expiring while the device is idle must be refreshed.
update app_private.sync_pilot_rebind_challenges set expires_at_ms=0
where challenge_id=(select (result->>'challengeId')::uuid from rebind_attempts where name='renewed');
set local role authenticated;
select pg_temp.rebind_claims(2);
do $test$
declare x rebind_fixture; c jsonb; next jsonb;
begin
  select * into strict x from rebind_fixture;
  select result into strict c from rebind_attempts where name='renewed';
  begin
    perform public.sync_pilot_finish_rebind_v1(x.b,x.d,1,(c->>'challengeId')::uuid,pg_temp.sign_rebind(c->>'message'));
    raise exception 'Expired challenge accepted';
  exception when insufficient_privilege then null; end;
  next:=public.sync_pilot_begin_rebind_v1(x.b,x.d,1);
  if c->>'challengeId'=next->>'challengeId' then raise exception 'Expired challenge reused'; end if;
  update rebind_attempts set result=next where name='renewed';
end $test$;
reset role;

-- A valid proof minted before a release, membership revocation or logout
-- cannot change the binding. Roll those simulated owner actions back.
do $test$
declare x rebind_fixture; c jsonb; scenario integer;
begin
  select * into strict x from rebind_fixture;
  select result into strict c from rebind_attempts where name='renewed';
  for scenario in 1..4 loop
    begin
      case scenario
      when 1 then
        update app_private.sync_devices set released_frontier=0 where business_id=x.b and id=x.d;
      when 2 then
        update public.business_members set active=false where business_id=x.b and user_id=auth.uid();
      when 3 then
        delete from auth.sessions where id='e4400000-0000-4000-8000-000000000002';
      when 4 then
        update auth.sessions set not_after=clock_timestamp()-interval '1 second'
          where id='e4400000-0000-4000-8000-000000000001';
      end case;
      set local role authenticated;
      begin
        perform public.sync_pilot_finish_rebind_v1(x.b,x.d,1,(c->>'challengeId')::uuid,pg_temp.sign_rebind(c->>'message'));
        raise exception 'Proof accepted after authority was lost for case %',scenario;
      exception when insufficient_privilege then
        raise check_violation using message='Discard only the simulated authority loss';
      end;
    exception when check_violation then
      if sqlerrm<>'Discard only the simulated authority loss' then raise; end if;
    end;
  end loop;
end $test$;

set local role authenticated;
do $test$
declare x rebind_fixture; c jsonb; concurrent jsonb;
begin
  select * into strict x from rebind_fixture;
  select result into strict c from rebind_attempts where name='renewed';
  select result into strict concurrent from rebind_attempts where name='competing';
  if (public.sync_pilot_finish_rebind_v1(x.b,x.d,1,(c->>'challengeId')::uuid,pg_temp.sign_rebind(c->>'message'))->>'bound')
    is distinct from 'true' then raise exception 'Same-device renewal not accepted'; end if;
  if public.sync_command_receipt(x.b,x.init,x.d,1) is distinct from x.receipt then
    raise exception 'Existing receipt changed after rebinding';
  end if;
  if x.sale_receipt#>>'{numberClaim,documentNumber}' is distinct from 'INV-000001' or
    public.sync_command_receipt(x.b,x.sale_id,x.d,1) is distinct from x.sale_receipt or
    public.sync_post_reserved_document_v1(x.b,x.sale_id,'cash_sale',x.sale_input,
      pg_temp.rebind_envelope(x.b,x.d,x.sale_id,'invoice.post'),x.sale_reservation,1)
      is distinct from x.sale_receipt then
    raise exception 'Rebinding altered sealed numbered receipt or exact retry';
  end if;
  if (public.sync_pilot_begin_rebind_v1(x.b,x.d,1)->>'bound') is distinct from 'true' then
    raise exception 'Lost rebind response cannot safely resume';
  end if;
  begin
    perform public.sync_pilot_finish_rebind_v1(x.b,x.d,1,(c->>'challengeId')::uuid,pg_temp.sign_rebind(c->>'message'));
    raise exception 'Consumed challenge replay accepted';
  exception when insufficient_privilege then null; end;
  perform pg_temp.rebind_claims(3);
  begin
    perform public.sync_pilot_finish_rebind_v1(x.b,x.d,1,(concurrent->>'challengeId')::uuid,pg_temp.sign_rebind(concurrent->>'message'));
    raise exception 'Stale concurrent challenge replaced the winner';
  exception when insufficient_privilege then null; end;
  perform pg_temp.rebind_claims(1);
  begin
    perform public.sync_command_receipt(x.b,x.init,x.d,1);
    raise exception 'Previous session retained financial access';
  exception when insufficient_privilege then null; end;
  begin
    perform public.sync_pilot_begin_rebind_v1(x.b,x.d,1);
    raise exception 'Previous session could regain authority';
  exception when insufficient_privilege then null; end;
end $test$;
reset role;

do $test$
declare x rebind_fixture;
begin
  select * into strict x from rebind_fixture;
  if not exists(select 1 from app_private.sync_devices d where d.business_id=x.b and d.id=x.d
    and d.session_id='e4400000-0000-4000-8000-000000000002') or
    (select generation from app_private.business_sync_state where business_id=x.b)<>1 or
    (select count(*) from public.operations where business_id=x.b)<>(select count from rebind_counts) or
    exists((select * from app_private.sync_document_number_reservations where business_id=x.b)
      except (select * from rebind_numbers)) or
    exists((select * from rebind_numbers)
      except (select * from app_private.sync_document_number_reservations where business_id=x.b)) or
    (select count(*) from rebind_consumed)<>1 or
    exists((select * from app_private.sync_document_number_claims where business_id=x.b)
      except (select * from rebind_consumed)) or
    exists((select * from rebind_consumed)
      except (select * from app_private.sync_document_number_claims where business_id=x.b)) then
    raise exception 'Rebinding changed financial operations, generation or reservations';
  end if;
end $test$;

set local role authenticated;
select pg_temp.rebind_claims(2);
select pg_temp.rebind_post(b,d,gen_random_uuid(),'customer_create','customer.create',
  '{"name":"Post-renewal synthetic customer","code":"CUS-00001"}')->>'command' as post_renewal_command from rebind_fixture;
reset role;
update app_private.sync_financial_pilot_grants set revoked_at=clock_timestamp() where business_id=(select b from rebind_fixture);
set local role authenticated;
select pg_temp.rebind_claims(5);
do $test$
declare x rebind_fixture;
begin
  select * into strict x from rebind_fixture;
  begin
    perform public.sync_pilot_begin_rebind_v1(x.b,x.d,1);
    raise exception 'Revoked grant issued a challenge';
  exception when insufficient_privilege then null; end;
end $test$;
rollback;
