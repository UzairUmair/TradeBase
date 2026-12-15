-- Native PostgreSQL acceptance only. All synthetic application/Auth rows roll back.
\set ON_ERROR_STOP on
begin;
create function pg_temp.assert_true(value boolean, message text default 'Device/feed assertion failed') returns void
language plpgsql as $$ begin if value is distinct from true then raise exception '%',message; end if; end $$;
create function pg_temp.expect_error(statement text, expected text) returns void language plpgsql as $$
begin
  begin execute statement;
  exception when others then
    if sqlstate=expected then return; end if;
    raise exception 'Expected %, got %: %',expected,sqlstate,sqlerrm;
  end;
  raise exception 'Expected failure %: %',expected,statement;
end $$;
create function pg_temp.sync_actor(actor uuid,sid uuid,anonymous boolean default false) returns void
language plpgsql as $$ begin
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform set_config('request.jwt.claim.role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated',
    'session_id',sid,'is_anonymous',anonymous)::text,true);
end $$;
create temp table sync_test_values(key text primary key,value jsonb not null);
grant select,insert,update on sync_test_values to authenticated;
insert into auth.users(id,email) values
  ('a1600000-0000-4000-8000-000000000001','sync-owner@example.invalid'),
  ('a1600000-0000-4000-8000-000000000002','sync-admin@example.invalid'),
  ('a1600000-0000-4000-8000-000000000003','sync-member@example.invalid'),
  ('a1600000-0000-4000-8000-000000000004','sync-outsider@example.invalid');
-- Harness-owned stand-in only. No application migration creates managed Auth tables.
create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users(id));
insert into auth.sessions(id,user_id) values
  ('e1600000-0000-4000-8000-000000000001','a1600000-0000-4000-8000-000000000001'),
  ('e1600000-0000-4000-8000-000000000002','a1600000-0000-4000-8000-000000000002'),
  ('e1600000-0000-4000-8000-000000000003','a1600000-0000-4000-8000-000000000003'),
  ('e1600000-0000-4000-8000-000000000004','a1600000-0000-4000-8000-000000000004'),
  ('e1600000-0000-4000-8000-000000000005','a1600000-0000-4000-8000-000000000001');
insert into app_private.firebase_identities(project_id,subject,user_id) values
  ('tradebase-5a52c','sync-owner','a1600000-0000-4000-8000-000000000001'),
  ('tradebase-5a52c','sync-admin','a1600000-0000-4000-8000-000000000002'),
  ('tradebase-5a52c','sync-member','a1600000-0000-4000-8000-000000000003');
insert into public.businesses(id,name,owner_user_id) values
  ('b1600000-0000-4000-8000-000000000001','Sync A','a1600000-0000-4000-8000-000000000001'),
  ('b1600000-0000-4000-8000-000000000002','Sync B','a1600000-0000-4000-8000-000000000004');
insert into public.business_members(business_id,user_id,role) values
  ('b1600000-0000-4000-8000-000000000001','a1600000-0000-4000-8000-000000000001','owner'),
  ('b1600000-0000-4000-8000-000000000001','a1600000-0000-4000-8000-000000000002','admin'),
  ('b1600000-0000-4000-8000-000000000001','a1600000-0000-4000-8000-000000000003','member'),
  ('b1600000-0000-4000-8000-000000000002','a1600000-0000-4000-8000-000000000004','owner');
set local role authenticated;
select pg_temp.sync_actor('a1600000-0000-4000-8000-000000000004','e1600000-0000-4000-8000-000000000004');
select pg_temp.expect_error($q$select public.register_sync_device('b1600000-0000-4000-8000-000000000002',gen_random_uuid(),'Unlinked')$q$,'42501');
select pg_temp.sync_actor('a1600000-0000-4000-8000-000000000001','e1600000-0000-4000-8000-000000000099');
select pg_temp.expect_error($q$select public.register_sync_device('b1600000-0000-4000-8000-000000000001',gen_random_uuid(),'Missing session')$q$,'42501');
select pg_temp.sync_actor('a1600000-0000-4000-8000-000000000001','e1600000-0000-4000-8000-000000000001',true);
select pg_temp.expect_error($q$select public.register_sync_device('b1600000-0000-4000-8000-000000000001',gen_random_uuid(),'Anonymous')$q$,'42501');
select pg_temp.sync_actor('a1600000-0000-4000-8000-000000000001','e1600000-0000-4000-8000-000000000001');
-- Legacy writes remain available before a business enrolls a device.
select public.post_command('b1600000-0000-4000-8000-000000000001',
  'c1600000-0000-4000-8000-000000000001','setup','{}');
insert into public.customers(id,business_id,name) values
  ('f1600000-0000-4000-8000-000000000001','b1600000-0000-4000-8000-000000000001','Before snapshot');
-- Existing attachment bytes remain readable after enrollment, while mutations
-- for the enrolled business are denied.
insert into public.attachment_metadata(business_id,id,entity_type,entity_id,actor_user_id,name,mime_type,size_bytes,expected_sha256)
  values('b1600000-0000-4000-8000-000000000001','f1600000-0000-4000-8000-000000000011',
    'customers','f1600000-0000-4000-8000-000000000001',auth.uid(),'Before enrollment','application/pdf',8,repeat('a',64));
insert into storage.objects(bucket_id,name,owner_id,metadata)
  values('tradebase-attachments',
    'b1600000-0000-4000-8000-000000000001/customers/f1600000-0000-4000-8000-000000000001/f1600000-0000-4000-8000-000000000011',
     auth.uid(),'{}');
-- A member can nominate a device, but cannot fence business writes or approve it.
select pg_temp.sync_actor('a1600000-0000-4000-8000-000000000003','e1600000-0000-4000-8000-000000000003');
insert into sync_test_values values('pendingMember',public.register_sync_device(
  'b1600000-0000-4000-8000-000000000001',gen_random_uuid(),'Pending member phone'));
select pg_temp.assert_true(app_private.sync_device_write_allowed('b1600000-0000-4000-8000-000000000001'),
  'Pending registration activated direct-write fence');
insert into sync_test_values values('pendingLegacyWrite',public.create_master(
  'b1600000-0000-4000-8000-000000000001','categories',gen_random_uuid(),
  '{"name":"Pending registration legacy write","kind":"customer"}'));
do $$ declare d uuid; frontier bigint; begin
  select (value->>'deviceId')::uuid,(value->>'frontier')::bigint into d,frontier from sync_test_values where key='pendingMember';
  perform pg_temp.expect_error(format('select public.approve_sync_device_transfer(%L,%L,0,%s)',
    'b1600000-0000-4000-8000-000000000001',d,frontier),'42501');
end $$;
select pg_temp.sync_actor('a1600000-0000-4000-8000-000000000001','e1600000-0000-4000-8000-000000000001');
insert into sync_test_values values
  ('device1',public.register_sync_device('b1600000-0000-4000-8000-000000000001','d1600000-0000-4000-8000-000000000001','Owner phone')),
  ('device2',public.register_sync_device('b1600000-0000-4000-8000-000000000001','d1600000-0000-4000-8000-000000000002','Replacement'));
select pg_temp.assert_true(not (value->>'active')::boolean and value->>'generation'='0','Registration self-granted activation')
  from sync_test_values where key='device1';
select pg_temp.assert_true(value=public.register_sync_device('b1600000-0000-4000-8000-000000000001','d1600000-0000-4000-8000-000000000001','Owner phone'),'Registration retry changed')
  from sync_test_values where key='device1';
select pg_temp.expect_error($q$select public.register_sync_device('b1600000-0000-4000-8000-000000000001','d1600000-0000-4000-8000-000000000001','Different label')$q$,'22023');
select pg_temp.expect_error($q$select * from app_private.sync_devices$q$,'42501');
select pg_temp.expect_error($q$select * from app_private.sync_changes$q$,'42501');
select pg_temp.expect_error($q$select app_private.assert_sync_device('b1600000-0000-4000-8000-000000000001',gen_random_uuid(),1)$q$,'42501');
do $$ declare b uuid:='b1600000-0000-4000-8000-000000000001'; d uuid; frontier bigint; r jsonb; begin
  select (value->>'deviceId')::uuid,(value->>'frontier')::bigint into d,frontier from sync_test_values where key='device1';
  perform pg_temp.expect_error(format('select public.read_sync_feed(%L,%L,1)',b,d),'42501');
  r:=public.approve_sync_device_transfer(b,d,0,frontier);
  perform pg_temp.assert_true(r->>'generation'='1' and (r->>'active')::boolean,'Owner initial activation failed');
  insert into sync_test_values values('activation',r);
end $$;
-- After owner approval, legacy RPCs and direct table writes are fenced.
select pg_temp.expect_error($q$select public.post_command('b1600000-0000-4000-8000-000000000001',
  gen_random_uuid(),'setup','{}')$q$,'42501');
select pg_temp.expect_error($q$insert into public.customers(id,business_id,name) values
  (gen_random_uuid(),'b1600000-0000-4000-8000-000000000001','Legacy bypass')$q$,'42501');
select pg_temp.expect_error($q$select public.set_business_archived('b1600000-0000-4000-8000-000000000001',true,1,'legacy archive')$q$,'42501');
select pg_temp.expect_error($q$select public.set_business_member('b1600000-0000-4000-8000-000000000001',
  'a1600000-0000-4000-8000-000000000002','admin',false)$q$,'42501');
select pg_temp.expect_error($q$select public.transfer_business_ownership('b1600000-0000-4000-8000-000000000001',
  'a1600000-0000-4000-8000-000000000002')$q$,'42501');
select pg_temp.assert_true((select active and role='admin' from public.business_members where business_id='b1600000-0000-4000-8000-000000000001'
  and user_id='a1600000-0000-4000-8000-000000000002'),'Denied member-management RPC changed membership');
select pg_temp.assert_true((select owner_user_id='a1600000-0000-4000-8000-000000000001' from public.businesses
  where id='b1600000-0000-4000-8000-000000000001'),'Denied ownership RPC changed primary owner');
select pg_temp.expect_error($q$insert into storage.objects(bucket_id,name,owner_id,metadata) values
  ('tradebase-attachments','b1600000-0000-4000-8000-000000000001/customers/00000000-0000-0000-0000-000000000001/00000000-0000-0000-0000-000000000002',auth.uid(),'{"size":"8","mimetype":"application/pdf"}')$q$,'42501');
select pg_temp.expect_error($q$insert into public.attachment_metadata(business_id,id,entity_type,entity_id,actor_user_id,name,mime_type,size_bytes,expected_sha256)
  values('b1600000-0000-4000-8000-000000000001',gen_random_uuid(),'businesses','b1600000-0000-4000-8000-000000000001',auth.uid(),'Legacy attachment','application/pdf',8,repeat('a',64))$q$,'42501');
select pg_temp.assert_true((select count(*)=1 from storage.objects where bucket_id='tradebase-attachments'
  and name='b1600000-0000-4000-8000-000000000001/customers/f1600000-0000-4000-8000-000000000001/f1600000-0000-4000-8000-000000000011'),'Enrolled attachment read was fenced');
with changed as (update storage.objects set metadata='{"changed":true}' where bucket_id='tradebase-attachments' returning id)
select pg_temp.assert_true((select count(*)=0 from changed),'Enrolled attachment update was not fenced');
with removed as (delete from storage.objects where bucket_id='tradebase-attachments' returning id)
select pg_temp.assert_true((select count(*)=0 from removed),'Enrolled attachment delete was not fenced');
do $$ declare b uuid:='b1600000-0000-4000-8000-000000000001'; d uuid; s jsonb; page jsonb; r jsonb; begin
  select (value->>'deviceId')::uuid into d from sync_test_values where key='device1';
  s:=public.begin_sync_snapshot(b,d,1,'c1600000-0000-4000-8000-000000000002');
  perform pg_temp.assert_true(s=public.begin_sync_snapshot(b,d,1,'c1600000-0000-4000-8000-000000000002'),'Snapshot creation retry changed');
  perform pg_temp.assert_true(s->>'schemaVersion'='1' and (s->>'rowCount')::bigint>3,'Missing snapshot schema/baseline');
  perform pg_temp.assert_true(not (s->'tables' ?| array['operations','financial_audit','master_audit','financial_drafts']),'Unsafe allowlist');
  insert into sync_test_values values('snapshot',s);
  r:=public.sync_snapshot(b,d,1,'c1600000-0000-4000-8000-000000000002',(s->>'snapshotId')::uuid,'0',1);
  perform pg_temp.assert_true(r->>'accountId'=auth.uid()::text and r->>'deviceGeneration'='1'
    and r->>'fromCursor'='0' and r->>'nextCursor'='1' and jsonb_array_length(r->'changes')=1,'Snapshot facade contract mismatch');
  perform pg_temp.expect_error(format('select public.sync_snapshot(%L,%L,1,%L,%L)',b,d,
    'c1600000-0000-4000-8000-000000000002',gen_random_uuid()),'42501');
  -- Reading the final page first is allowed, but cannot certify skipped rows.
  page:=public.read_sync_snapshot(b,d,1,(s->>'snapshotId')::uuid,(s->>'rowCount')::bigint-1,1);
  perform pg_temp.expect_error(format('select public.acknowledge_sync_frontier(%L,%L,1,%s)',b,d,s->>'frontier'),'22023');
  r:=public.read_sync_feed(b,d,1,(s->>'frontier')::bigint,10,(s->>'frontier')::bigint);
  perform pg_temp.expect_error(format('select public.acknowledge_sync_frontier(%L,%L,1,%s)',b,d,s->>'frontier'),'22023');
  page:=public.read_sync_snapshot(b,d,1,(s->>'snapshotId')::uuid,0,1);
  insert into sync_test_values values('snapshotFirstPage',page);
end $$;
select pg_temp.expect_error($q$select public.update_master('b1600000-0000-4000-8000-000000000001','customers',
  'f1600000-0000-4000-8000-000000000001',1,'{"name":"After snapshot"}')$q$,'42501');
-- The same financial engine remains available inside the device-checked command RPC.
do $$ declare b uuid:='b1600000-0000-4000-8000-000000000001'; d uuid; op uuid:=gen_random_uuid();
  local_id uuid:=gen_random_uuid(); env jsonb; r jsonb; begin
  select (value->>'deviceId')::uuid into d from sync_test_values where key='device1';
  env:=jsonb_build_object('schemaVersion',1,'accountId',auth.uid(),'businessId',b,'operationId',op,
    'localCommandType','customer.create','payloadHash',repeat('a',64),'deviceId',d,'deviceGeneration',1,
    'bindings',jsonb_build_array(jsonb_build_object('role','entity','entityType','customer','localId',local_id)));
  r:=public.sync_post_command(b,op,'customer_create','{"name":"After snapshot","code":"CUS-SYNC"}',env);
  perform pg_temp.assert_true(r->>'operationId'=op::text,'Versioned customer command did not return receipt');
end $$;
do $$ declare b uuid:='b1600000-0000-4000-8000-000000000001'; d uuid; s jsonb; page jsonb; cursor_id bigint:=0; combined jsonb:='[]'; r jsonb; begin
  select (value->>'deviceId')::uuid into d from sync_test_values where key='device1';
  select value into s from sync_test_values where key='snapshot';
  select value into page from sync_test_values where key='snapshotFirstPage';
  perform pg_temp.assert_true(page=public.read_sync_snapshot(b,d,1,(s->>'snapshotId')::uuid,0,1),'Snapshot page retry changed after writes');
  loop
    page:=public.read_sync_snapshot(b,d,1,(s->>'snapshotId')::uuid,cursor_id,3);
    combined:=combined||(page->'records'); cursor_id:=(page->>'nextOrdinal')::bigint;
    exit when not (page->>'hasMore')::boolean;
  end loop;
  perform pg_temp.assert_true(jsonb_array_length(combined)=(s->>'rowCount')::bigint,'Snapshot omitted or duplicated rows');
  perform pg_temp.assert_true(exists(select 1 from jsonb_array_elements(combined) x
    where x->>'table'='customers' and x#>>'{row,name}'='Before snapshot'),'Snapshot changed with live rows');
  perform public.acknowledge_sync_frontier(b,d,1,(s->>'frontier')::bigint);
  -- Snapshot frontier + incremental feed reconstructs the later source row.
  r:=public.read_sync_feed(b,d,1,(s->>'frontier')::bigint,1);
  insert into sync_test_values values('feedFirstPage',r);
  perform pg_temp.assert_true(r->>'schemaVersion'='1' and jsonb_array_length(r->'records')=1,'Feed page contract failed');
  page:=public.sync_changes(b,d,1,s->>'frontier',1,r->>'untilRevision');
  perform pg_temp.assert_true(page->>'accountId'=auth.uid()::text and page->>'deviceGeneration'='1'
    and page->>'fromCursor'=s->>'frontier' and page->>'nextCursor'=r->>'nextRevision'
    and page#>>'{changes,0,revision}'=r#>>'{records,0,revision}','Feed facade contract mismatch');
  perform pg_temp.expect_error(format('select public.sync_changes(%L,%L,1,%L)',b,d,'01'),'22023');
  perform pg_temp.expect_error(format('select public.release_sync_device(%L,%L,1,%s)',b,d,s->>'frontier'),'55000');
  perform pg_temp.expect_error(format('select public.read_sync_feed(%L,%L,1,-1)',b,d),'22023');
  perform pg_temp.expect_error(format('select public.read_sync_feed(%L,%L,1,0,1001)',b,d),'22023');
end $$;
-- A later commit cannot change a pinned feed boundary, including empty retries.
do $$ declare b uuid:='b1600000-0000-4000-8000-000000000001'; d uuid; op uuid:=gen_random_uuid();
  local_id uuid:=gen_random_uuid(); env jsonb; begin
  select (value->>'deviceId')::uuid into d from sync_test_values where key='device1';
  env:=jsonb_build_object('schemaVersion',1,'accountId',auth.uid(),'businessId',b,'operationId',op,
    'localCommandType','supplier.create','payloadHash',repeat('b',64),'deviceId',d,'deviceGeneration',1,
    'bindings',jsonb_build_array(jsonb_build_object('role','entity','entityType','supplier','localId',local_id)));
  perform public.sync_post_command(b,op,'supplier_create','{"name":"Later supplier","code":"SUP-LATER"}',env);
end $$;
do $$ declare b uuid:='b1600000-0000-4000-8000-000000000001'; d uuid; first_page jsonb; page jsonb; begin
  select (value->>'deviceId')::uuid into d from sync_test_values where key='device1';
  select value into first_page from sync_test_values where key='feedFirstPage';
  page:=public.read_sync_feed(b,d,1,(first_page->>'afterRevision')::bigint,1,(first_page->>'untilRevision')::bigint);
  perform pg_temp.assert_true(first_page=page,'Pinned feed retry changed');
  page:=public.read_sync_feed(b,d,1,(first_page->>'nextRevision')::bigint,100,(first_page->>'untilRevision')::bigint);
  perform pg_temp.assert_true(not (page->>'hasMore')::boolean,'Pinned page did not terminate');
  perform pg_temp.assert_true(exists(select 1 from jsonb_array_elements((first_page->'records')||(page->'records')) x
    where x#>>'{row,name}'='After snapshot'),'Incremental feed did not capture full updated row');
  perform pg_temp.assert_true(not exists(select 1 from jsonb_array_elements(page->'records') x
    where x->>'table'='suppliers'),'Pinned boundary advanced');
end $$;
reset role;
-- Composite keys, physical delete tombstones, and aborted changes are captured
-- transactionally. Privileged fixture deletion exercises a real source trigger.
select pg_temp.assert_true(not exists(select 1 from app_private.sync_command_context
  where transaction_id=pg_current_xact_id() and backend_pid=pg_backend_pid()
    and business_id='b1600000-0000-4000-8000-000000000001'),
  'Versioned command context survived RPC return');
insert into app_private.sync_command_context(transaction_id,backend_pid,business_id,actor_user_id,operation_id)
 values(pg_current_xact_id(),pg_backend_pid(),'b1600000-0000-4000-8000-000000000001',
   'a1600000-0000-4000-8000-000000000001',gen_random_uuid());
insert into public.ledger_accounts(business_id,key) values('b1600000-0000-4000-8000-000000000001','other_income');
delete from public.ledger_accounts where business_id='b1600000-0000-4000-8000-000000000001' and key='other_income';
do $$ declare before_revision bigint; after_revision bigint; begin
  select latest_revision into before_revision from app_private.business_sync_state where business_id='b1600000-0000-4000-8000-000000000001';
  begin
    insert into public.customers(id,business_id,name) values('f1600000-0000-4000-8000-000000000003','b1600000-0000-4000-8000-000000000001','Must roll back');
    raise exception 'Abort fixture' using errcode='ZX001';
  exception when sqlstate 'ZX001' then null; end;
  select latest_revision into after_revision from app_private.business_sync_state where business_id='b1600000-0000-4000-8000-000000000001';
  perform pg_temp.assert_true(before_revision=after_revision,'Rollback consumed a revision');
  perform pg_temp.assert_true(not exists(select 1 from app_private.sync_current_rows where row_data->>'name'='Must roll back'),'Rollback leaked a current row');
  perform pg_temp.assert_true(exists(select 1 from app_private.sync_changes where business_id='b1600000-0000-4000-8000-000000000001'
    and table_name='ledger_accounts' and deleted and row_data is null
    and record_key='{"business_id":"b1600000-0000-4000-8000-000000000001","key":"other_income"}'),'Missing composite-key tombstone');
  perform pg_temp.assert_true(not exists(select 1 from app_private.sync_current_rows where business_id='b1600000-0000-4000-8000-000000000001'
    and table_name='ledger_accounts' and record_key->>'key'='other_income'),'Deleted row remained in snapshot source');
  perform pg_temp.assert_true((select count(*)=max(revision) and min(revision)=1 from app_private.sync_changes
    where business_id='b1600000-0000-4000-8000-000000000001'),'Revision history is not contiguous');
  perform pg_temp.assert_true(not exists(select 1 from app_private.sync_changes where table_name in
    ('operations','financial_audit','financial_drafts','master_audit')),'Unsafe command data captured');
  perform pg_temp.assert_true(not has_function_privilege('anon','app_private.has_sync_command_context(uuid)','EXECUTE')
    and not has_function_privilege('service_role','app_private.has_sync_command_context(uuid)','EXECUTE')
    and not has_function_privilege('service_role','app_private.sync_device_write_allowed(uuid)','EXECUTE')
    and not has_function_privilege('service_role','app_private.sync_attachment_write_allowed(text)','EXECUTE'),
    'Private write-fence helper is exposed');
  perform pg_temp.assert_true(not exists(select 1 from pg_policies where schemaname='storage'
    and tablename='objects' and policyname like 'sync_device_attachment_%' and cmd='SELECT'),
    'Storage write fence unexpectedly restricts reads');
end $$;
delete from app_private.sync_command_context where transaction_id=pg_current_xact_id()
 and backend_pid=pg_backend_pid() and business_id='b1600000-0000-4000-8000-000000000001';
set local role authenticated;
select pg_temp.sync_actor('a1600000-0000-4000-8000-000000000002','e1600000-0000-4000-8000-000000000002');
insert into sync_test_values values('adminDevice',public.register_sync_device('b1600000-0000-4000-8000-000000000001',gen_random_uuid(),'Admin phone'));
do $$ declare b uuid:='b1600000-0000-4000-8000-000000000001'; d uuid; target uuid; begin
  select (value->>'deviceId')::uuid into d from sync_test_values where key='device1';
  select (value->>'deviceId')::uuid into target from sync_test_values where key='adminDevice';
  perform pg_temp.expect_error(format('select public.read_sync_feed(%L,%L,1)',b,d),'42501');
  perform pg_temp.expect_error(format('select public.approve_sync_device_transfer(%L,%L,1,0)',b,target),'42501');
end $$;
select pg_temp.sync_actor('a1600000-0000-4000-8000-000000000001','e1600000-0000-4000-8000-000000000005');
select pg_temp.expect_error($q$select public.register_sync_device('b1600000-0000-4000-8000-000000000001','d1600000-0000-4000-8000-000000000001','Owner phone')$q$,'22023');
do $$ declare d uuid; begin
  select (value->>'deviceId')::uuid into d from sync_test_values where key='device1';
  perform pg_temp.expect_error(format('select public.read_sync_feed(%L,%L,1)','b1600000-0000-4000-8000-000000000001',d),'42501');
end $$;
select pg_temp.sync_actor('a1600000-0000-4000-8000-000000000001','e1600000-0000-4000-8000-000000000001');
do $$ declare b uuid:='b1600000-0000-4000-8000-000000000001'; d uuid; target uuid; state jsonb; page jsonb; s jsonb; cursor_id bigint:=0; frontier bigint; begin
  select (value->>'deviceId')::uuid into d from sync_test_values where key='device1';
  select (value->>'deviceId')::uuid into target from sync_test_values where key='device2';
  state:=public.sync_device_state(b,d); frontier:=(state->>'frontier')::bigint;
  perform pg_temp.expect_error(format('select public.approve_sync_device_transfer(%L,%L,1,%s)',b,target,frontier),'55000');
  perform pg_temp.expect_error(format('select public.read_sync_feed(%L,%L,2)',b,d),'42501');
  perform pg_temp.expect_error(format('select public.read_sync_feed(%L,%L,1)','b1600000-0000-4000-8000-000000000002',d),'42501');
  loop
    page:=public.read_sync_feed(b,d,1,cursor_id,2,frontier);
    perform pg_temp.assert_true(not exists(select 1 from jsonb_array_elements(page->'records') x
      where x#>>'{row,business_id}'='b1600000-0000-4000-8000-000000000002'),'Cross-business feed leak');
    cursor_id:=(page->>'nextRevision')::bigint; exit when not (page->>'hasMore')::boolean;
  end loop;
  perform public.acknowledge_sync_frontier(b,d,1,frontier);
  perform public.release_sync_device(b,d,1,frontier);
  perform pg_temp.expect_error(format('select public.post_command(%L,gen_random_uuid(),%L,%L)',b,'setup','{}'),'42501');
  perform pg_temp.expect_error(format('insert into public.customers(id,business_id,name) values(%L,%L,%L)',
    gen_random_uuid(),b,'Legacy after release'),'42501');
  state:=public.transfer_sync_device(b,target,1,frontier);
  perform pg_temp.assert_true(state->>'generation'='2','Transfer did not advance generation');
  perform pg_temp.expect_error(format('select public.create_master(%L,%L,%L,%L::jsonb)',b,'categories',
    gen_random_uuid(),'{"name":"Transferred legacy master"}'),'42501');
  perform pg_temp.expect_error(format('insert into public.customers(id,business_id,name) values(%L,%L,%L)',
    gen_random_uuid(),b,'Legacy after transfer'),'42501');
  perform pg_temp.expect_error(format('select public.read_sync_feed(%L,%L,1)',b,d),'42501');
  select value into s from sync_test_values where key='snapshot';
  perform pg_temp.expect_error(format('select public.read_sync_snapshot(%L,%L,2,%L)',b,target,s->>'snapshotId'),'42501');
  perform pg_temp.expect_error(format('select public.approve_sync_device_transfer(%L,%L,1,%s)',b,d,frontier),'40001');
  perform pg_temp.expect_error(format('select public.approve_sync_device_transfer(%L,%L,2,%s,%L)',b,d,frontier,'yes'),'22023');
  state:=public.approve_sync_device_transfer(b,d,2,frontier,'CONFIRM LOST DEVICE '||target::text||' GENERATION 2');
  perform pg_temp.assert_true(state->>'generation'='3','Explicit lost-device recovery failed');
  perform pg_temp.expect_error(format('select public.read_sync_feed(%L,%L,2)',b,target),'42501');
end $$;
reset role;
-- The hook is private; use the migration owner to verify the released write fence.
do $$ declare b uuid:='b1600000-0000-4000-8000-000000000001'; d uuid; frontier bigint; begin
  select (value->>'deviceId')::uuid into d from sync_test_values where key='device1';
  perform app_private.assert_sync_device(b,d,3);
  select latest_revision into frontier from app_private.business_sync_state where business_id=b;
  update app_private.sync_devices set delivered_revision=frontier,acknowledged_revision=frontier where business_id=b and id=d;
  perform public.release_sync_device(b,d,3,frontier);
  perform pg_temp.expect_error(format('select app_private.assert_sync_device(%L,%L,3)',b,d),'42501');
end $$;
-- Membership and Firebase/session revocation are checked on every page.
update public.business_members set active=false where business_id='b1600000-0000-4000-8000-000000000001'
  and user_id='a1600000-0000-4000-8000-000000000002';
set local role authenticated;
select pg_temp.sync_actor('a1600000-0000-4000-8000-000000000002','e1600000-0000-4000-8000-000000000002');
select pg_temp.expect_error($q$select public.register_sync_device('b1600000-0000-4000-8000-000000000001',gen_random_uuid(),'Inactive')$q$,'42501');
reset role;
select pg_temp.sync_actor('a1600000-0000-4000-8000-000000000001','e1600000-0000-4000-8000-000000000001');
update app_private.firebase_identities set revoked_at=clock_timestamp() where subject='sync-owner';
insert into app_private.firebase_revocations(project_id,subject,user_id)
  values('tradebase-5a52c','sync-owner','a1600000-0000-4000-8000-000000000001') on conflict do nothing;
set local role authenticated;
do $$ declare d uuid; begin
  select (value->>'deviceId')::uuid into d from sync_test_values where key='device1';
  perform pg_temp.expect_error(format('select public.read_sync_feed(%L,%L,3)','b1600000-0000-4000-8000-000000000001',d),'42501');
end $$;
reset role;
update app_private.firebase_identities set revoked_at=null where subject='sync-owner';
delete from app_private.firebase_revocations where subject='sync-owner';
delete from auth.sessions where id='e1600000-0000-4000-8000-000000000001';
set local role authenticated;
do $$ declare d uuid; begin
  select (value->>'deviceId')::uuid into d from sync_test_values where key='device1';
  perform pg_temp.expect_error(format('select public.read_sync_feed(%L,%L,3)','b1600000-0000-4000-8000-000000000001',d),'42501');
end $$;
set local role anon;
select pg_temp.expect_error($q$select public.register_sync_device('b1600000-0000-4000-8000-000000000001',gen_random_uuid(),'Anon')$q$,'42501');
reset role;
-- Catalog proof: capture is allowlisted, private storage is inaccessible, and
-- the revision counter uses transactional state instead of an unsafe sequence.
do $$ declare f record; t record; begin
  for t in select * from app_private.sync_feed_tables loop
    perform pg_temp.assert_true(exists(select 1 from pg_trigger where tgrelid=('public.'||t.table_name)::regclass
      and tgname='sync_capture' and tgenabled='O'),'Missing enabled capture trigger');
  end loop;
  for t in select c.oid,c.relname,c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='app_private' and (c.relname like 'sync_%' or c.relname='business_sync_state') and c.relkind='r' loop
    perform pg_temp.assert_true(t.relrowsecurity and not has_table_privilege('authenticated',t.oid,'SELECT,INSERT,UPDATE,DELETE')
      and not has_table_privilege('service_role',t.oid,'SELECT,INSERT,UPDATE,DELETE'),'Unsafe sync table grants');
  end loop;
  for f in select p.oid,p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='app_private' and (p.proname like '%sync%' or p.proname='require_sync_session')
      and p.proname not in ('has_sync_command_context','sync_device_write_allowed','sync_attachment_write_allowed') loop
    perform pg_temp.assert_true(not has_function_privilege('authenticated',f.oid,'EXECUTE')
      and not has_function_privilege('anon',f.oid,'EXECUTE'),'Private sync helper exposed');
  end loop;
  perform pg_temp.assert_true(not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='app_private' and c.relkind='S' and c.relname like '%sync%'),'Sync revision uses a sequence');
end $$;
set constraints all immediate;
select 'PASS: device authorization, generation fencing, transfer, committed feed, snapshot, rollback and revocation' as acceptance;
rollback;
