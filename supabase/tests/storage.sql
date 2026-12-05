-- Phase 3B policy tests after 001–008. No Storage HTTP or file-byte assertions.
begin;
create or replace function pg_temp.assert_true(p_value boolean, p_message text) returns void
language plpgsql as $$ begin
  if p_value is distinct from true then raise exception 'ASSERT: %', p_message; end if;
end $$;
create or replace function pg_temp.expect_error(p_sql text, p_state text) returns void
language plpgsql as $$ begin
  begin execute p_sql;
  exception when others then
    if sqlstate = p_state then return; end if;
    raise exception 'Expected %, got %: %', p_state, sqlstate, sqlerrm;
  end;
  raise exception 'Expected error %: %', p_state, p_sql;
end $$;
insert into auth.users(id,email) values
('a2000000-0000-0000-0000-000000000001','storage-a@example.invalid'),
('a2000000-0000-0000-0000-000000000002','storage-b@example.invalid'),
('a2000000-0000-0000-0000-000000000003','storage-member@example.invalid');
create temporary table storage_fixture(label text primary key, id uuid not null);
grant select, insert on storage_fixture to authenticated;
select pg_temp.assert_true((select public = false from storage.buckets where id = 'tradebase-attachments'), 'private bucket');
select pg_temp.assert_true(not has_function_privilege('anon', 'app_private.can_access_attachment(text)', 'EXECUTE'), 'anonymous has no helper execute grant');
set local role authenticated;
select set_config('request.jwt.claim.sub','a2000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"a2000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
insert into storage_fixture values ('a',public.create_business('Storage A','PKR','b2000000-0000-0000-0000-000000000001'));
select public.set_business_member((select id from storage_fixture where label = 'a'),'a2000000-0000-0000-0000-000000000003','member');
insert into public.customers(id,business_id,name) select 'c2000000-0000-0000-0000-000000000001',id,'A customer' from storage_fixture where label = 'a';
select set_config('request.jwt.claim.sub','a2000000-0000-0000-0000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"a2000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
insert into storage_fixture values ('b',public.create_business('Storage B','PKR','b2000000-0000-0000-0000-000000000001'));
insert into public.customers(id,business_id,name) select 'c2000000-0000-0000-0000-000000000002',id,'B customer' from storage_fixture where label = 'b';
select set_config('request.jwt.claim.sub','a2000000-0000-0000-0000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"a2000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
-- Even an active member must reserve the exact immutable path before upload.
select pg_temp.expect_error($$insert into storage.objects(bucket_id,name) select 'tradebase-attachments',id::text || '/customers/c2000000-0000-0000-0000-000000000001/d2000000-0000-0000-0000-000000000001' from storage_fixture where label = 'a'$$,'42501');
insert into public.attachment_metadata(business_id,id,entity_type,entity_id,actor_user_id,name,mime_type,size_bytes,expected_sha256)
select id,'d2000000-0000-0000-0000-000000000001','customers','c2000000-0000-0000-0000-000000000001',auth.uid(),'synthetic.pdf','application/pdf',8,repeat('a',64)
from storage_fixture where label='a';
insert into storage.objects(bucket_id,name,metadata) select 'tradebase-attachments',id::text || '/customers/c2000000-0000-0000-0000-000000000001/d2000000-0000-0000-0000-000000000001','{"test":true,"size":8,"mimetype":"application/pdf"}' from storage_fixture where label = 'a';
select pg_temp.assert_true((select count(*) = 1 from storage.objects where bucket_id = 'tradebase-attachments'),'member upload/read');
select pg_temp.expect_error($$insert into storage.objects(bucket_id,name) select 'tradebase-attachments',id::text || '/customers/c2000000-0000-0000-0000-000000000001/d2000000-0000-0000-0000-000000000001' from storage_fixture where label = 'a'$$,'23505');
select pg_temp.expect_error($$insert into storage.objects(bucket_id,name) select 'tradebase-attachments',id::text || '/customers/c2000000-0000-0000-0000-000000000001/d2000000-0000-0000-0000-000000000002' from storage_fixture where label = 'b'$$,'42501');
select pg_temp.expect_error($$insert into storage.objects(bucket_id,name) select 'tradebase-attachments',id::text || '/customers/c2000000-0000-0000-0000-000000000002/d2000000-0000-0000-0000-000000000002' from storage_fixture where label = 'a'$$,'42501');
select pg_temp.expect_error($$insert into storage.objects(bucket_id,name) values ('tradebase-attachments','bad/path')$$,'42501');
select pg_temp.expect_error($$insert into storage.objects(bucket_id,name) select 'tradebase-attachments',id::text || '/invoices/c2000000-0000-0000-0000-000000000001/d2000000-0000-0000-0000-000000000002' from storage_fixture where label = 'a'$$,'42501');
select pg_temp.expect_error($$insert into storage.objects(bucket_id,name) select 'tradebase-attachments',id::text || '/customers/c2000000-0000-0000-0000-000000000001/d2000000-0000-0000-0000-000000000002/extra' from storage_fixture where label = 'a'$$,'42501');
select pg_temp.assert_true(not app_private.can_access_attachment(id::text || '/customers/c2000000-0000-0000-0000-000000000002/d2000000-0000-0000-0000-000000000002'),'foreign entity cannot be attached to own business') from storage_fixture where label='a';
select pg_temp.expect_error($$insert into public.attachment_metadata(business_id,id,entity_type,entity_id,actor_user_id,name,mime_type,size_bytes,expected_sha256)
 select id,'d2000000-0000-0000-0000-000000000002','customers','c2000000-0000-0000-0000-000000000002',auth.uid(),'synthetic.pdf','application/pdf',8,repeat('a',64) from storage_fixture where label='a'$$,'42501');
with changed as (update storage.objects set name = (select id::text || '/customers/c2000000-0000-0000-0000-000000000002/d2000000-0000-0000-0000-000000000002' from storage_fixture where label = 'b') where bucket_id = 'tradebase-attachments' returning id)
select pg_temp.assert_true((select count(*) = 0 from changed),'member cross-business rename denied');
with changed as (update storage.objects set metadata = '{"test":false}'::jsonb where bucket_id = 'tradebase-attachments' returning id)
select pg_temp.assert_true((select count(*) = 0 from changed),'member metadata mutation denied');
with changed as (update storage.objects set name = name || '/renamed' where bucket_id = 'tradebase-attachments' returning id)
select pg_temp.assert_true((select count(*) = 0 from changed),'member same-business rename denied');
with removed as (delete from storage.objects where bucket_id='tradebase-attachments' returning id)
select pg_temp.assert_true((select count(*)=0 from removed),'member deletion denied');
-- Reserve a second valid path while active, so the later revocation test cannot
-- pass merely because its upload lacked a reservation.
insert into public.attachment_metadata(business_id,id,entity_type,entity_id,actor_user_id,name,mime_type,size_bytes,expected_sha256)
select id,'d2000000-0000-0000-0000-000000000002','customers','c2000000-0000-0000-0000-000000000001',auth.uid(),'synthetic.pdf','application/pdf',8,repeat('a',64)
from storage_fixture where label='a';

-- Foreign users see no metadata and affect no rows.
select set_config('request.jwt.claim.sub','a2000000-0000-0000-0000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"a2000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select pg_temp.assert_true((select count(*) = 0 from storage.objects where bucket_id = 'tradebase-attachments'),'foreign read denied');
with changed as (update storage.objects set metadata = '{}'::jsonb where bucket_id = 'tradebase-attachments' returning id)
select pg_temp.assert_true((select count(*) = 0 from changed),'foreign update denied');
with removed as (delete from storage.objects where bucket_id = 'tradebase-attachments' returning id)
select pg_temp.assert_true((select count(*) = 0 from removed),'foreign delete denied');

select set_config('request.jwt.claim.sub','a2000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"a2000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select pg_temp.assert_true((select count(*) = 1 from storage.objects where metadata ->> 'test' = 'true' and bucket_id = 'tradebase-attachments'),'denied writes preserve original metadata');
select pg_temp.assert_true((select count(*)=1 from storage.objects where name=(select id::text || '/customers/c2000000-0000-0000-0000-000000000001/d2000000-0000-0000-0000-000000000001' from storage_fixture where label='a')),'denied writes preserve original immutable path');
select public.set_business_member((select id from storage_fixture where label = 'a'),'a2000000-0000-0000-0000-000000000003','member',false);
select set_config('request.jwt.claim.sub','a2000000-0000-0000-0000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"a2000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
select pg_temp.assert_true((select count(*) = 0 from storage.objects where bucket_id = 'tradebase-attachments'),'inactive member read denied');
select pg_temp.expect_error($$insert into storage.objects(bucket_id,name) select 'tradebase-attachments',id::text || '/customers/c2000000-0000-0000-0000-000000000001/d2000000-0000-0000-0000-000000000002' from storage_fixture where label = 'a'$$,'42501');
with changed as (update storage.objects set metadata = '{}'::jsonb where bucket_id = 'tradebase-attachments' returning id)
select pg_temp.assert_true((select count(*) = 0 from changed),'inactive update denied');
with removed as (delete from storage.objects where bucket_id = 'tradebase-attachments' returning id)
select pg_temp.assert_true((select count(*) = 0 from removed),'inactive delete denied');

-- Even an unrelated permissive policy cannot widen this private bucket.
reset role;
create policy storage_test_permissive on storage.objects for all to anon, authenticated using (true) with check (true);
set local role anon;
select set_config('request.jwt.claim.sub','',true);
select set_config('request.jwt.claims','{}',true);
select pg_temp.assert_true((select count(*) = 0 from storage.objects where bucket_id = 'tradebase-attachments'),'anonymous read denied despite permissive policy');
select pg_temp.expect_error($$insert into storage.objects(bucket_id,name) values ('tradebase-attachments','bad/path')$$,'42501');
with changed as (update storage.objects set metadata = '{}'::jsonb where bucket_id = 'tradebase-attachments' returning id)
select pg_temp.assert_true((select count(*) = 0 from changed),'anonymous update denied');
with removed as (delete from storage.objects where bucket_id = 'tradebase-attachments' returning id)
select pg_temp.assert_true((select count(*) = 0 from removed),'anonymous delete denied');
set local role authenticated;
select set_config('request.jwt.claim.sub','a2000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"a2000000-0000-0000-0000-000000000001","role":"authenticated","is_anonymous":true}',true);
select pg_temp.assert_true((select count(*) = 0 from storage.objects where bucket_id = 'tradebase-attachments'),'anonymous Auth denied despite permissive policy');
select set_config('request.jwt.claims','{"sub":"a2000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select pg_temp.expect_error($$insert into storage.objects(bucket_id,name) select 'tradebase-attachments',id::text || '/customers/c2000000-0000-0000-0000-000000000001/d2000000-0000-0000-0000-000000000002' from storage_fixture where label='a'$$,'42501');
with changed as (update storage.objects set metadata='{}' where bucket_id='tradebase-attachments' returning id)
select pg_temp.assert_true((select count(*)=0 from changed),'owner metadata mutation denied despite permissive policy');
with removed as (delete from storage.objects where bucket_id = 'tradebase-attachments' returning id)
select pg_temp.assert_true((select count(*) = 0 from removed),'active owner deletion denied despite permissive policy');
select pg_temp.expect_error($$insert into storage.objects(bucket_id,name) select 'tradebase-attachments',id::text || '/customers/c2000000-0000-0000-0000-000000000001/d2000000-0000-0000-0000-000000000003' from storage_fixture where label='a'$$,'42501');
select pg_temp.assert_true((select count(*)=1 from storage.objects where metadata->>'test'='true' and bucket_id='tradebase-attachments'),'immutable original survives all denied operations');
reset role;
set constraints all immediate;
rollback;
