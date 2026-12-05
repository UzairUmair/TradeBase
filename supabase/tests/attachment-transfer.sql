-- Native PostgreSQL role/RLS coverage only. Synthetic storage.objects rows do NOT prove HTTP byte transfer.
begin;
create or replace function pg_temp.assert_true(value boolean,message text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception 'ASSERT: %',message; end if; end $$;
create or replace function pg_temp.expect_error(statement text,expected text) returns void language plpgsql as $$
begin
  begin execute statement; exception when others then
    if sqlstate=expected then return; end if;
    raise exception 'Expected %, got %: %',expected,sqlstate,sqlerrm;
  end;
  raise exception 'Expected error %',expected;
end $$;
insert into auth.users(id,email) values
 ('a7000000-0000-0000-0000-000000000001','attachment-owner@example.invalid'),
 ('a7000000-0000-0000-0000-000000000002','attachment-foreign@example.invalid'),
 ('a7000000-0000-0000-0000-000000000003','attachment-member@example.invalid');
create temporary table attachment_fixture(label text primary key,id uuid not null);
grant select,insert on attachment_fixture to authenticated;
select pg_temp.assert_true(not has_function_privilege('anon','public.finalize_attachment(uuid,uuid)','EXECUTE'),'anon cannot finalize');
select pg_temp.assert_true(not has_function_privilege('anon','app_private.can_upload_attachment(text)','EXECUTE'),'upload helper not public');
select pg_temp.assert_true(not has_function_privilege('anon','public.archive_attachment(uuid,uuid)','EXECUTE'),'archive RPC not public');
select pg_temp.assert_true(not has_table_privilege('authenticated','public.attachment_metadata','UPDATE'),'no direct verification claims');
select pg_temp.assert_true((select file_size_limit=10485760 and public=false from storage.buckets where id='tradebase-attachments'),'private size-limited bucket');
set local role authenticated;
select set_config('request.jwt.claim.sub','a7000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"a7000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
insert into attachment_fixture values('a',public.create_business('Attachment A','PKR','b7000000-0000-0000-0000-000000000001'));
select public.set_business_member((select id from attachment_fixture where label='a'),'a7000000-0000-0000-0000-000000000003','member');
select set_config('request.jwt.claim.sub','a7000000-0000-0000-0000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"a7000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
insert into attachment_fixture values('b',public.create_business('Attachment B','PKR','b7000000-0000-0000-0000-000000000002'));
-- Privileged synthetic financial source fixtures; these are not command/HTTP acceptance tests.
reset role;
insert into public.operations(business_id,id,command,payload,actor_user_id)
 select id,'e7000000-0000-0000-0000-000000000001','expense','{}','a7000000-0000-0000-0000-000000000001' from attachment_fixture;
insert into public.financial_documents(business_id,id,operation_id,kind,transaction_date,total_minor)
 select id,case label when 'a' then 'f7000000-0000-0000-0000-000000000001'::uuid else 'f7000000-0000-0000-0000-000000000002'::uuid end,
 'e7000000-0000-0000-0000-000000000001','expense','2026-12-04',1 from attachment_fixture;
insert into public.payments(business_id,id,operation_id,kind,party_type,party_id,transaction_date,amount_minor)
 select id,case label when 'a' then 'f7000000-0000-0000-0000-000000000003'::uuid else 'f7000000-0000-0000-0000-000000000004'::uuid end,
 'e7000000-0000-0000-0000-000000000001','receipt','customer','c7000000-0000-0000-0000-000000000001','2026-12-04',1 from attachment_fixture;
set local role authenticated;
select set_config('request.jwt.claim.sub','a7000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"a7000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
select pg_temp.assert_true(app_private.can_access_attachment(id||'/financial_documents/f7000000-0000-0000-0000-000000000001/d7000000-0000-0000-0000-000000000001'),'financial document path allowed') from attachment_fixture where label='a';
select pg_temp.assert_true(not app_private.can_access_attachment(id||'/financial_documents/f7000000-0000-0000-0000-000000000002/d7000000-0000-0000-0000-000000000001'),'foreign financial source denied') from attachment_fixture where label='a';
select pg_temp.assert_true(app_private.can_access_attachment(id||'/payments/f7000000-0000-0000-0000-000000000003/d7000000-0000-0000-0000-000000000001'),'payment path allowed') from attachment_fixture where label='a';
select pg_temp.assert_true(not app_private.can_access_attachment(id||'/payments/f7000000-0000-0000-0000-000000000004/d7000000-0000-0000-0000-000000000001'),'foreign payment source denied') from attachment_fixture where label='a';
insert into public.attachment_metadata(business_id,id,entity_type,entity_id,actor_user_id,name,mime_type,size_bytes,expected_sha256)
 select id,'d7000000-0000-0000-0000-000000000001','businesses',id,auth.uid(),'synthetic.pdf','application/pdf',8,repeat('a',64)
 from attachment_fixture where label='a';
select pg_temp.expect_error($q$insert into public.attachment_metadata(business_id,id,entity_type,entity_id,actor_user_id,name,mime_type,size_bytes,expected_sha256,status)
 select id,'d7000000-0000-0000-0000-000000000002','businesses',id,auth.uid(),'synthetic.pdf','application/pdf',8,repeat('a',64),'client_verified'
 from attachment_fixture where label='a'$q$,'42501');
select pg_temp.expect_error($q$insert into public.attachment_metadata(business_id,id,entity_type,entity_id,actor_user_id,name,mime_type,size_bytes,expected_sha256)
 select a.id,'d7000000-0000-0000-0000-000000000002','businesses',b.id,auth.uid(),'synthetic.pdf','application/pdf',8,repeat('a',64)
 from attachment_fixture a cross join attachment_fixture b where a.label='a' and b.label='b'$q$,'42501');
select pg_temp.expect_error($q$insert into storage.objects(bucket_id,name)
 select 'tradebase-attachments',id||'/businesses/'||id||'/d7000000-0000-0000-0000-000000000002' from attachment_fixture where label='a'$q$,'42501');
-- SQL cannot finalize an object that is missing or has mismatched Storage metadata.
select pg_temp.expect_error($q$select public.finalize_attachment((select id from attachment_fixture where label='a'),'d7000000-0000-0000-0000-000000000001')$q$,'23514');
insert into storage.objects(bucket_id,name,metadata)
 select 'tradebase-attachments',object_path,'{"size":9,"mimetype":"application/pdf"}' from public.attachment_metadata;
select pg_temp.expect_error($q$select public.finalize_attachment((select id from attachment_fixture where label='a'),'d7000000-0000-0000-0000-000000000001')$q$,'23514');
-- The harness substitutes service-owned metadata. No authenticated direct update can forge it.
with changed as(update storage.objects set metadata='{"size":8,"mimetype":"application/pdf"}' returning id)
 select pg_temp.assert_true((select count(*)=0 from changed),'client cannot modify object metadata');
reset role;
update storage.objects set metadata='{"size":8,"mimetype":"application/pdf"}'
 where name like '%/d7000000-0000-0000-0000-000000000001';
set local role authenticated;
select public.finalize_attachment((select id from attachment_fixture where label='a'),'d7000000-0000-0000-0000-000000000001');
select public.finalize_attachment((select id from attachment_fixture where label='a'),'d7000000-0000-0000-0000-000000000001');
select pg_temp.assert_true((select status='client_verified' and expected_sha256=repeat('a',64) from public.attachment_metadata),'finalized status is client assertion, not server hash proof');
-- Unrelated permissive policies cannot bypass immutable storage guards.
reset role;
create policy attachment_test_permissive on storage.objects for all to authenticated using(true) with check(true);
set local role authenticated;
with changed as(update storage.objects set name=name||'/renamed' returning id)
 select pg_temp.assert_true((select count(*)=0 from changed),'immutable object path');
with removed as(delete from storage.objects returning id)
 select pg_temp.assert_true((select count(*)=0 from removed),'retained historical bytes');
select set_config('request.jwt.claim.sub','a7000000-0000-0000-0000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"a7000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
select pg_temp.assert_true((select count(*)=0 from public.attachment_metadata),'foreign metadata hidden');
select pg_temp.assert_true((select count(*)=0 from storage.objects),'foreign objects hidden despite permissive policy');
select pg_temp.expect_error($q$select public.finalize_attachment((select id from attachment_fixture where label='a'),'d7000000-0000-0000-0000-000000000001')$q$,'42501');
select set_config('request.jwt.claim.sub','a7000000-0000-0000-0000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"a7000000-0000-0000-0000-000000000003","role":"authenticated"}',true);
select pg_temp.assert_true((select count(*)=1 from public.attachment_metadata),'active member historical read');
select pg_temp.expect_error($q$select public.finalize_attachment((select id from attachment_fixture where label='a'),'d7000000-0000-0000-0000-000000000001')$q$,'42501');
select set_config('request.jwt.claim.sub','a7000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"a7000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
-- Reserve a second pending path before business archive, then prove archive prevents its upload.
insert into public.attachment_metadata(business_id,id,entity_type,entity_id,actor_user_id,name,mime_type,size_bytes,expected_sha256)
 select id,'d7000000-0000-0000-0000-000000000002','businesses',id,auth.uid(),'synthetic.pdf','application/pdf',8,repeat('a',64)
 from attachment_fixture where label='a';
select public.archive_attachment((select id from attachment_fixture where label='a'),'d7000000-0000-0000-0000-000000000001');
select public.archive_attachment((select id from attachment_fixture where label='a'),'d7000000-0000-0000-0000-000000000001');
select pg_temp.expect_error($q$select public.finalize_attachment((select id from attachment_fixture where label='a'),'d7000000-0000-0000-0000-000000000001')$q$,'55000');
select public.set_business_archived((select id from attachment_fixture where label='a'),true,1,'synthetic archive');
select pg_temp.assert_true((select count(*)=1 from storage.objects),'archived business retains historical SELECT');
select pg_temp.expect_error($q$insert into storage.objects(bucket_id,name)
 select 'tradebase-attachments',object_path from public.attachment_metadata where id='d7000000-0000-0000-0000-000000000002'$q$,'55000');
select pg_temp.expect_error($q$insert into public.attachment_metadata(business_id,id,entity_type,entity_id,actor_user_id,name,mime_type,size_bytes,expected_sha256)
 select id,'d7000000-0000-0000-0000-000000000003','businesses',id,auth.uid(),'synthetic.pdf','application/pdf',8,repeat('a',64)
 from attachment_fixture where label='a'$q$,'55000');
reset role;
set constraints all immediate;
rollback;
