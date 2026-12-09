-- Run after 017. Historical firebase-identity-bridge.sql remains a pre-017
-- regression for 014; its physical-session-delete expectation is superseded here.
\set ON_ERROR_STOP on
begin;
do $$ begin
  if current_database() not like 'tradebase_test_%' then raise exception 'Disposable native harness only'; end if;
end $$;
create function pg_temp.assert_true(value boolean,message text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception 'ASSERT: %',message; end if; end $$;
create function pg_temp.expect_error(statement text,expected text) returns void language plpgsql as $$
begin
  begin execute statement; exception when others then
    if sqlstate=expected then return; end if;
    raise exception 'Expected %, got %: %',expected,sqlstate,sqlerrm;
  end;
  raise exception 'Expected error %',expected;
end $$;
-- Only the test owns these stand-ins. The migration never mutates Auth objects.
create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users(id));
insert into auth.users(id,email) values
 ('a1700000-0000-4000-8000-000000000001','revoked@example.invalid'),
 ('a1700000-0000-4000-8000-000000000002','unrelated@example.invalid');
insert into auth.sessions values
 ('e1700000-0000-4000-8000-000000000001','a1700000-0000-4000-8000-000000000001'),
 ('e1700000-0000-4000-8000-000000000002','a1700000-0000-4000-8000-000000000002');
create temporary table revocation_fixture(business_id uuid,operation_id uuid,payload jsonb,result jsonb);
grant select,insert,update on revocation_fixture to authenticated,service_role;
select public.register_firebase_identity('tradebase-5a52c','revocation-test','a1700000-0000-4000-8000-000000000001');
set local role authenticated;
select set_config('request.jwt.claim.sub','a1700000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"a1700000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}',true);
insert into revocation_fixture(business_id,operation_id,payload)
 values(public.create_business('Revocation fixture','PKR','b1700000-0000-4000-8000-000000000001'),
 'c1700000-0000-4000-8000-000000000001','{"name":"Cash"}');
select public.set_business_member(business_id,'a1700000-0000-4000-8000-000000000002','member') from revocation_fixture;
update revocation_fixture set result=public.post_command(business_id,operation_id,'setup',payload);
insert into public.attachment_metadata(business_id,id,entity_type,entity_id,actor_user_id,name,mime_type,size_bytes,expected_sha256)
 select business_id,'d1700000-0000-4000-8000-000000000001','businesses',business_id,auth.uid(),'test.pdf','application/pdf',8,repeat('a',64) from revocation_fixture;
select pg_temp.assert_true((select count(*)=1 from public.operations),'authorized receipt visible before revoke');
select pg_temp.expect_error($q$select public.fence_firebase_identity('tradebase-5a52c','revocation-test')$q$,'42501');
select pg_temp.expect_error($q$select public.confirm_firebase_auth_logout('tradebase-5a52c','revocation-test','a1700000-0000-4000-8000-000000000001')$q$,'42501');
select pg_temp.expect_error($q$select * from app_private.firebase_revocations$q$,'42501');
reset role;
select pg_temp.assert_true((select count(*)=1 from public.resolve_private_attachment_download('a1700000-0000-4000-8000-000000000001','e1700000-0000-4000-8000-000000000001',(select business_id from revocation_fixture),'d1700000-0000-4000-8000-000000000001')),'gateway allowed before revoke');
set local role service_role;
select pg_temp.assert_true(public.fence_firebase_identity('tradebase-5a52c','revocation-test')='a1700000-0000-4000-8000-000000000001','service fence returns registry UUID');
select pg_temp.assert_true(public.fence_firebase_identity('tradebase-5a52c','revocation-test')='a1700000-0000-4000-8000-000000000001','fence retry stable');
select pg_temp.assert_true(public.resolve_firebase_identity('tradebase-5a52c','revocation-test') is null,'exchange denied');
select pg_temp.expect_error($q$select public.register_firebase_identity('tradebase-5a52c','new-subject','a1700000-0000-4000-8000-000000000001')$q$,'42501');
select pg_temp.expect_error($q$select app_private.register_firebase_identity_before_017('tradebase-5a52c','new-subject','a1700000-0000-4000-8000-000000000001')$q$,'42501');
select pg_temp.expect_error($q$select public.fence_firebase_identity('foreign-project','revocation-test')$q$,'22023');
select pg_temp.assert_true(public.fence_firebase_identity('tradebase-5a52c','not-yet-provisioned') is null,'unmapped revocation tombstoned');
select pg_temp.expect_error($q$select public.reserve_firebase_identity('tradebase-5a52c','not-yet-provisioned')$q$,'42501');
select pg_temp.expect_error($q$select public.register_firebase_identity('tradebase-5a52c','not-yet-provisioned','a1700000-0000-4000-8000-000000000002')$q$,'42501');
select public.reserve_firebase_identity('tradebase-5a52c','reservation-in-flight');
select pg_temp.assert_true(public.fence_firebase_identity('tradebase-5a52c','reservation-in-flight') is not null,'reserved UUID fenced without Auth user');
select pg_temp.expect_error($q$select public.reserve_firebase_identity('tradebase-5a52c','reservation-in-flight')$q$,'42501');
select pg_temp.expect_error($q$select * from app_private.firebase_revocations$q$,'42501');
select pg_temp.assert_true((select count(*)=0 from public.resolve_private_attachment_download('a1700000-0000-4000-8000-000000000001','e1700000-0000-4000-8000-000000000001',(select business_id from revocation_fixture),'d1700000-0000-4000-8000-000000000001')),'service gateway denies still-existing session');
select public.confirm_firebase_auth_logout('tradebase-5a52c','revocation-test','a1700000-0000-4000-8000-000000000001');
select pg_temp.expect_error($q$select public.confirm_firebase_auth_logout('tradebase-5a52c','revocation-test','a1700000-0000-4000-8000-000000000002')$q$,'42501');
reset role;
select pg_temp.assert_true((select count(*)=2 from auth.sessions),'no Auth session row deleted');
select pg_temp.assert_true((select count(*)=2 from auth.users),'no Auth user deleted');
select pg_temp.assert_true((select auth_logout_confirmed_at is not null from app_private.firebase_revocations where subject='revocation-test'),'durable cleanup receipt');
set local role authenticated;
-- The same already-issued claims remain installed: only the application fence changed.
select pg_temp.assert_true(not app_private.is_signed_in(),'issued JWT fenced');
select pg_temp.assert_true((select count(*)=0 from public.businesses),'business RLS fenced');
select pg_temp.assert_true((select count(*)=0 from public.operations),'receipt RLS fenced');
select pg_temp.assert_true((select count(*)=0 from public.attachment_metadata),'attachment metadata fenced');
select pg_temp.expect_error($q$select public.post_command(business_id,operation_id,'setup',payload) from revocation_fixture$q$,'42501');
select pg_temp.expect_error($q$select public.create_business('Denied','PKR','b1700000-0000-4000-8000-000000000002')$q$,'42501');
select pg_temp.expect_error($q$select public.cloud_report(business_id,'trial_balance') from revocation_fixture$q$,'42501');
select pg_temp.expect_error($q$select public.set_business_member(business_id,'a1700000-0000-4000-8000-000000000002','admin') from revocation_fixture$q$,'42501');
select pg_temp.assert_true(not public.can_download_attachment((select business_id from revocation_fixture),'d1700000-0000-4000-8000-000000000001'),'ordinary download authorization fenced');
select set_config('request.jwt.claim.sub','a1700000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"a1700000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select pg_temp.assert_true(app_private.is_signed_in(),'unrelated legacy account remains enabled');
select pg_temp.assert_true((select count(*)=1 from public.businesses),'unrelated active member still authorized');
select set_config('request.jwt.claims','{"is_anonymous":true}',true);
select pg_temp.assert_true(not app_private.is_signed_in(),'anonymous guard preserved');
set local role anon;
select pg_temp.expect_error($q$select public.fence_firebase_identity('tradebase-5a52c','revocation-test')$q$,'42501');
reset role;
set constraints all immediate;
select 'PASS: supported session revocation, same-JWT fence, tombstones, private RPCs and gateway' as acceptance;
rollback;
