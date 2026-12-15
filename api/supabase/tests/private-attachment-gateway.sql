-- Native PostgreSQL only; synthetic sessions/objects do not prove hosted HTTP/CDN behavior.
begin;
do $$ begin
 if current_database() not like 'tradebase_test_%' then raise exception 'Disposable native harness only'; end if;
end $$;
-- Deliberately test-owned fixture: migration 009 never creates/changes auth tables.
create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users(id));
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
insert into auth.users(id,email) values
 ('a9000000-0000-0000-0000-000000000001','gateway-owner@example.invalid'),
 ('a9000000-0000-0000-0000-000000000002','gateway-member@example.invalid'),
 ('a9000000-0000-0000-0000-000000000003','gateway-foreign@example.invalid');
insert into auth.sessions(id,user_id) values
 ('e9000000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000001'),
 ('e9000000-0000-0000-0000-000000000002','a9000000-0000-0000-0000-000000000002'),
 ('e9000000-0000-0000-0000-000000000003','a9000000-0000-0000-0000-000000000003');
create temporary table gateway_fixture(business_id uuid,object_path text,bucket_id text);
grant select,insert,update on gateway_fixture to authenticated;
grant select on gateway_fixture to service_role;
select pg_temp.assert_true(not has_function_privilege('authenticated','public.resolve_private_attachment_download(uuid,uuid,uuid,uuid)','EXECUTE'),'resolver service only');
select pg_temp.assert_true(not has_function_privilege('anon','public.reserve_gateway_attachment(uuid,uuid)','EXECUTE'),'anonymous cannot reserve');
select pg_temp.assert_true(not has_table_privilege('authenticated','app_private.attachment_gateway_locations','SELECT'),'mapping is private');
select pg_temp.assert_true((select not public and file_size_limit=10485760 from storage.buckets where id='tradebase-attachments-gateway'),'private bounded bucket');
set local role authenticated;
select set_config('request.jwt.claim.sub','a9000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"a9000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
insert into gateway_fixture(business_id) values(public.create_business('Gateway fixture','PKR','b9000000-0000-0000-0000-000000000001'));
select public.set_business_member(business_id,'a9000000-0000-0000-0000-000000000002','member') from gateway_fixture;
insert into public.attachment_metadata(business_id,id,entity_type,entity_id,actor_user_id,name,mime_type,size_bytes,expected_sha256)
 select business_id,'d9000000-0000-0000-0000-000000000001','businesses',business_id,auth.uid(),'fixture.pdf','application/pdf',8,repeat('a',64) from gateway_fixture;
update gateway_fixture f set (bucket_id,object_path)=(select r.bucket_id,r.object_path from public.reserve_gateway_attachment(f.business_id,'d9000000-0000-0000-0000-000000000001') r);
select pg_temp.assert_true((select r.object_path=f.object_path and r.bucket_id=f.bucket_id from gateway_fixture f cross join lateral public.reserve_gateway_attachment(f.business_id,'d9000000-0000-0000-0000-000000000001') r),'reservation retry stable');
select pg_temp.expect_error($q$insert into storage.objects(bucket_id,name) select 'tradebase-attachments',object_path from public.attachment_metadata$q$,'42501');
insert into storage.objects(bucket_id,name,metadata) select bucket_id,object_path,'{"size":8,"mimetype":"application/pdf"}' from gateway_fixture;
select pg_temp.assert_true((select count(*)=0 from storage.objects where bucket_id='tradebase-attachments-gateway'),'uploader cannot SELECT/sign/list protected object');
select pg_temp.expect_error($q$select public.resolve_private_attachment_download('a9000000-0000-0000-0000-000000000001','e9000000-0000-0000-0000-000000000001',(select business_id from gateway_fixture),'d9000000-0000-0000-0000-000000000001')$q$,'42501');
reset role;
create policy gateway_test_unrelated_permissive on storage.objects for all to authenticated,anon using(true) with check(true);
-- A real service role only gets EXECUTE; resolver itself owns access to private tables.
set local role service_role;
select pg_temp.assert_true((select count(*)=1 from public.resolve_private_attachment_download('a9000000-0000-0000-0000-000000000001','e9000000-0000-0000-0000-000000000001',
 (select business_id from gateway_fixture),'d9000000-0000-0000-0000-000000000001')),'pending uploader allowed');
reset role;
-- service_role has no direct SELECT grants in the native bootstrap, so use the
-- superuser for remaining function behavior checks after the actual role test.
select pg_temp.assert_true((select count(*)=0 from public.resolve_private_attachment_download('a9000000-0000-0000-0000-000000000002','e9000000-0000-0000-0000-000000000002',(select business_id from gateway_fixture),'d9000000-0000-0000-0000-000000000001')),'pending member denied');
select pg_temp.assert_true((select count(*)=0 from public.resolve_private_attachment_download('a9000000-0000-0000-0000-000000000001','e9000000-0000-0000-0000-000000000002',(select business_id from gateway_fixture),'d9000000-0000-0000-0000-000000000001')),'session must belong to verified user');
set local role authenticated;
select pg_temp.assert_true((select count(*)=0 from storage.objects where bucket_id='tradebase-attachments-gateway'),'permissive policy cannot bypass SELECT denial');
with changed as(update storage.objects set name=name||'x' where bucket_id='tradebase-attachments-gateway' returning id)
 select pg_temp.assert_true((select count(*)=0 from changed),'protected update denied');
with removed as(delete from storage.objects where bucket_id='tradebase-attachments-gateway' returning id)
 select pg_temp.assert_true((select count(*)=0 from removed),'protected delete denied');
select pg_temp.expect_error($q$insert into storage.objects(bucket_id,name) values('tradebase-attachments-gateway','v1/unreserved/forged')$q$,'42501');
select public.finalize_attachment(business_id,'d9000000-0000-0000-0000-000000000001') from gateway_fixture;
select public.finalize_attachment(business_id,'d9000000-0000-0000-0000-000000000001') from gateway_fixture;
select pg_temp.assert_true((select r.object_path=f.object_path from gateway_fixture f cross join lateral public.reserve_gateway_attachment(f.business_id,'d9000000-0000-0000-0000-000000000001') r),'reservation retry after finalize response loss');
reset role;
select pg_temp.assert_true((select count(*)=1 from public.resolve_private_attachment_download('a9000000-0000-0000-0000-000000000002','e9000000-0000-0000-0000-000000000002',(select business_id from gateway_fixture),'d9000000-0000-0000-0000-000000000001')),'verified member allowed');
select pg_temp.assert_true((select count(*)=0 from public.resolve_private_attachment_download('a9000000-0000-0000-0000-000000000003','e9000000-0000-0000-0000-000000000003',(select business_id from gateway_fixture),'d9000000-0000-0000-0000-000000000001')),'foreign denied');
update public.business_members set active=false where user_id='a9000000-0000-0000-0000-000000000002';
select pg_temp.assert_true((select count(*)=0 from public.resolve_private_attachment_download('a9000000-0000-0000-0000-000000000002','e9000000-0000-0000-0000-000000000002',(select business_id from gateway_fixture),'d9000000-0000-0000-0000-000000000001')),'removed member denied');
delete from auth.sessions where user_id='a9000000-0000-0000-0000-000000000001';
select pg_temp.assert_true((select count(*)=0 from public.resolve_private_attachment_download('a9000000-0000-0000-0000-000000000001','e9000000-0000-0000-0000-000000000001',(select business_id from gateway_fixture),'d9000000-0000-0000-0000-000000000001')),'logout session removal denied');
insert into auth.sessions(id,user_id) values('e9000000-0000-0000-0000-000000000001','a9000000-0000-0000-0000-000000000001');
set local role authenticated;
select public.archive_attachment(business_id,'d9000000-0000-0000-0000-000000000001') from gateway_fixture;
reset role;
select pg_temp.assert_true((select count(*)=0 from public.resolve_private_attachment_download('a9000000-0000-0000-0000-000000000001','e9000000-0000-0000-0000-000000000001',(select business_id from gateway_fixture),'d9000000-0000-0000-0000-000000000001')),'archived attachment denied');
set local role authenticated;
insert into public.attachment_metadata(business_id,id,entity_type,entity_id,actor_user_id,name,mime_type,size_bytes,expected_sha256)
 select business_id,'d9000000-0000-0000-0000-000000000002','businesses',business_id,auth.uid(),'legacy.pdf','application/pdf',8,repeat('a',64) from gateway_fixture;
insert into storage.objects(bucket_id,name,metadata) select 'tradebase-attachments',object_path,'{"size":8,"mimetype":"application/pdf"}' from public.attachment_metadata where id='d9000000-0000-0000-0000-000000000002';
select pg_temp.expect_error($q$select public.reserve_gateway_attachment(business_id,'d9000000-0000-0000-0000-000000000002') from gateway_fixture$q$,'55000');
select public.set_business_archived(business_id,true,1,'test archive') from gateway_fixture;
reset role;
select pg_temp.assert_true((select count(*)=0 from public.resolve_private_attachment_download('a9000000-0000-0000-0000-000000000001','e9000000-0000-0000-0000-000000000001',(select business_id from gateway_fixture),'d9000000-0000-0000-0000-000000000002')),'archived business denied');
set local role anon;
select pg_temp.assert_true((select count(*)=0 from storage.objects where bucket_id='tradebase-attachments-gateway'),'anonymous denied despite unrelated policy');
reset role;
set constraints all immediate;
rollback;
