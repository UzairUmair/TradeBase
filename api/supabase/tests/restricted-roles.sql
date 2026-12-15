-- Native PG role/RLS fixture, after 001..008 and 010 (009 may also be present).
-- This deliberately bypasses only the role CHECK in a rollback transaction to
-- prove that a future privileged insertion cannot accidentally expose data.
begin;
do $$ begin
 if current_database() not like 'tradebase_test_%' then raise exception 'Disposable native harness only'; end if;
 if to_regprocedure('public.resolve_private_attachment_download(uuid,uuid,uuid,uuid)') is not null then
  -- Test-owned stand-in only. Application migrations never alter Auth sessions.
  execute 'create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users(id))';
 end if;
end $$;
create function pg_temp.assert_role(ok boolean,label text) returns void language plpgsql as $$
begin
 if ok is distinct from true then raise exception 'FAILED: %',label; end if;
 perform set_config('test.restricted_assertions',
  (coalesce(nullif(current_setting('test.restricted_assertions',true),'')::integer,0)+1)::text,true);
end $$;
create function pg_temp.denied(sql text,label text) returns void language plpgsql as $$
begin
 begin execute sql; exception when insufficient_privilege then
  perform pg_temp.assert_role(true,label); return;
 end;
 raise exception 'FAILED (expected 42501): %',label;
end $$;
insert into auth.users(id,email) values
 ('f1000000-0000-0000-0000-000000000001','roles-owner@example.test'),
 ('f1000000-0000-0000-0000-000000000002','roles-admin@example.test'),
 ('f1000000-0000-0000-0000-000000000003','roles-member@example.test'),
 ('f1000000-0000-0000-0000-000000000004','roles-manager@example.test'),
 ('f1000000-0000-0000-0000-000000000005','roles-sales@example.test'),
 ('f1000000-0000-0000-0000-000000000006','roles-accountant@example.test'),
 ('f1000000-0000-0000-0000-000000000007','roles-outsider@example.test');
insert into public.businesses(id,name,owner_user_id) values
 ('f2000000-0000-0000-0000-000000000001','Restricted role fixture','f1000000-0000-0000-0000-000000000001');
insert into public.business_members(business_id,user_id,role) values
 ('f2000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000001','owner'),
 ('f2000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000002','admin'),
 ('f2000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000003','member');
set local role authenticated;
select set_config('request.jwt.claim.sub','f1000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claims','{}',true);
do $$ declare r text; begin
 foreach r in array array['manager','salesperson','accountant'] loop
  begin
   perform public.set_business_member('f2000000-0000-0000-0000-000000000001',
    'f1000000-0000-0000-0000-000000000004',r,true);
   raise exception 'FAILED: restricted role assignable: %',r;
  exception when invalid_parameter_value then null; end;
 end loop;
end $$;
reset role;
do $$ declare r text; begin
 foreach r in array array['manager','salesperson','accountant'] loop
  begin
   insert into public.business_members values ('f2000000-0000-0000-0000-000000000001',
    'f1000000-0000-0000-0000-000000000004',r,true);
   raise exception 'FAILED: membership CHECK accepts %',r;
  exception when check_violation then null; end;
 end loop;
end $$;
set local role authenticated;
insert into public.customers(id,business_id,name) values
 ('f3000000-0000-0000-0000-000000000001','f2000000-0000-0000-0000-000000000001','Customer');
insert into public.suppliers(id,business_id,name) values
 ('f4000000-0000-0000-0000-000000000001','f2000000-0000-0000-0000-000000000001','Supplier');
insert into public.warehouses(id,business_id,name) values
 ('f5000000-0000-0000-0000-000000000001','f2000000-0000-0000-0000-000000000001','Warehouse');
insert into public.catalog_items(id,business_id,name,kind,purchase_price_minor) values
 ('f6000000-0000-0000-0000-000000000001','f2000000-0000-0000-0000-000000000001','Product','product',7391);
create temp table role_fixture(invoice uuid,purchase uuid,account uuid,result jsonb,projection jsonb);
do $$ declare b uuid:='f2000000-0000-0000-0000-000000000001'; a uuid; p uuid; i uuid; r jsonb; begin
 r:=public.post_command(b,'f7000000-0000-0000-0000-000000000001','setup','{"name":"Cash"}'); a:=(r->>'id')::uuid;
 perform public.post_command(b,gen_random_uuid(),'owner_contribution',jsonb_build_object('transaction_date','2026-12-05','financial_account_id',a,'amount_minor',1000000));
 r:=public.post_command(b,gen_random_uuid(),'purchase','{"transaction_date":"2026-12-05","party_id":"f4000000-0000-0000-0000-000000000001","warehouse_id":"f5000000-0000-0000-0000-000000000001","items":[{"catalog_item_id":"f6000000-0000-0000-0000-000000000001","quantity_milli":10000,"unit_price_minor":7391}]}'); p:=(r->>'id')::uuid;
 r:=public.post_command(b,'f7000000-0000-0000-0000-000000000002','invoice','{"transaction_date":"2026-12-05","party_id":"f3000000-0000-0000-0000-000000000001","warehouse_id":"f5000000-0000-0000-0000-000000000001","items":[{"catalog_item_id":"f6000000-0000-0000-0000-000000000001","quantity_milli":1000,"unit_price_minor":12000}]}'); i:=(r->>'id')::uuid;
 insert into role_fixture values(i,p,a,r,public.sales_document(b,i));
 perform public.post_command(b,gen_random_uuid(),'receipt',jsonb_build_object('transaction_date','2026-12-05','party_id','f3000000-0000-0000-0000-000000000001','financial_account_id',a,'amount_minor',12000,'allocations',jsonb_build_array(jsonb_build_object('document_id',i,'amount_minor',12000))));
 perform pg_temp.assert_role(public.sales_document(b,i)#>>'{items,0,total_minor}'='12000','Projection has exact sale total');
 perform pg_temp.assert_role(public.sales_document(b,i)#>>'{items,0,quantity_milli}'='1000','Projection quantity is exact');
 perform pg_temp.assert_role(not (public.sales_document(b,i)::text like '%7391%'),'Projection does not expose original cost or catalog purchase price');
 perform pg_temp.assert_role(not exists(select 1 from jsonb_object_keys(public.sales_document(b,i)) k
  where k not in ('version','business_id','id','kind','number','transaction_date','party_id','warehouse_id','original_id','state','integer_encoding','total_minor','items')),'Projection document fields allowlisted');
 perform pg_temp.assert_role(not exists(select 1 from jsonb_object_keys(public.sales_document(b,i)#>'{items,0}') k
  where k not in ('id','catalog_item_id','original_item_id','quantity_milli','unit_price_minor','subtotal_minor','tax_minor','total_minor')),'Projection item fields allowlisted');
 perform pg_temp.denied(format('select public.sales_document(%L,%L)',b,p),'Purchase projection denied');
 perform public.set_master_archived(b,'customers','f3000000-0000-0000-0000-000000000001',false,1,'No-op');
end $$;
insert into public.attachment_metadata(business_id,id,entity_type,entity_id,actor_user_id,name,mime_type,size_bytes,expected_sha256)
 values('f2000000-0000-0000-0000-000000000001','f8000000-0000-0000-0000-000000000001','catalog_items',
 'f6000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000001','supplier-cost.pdf','application/pdf',10,repeat('a',64));
select pg_temp.assert_role(public.can_download_attachment('f2000000-0000-0000-0000-000000000001','f8000000-0000-0000-0000-000000000001'),'Owner gateway authorization');
reset role;
-- Synthetic bytes metadata only; this is not an HTTP or SHA-256 assertion.
insert into storage.objects(bucket_id,name,owner_id,metadata) values('tradebase-attachments',
 'f2000000-0000-0000-0000-000000000001/catalog_items/f6000000-0000-0000-0000-000000000001/f8000000-0000-0000-0000-000000000001',
 'f1000000-0000-0000-0000-000000000001','{"size":10,"mimetype":"application/pdf"}');
-- Populate audit explicitly via a real transition; prevent a vacuous empty read.
set local role authenticated;
select public.finalize_attachment('f2000000-0000-0000-0000-000000000001','f8000000-0000-0000-0000-000000000001');
insert into public.customers(id,business_id,name) values
 ('f3000000-0000-0000-0000-000000000002','f2000000-0000-0000-0000-000000000001','Empty customer');
select public.set_master_archived('f2000000-0000-0000-0000-000000000001','customers','f3000000-0000-0000-0000-000000000002',true,1,'Audit fixture');
reset role;
-- The fixture can widen the CHECK only inside this transaction; production 010
-- never widens it. Preserve the owner invariant and is_member semantics.
set constraints all immediate;
alter table public.business_members drop constraint business_members_role_check;
set constraints all deferred;
insert into public.business_members(business_id,user_id,role) values
 ('f2000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000004','manager'),
 ('f2000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000005','salesperson'),
 ('f2000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000006','accountant');
do $$ begin
 if to_regprocedure('public.resolve_private_attachment_download(uuid,uuid,uuid,uuid)') is not null then
  execute $q$insert into auth.sessions(id,user_id) values
   ('f9000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000001'),
   ('f9000000-0000-0000-0000-000000000004','f1000000-0000-0000-0000-000000000004'),
   ('f9000000-0000-0000-0000-000000000005','f1000000-0000-0000-0000-000000000005'),
   ('f9000000-0000-0000-0000-000000000006','f1000000-0000-0000-0000-000000000006')$q$;
 end if;
end $$;
set local role service_role;
do $$ declare actor uuid; session_id uuid; n bigint; suffix text; begin
 if to_regprocedure('public.resolve_private_attachment_download(uuid,uuid,uuid,uuid)') is not null then
  execute $q$select count(*) from public.resolve_private_attachment_download(
   'f1000000-0000-0000-0000-000000000001','f9000000-0000-0000-0000-000000000001',
   'f2000000-0000-0000-0000-000000000001','f8000000-0000-0000-0000-000000000001')$q$ into n;
  perform pg_temp.assert_role(n=1,'Real service resolver admits owner with current session and verified metadata');
  foreach suffix in array array['4','5','6'] loop
   actor:=('f1000000-0000-0000-0000-00000000000'||suffix)::uuid;
   session_id:=('f9000000-0000-0000-0000-00000000000'||suffix)::uuid;
   execute 'select count(*) from public.resolve_private_attachment_download($1,$2,$3,$4)'
    into n using actor,session_id,'f2000000-0000-0000-0000-000000000001'::uuid,'f8000000-0000-0000-0000-000000000001'::uuid;
   perform pg_temp.assert_role(n=0,'Real service resolver denies disabled role with current session and verified metadata');
  end loop;
 end if;
end $$;
reset role;
-- A permissive policy must never reopen the restrictive role guard.
create policy role_test_permissive_catalog on public.catalog_items for select to authenticated using(true);
create policy role_test_permissive_metadata on public.attachment_metadata for select to authenticated using(true);
create policy role_test_permissive_objects on storage.objects for select to authenticated using(true);
set local role authenticated;
do $$ declare b uuid:='f2000000-0000-0000-0000-000000000001'; actor uuid; t record; n bigint; report text; cmd text; inv uuid;
begin
 select invoice into inv from role_fixture;
 foreach actor in array array['f1000000-0000-0000-0000-000000000004'::uuid,
  'f1000000-0000-0000-0000-000000000005'::uuid,'f1000000-0000-0000-0000-000000000006'::uuid] loop
  perform set_config('request.jwt.claim.sub',actor::text,true);
  perform pg_temp.assert_role(app_private.is_member(b),'Identity membership remains true');
  perform pg_temp.assert_role(not app_private.can_manage(b),'Restricted role cannot manage');
  foreach cmd in array array['trusted_data','sales_read','attachment_download','financial_read','finance_report','manage','unknown'] loop
   perform pg_temp.assert_role(not app_private.role_has_capability(b,cmd),'Disabled capability '||cmd);
  end loop;
  for t in select c.relname from pg_class c join pg_namespace ns on ns.oid=c.relnamespace
   where ns.nspname='public' and c.relkind='r' and c.relrowsecurity and
    (c.relname='businesses' or exists(select 1 from pg_attribute a where a.attrelid=c.oid and a.attname='business_id' and not a.attisdropped))
  loop
   execute format('select count(*) from public.%I',t.relname) into n;
   perform pg_temp.assert_role(n=0,'Disabled role raw table read: '||t.relname);
   perform pg_temp.assert_role(exists(select 1 from pg_policy p join pg_class c on c.oid=p.polrelid
    join pg_namespace ns on ns.oid=c.relnamespace where ns.nspname='public' and c.relname=t.relname
     and p.polname='restricted_role_guard' and not p.polpermissive and p.polcmd='*'),'Restrictive policy covers '||t.relname);
  end loop;
  perform pg_temp.assert_role((select count(*)=0 from storage.objects where bucket_id='tradebase-attachments'),'Storage denied with unrelated permissive policy');
  perform pg_temp.assert_role(not public.can_download_attachment(b,'f8000000-0000-0000-0000-000000000001'),'Gateway denied');
  perform pg_temp.assert_role(not app_private.can_access_attachment(b::text||'/catalog_items/f6000000-0000-0000-0000-000000000001/f8000000-0000-0000-0000-000000000001'),'Canonical cost attachment denied');
  perform pg_temp.denied(format('select public.sales_document(%L,%L)',b,inv),'Disabled sales projection');
  foreach report in array array['sales_summary','purchase_summary','profit_loss','receivables','payables','inventory','party_ledger','financial_account_balances','trial_balance','balance_sheet'] loop
   perform pg_temp.denied(format('select public.cloud_report(%L,%L)',b,report),'Disabled report '||report);
  end loop;
  perform pg_temp.denied(format('select public.reconcile_business(%L)',b),'Restricted reconciliation');
  -- Known committed operation, exact payload, cost-bearing saved result.
  perform pg_temp.denied(format('select public.post_command(%L,%L,%L,%L::jsonb)',b,
   'f7000000-0000-0000-0000-000000000002','invoice','{"transaction_date":"2026-12-05","party_id":"f3000000-0000-0000-0000-000000000001","warehouse_id":"f5000000-0000-0000-0000-000000000001","items":[{"catalog_item_id":"f6000000-0000-0000-0000-000000000001","quantity_milli":1000,"unit_price_minor":12000}]}'),'Cost-bearing committed retry');
  foreach cmd in array array['setup','account_create','account_transfer','account_transfer_reverse','owner_contribution','owner_withdrawal','invoice','cash_sale','purchase','receipt','supplier_payment','advance_application','refund','expense','sales_return','opening','opening_settlement','period_close','period_reopen','correct','opening_stock','stock_adjust','stock_transfer','stock_reconcile','purchase_return','draft_save','draft_discard','draft_finalize','quotation_save','quotation_convert'] loop
   perform pg_temp.denied(format('select public.post_command(%L,%L,%L,%L::jsonb)',b,gen_random_uuid(),cmd,'{}'),'Disabled new command '||cmd);
  end loop;
  perform pg_temp.denied(format('select public.update_master(%L,%L,%L,1,%L::jsonb)',b,'catalog_items','f6000000-0000-0000-0000-000000000001','{"name":"Steal cost snapshot"}'),'Master RPC denied');
  perform pg_temp.denied(format('select public.create_master(%L,%L,%L,%L::jsonb)',b,'units',gen_random_uuid(),'{"name":"Unit","short_name":"u"}'),'Master creation denied');
  if to_regprocedure('public.create_master_idempotent(uuid,uuid,text,uuid,jsonb)') is not null then
   perform pg_temp.denied(format('select public.create_master_idempotent(%L,%L,%L,%L,%L::jsonb)',b,gen_random_uuid(),'catalog_items',gen_random_uuid(),'{"name":"Product","kind":"product"}'),'Idempotent master create denied');
  end if;
  if to_regprocedure('public.reserve_gateway_attachment(uuid,uuid)') is not null then
   perform pg_temp.denied(format('select public.reserve_gateway_attachment(%L,%L)',b,'f8000000-0000-0000-0000-000000000001'),'Gateway upload reservation denied');
  end if;
  perform pg_temp.denied(format('insert into public.customers(business_id,name) values(%L,%L)',b,'Unauthorized'),'Direct master insert denied');
  perform pg_temp.denied(format('update public.catalog_items set purchase_price_minor=1 where business_id=%L',b),'Direct catalog cost update denied');
  perform pg_temp.denied(format('insert into public.attachment_metadata(business_id,id,entity_type,entity_id,actor_user_id,name,mime_type,size_bytes,expected_sha256) values(%L,%L,%L,%L,%L,%L,%L,10,%L)',
   b,gen_random_uuid(),'catalog_items','f6000000-0000-0000-0000-000000000001',actor,'cost.pdf','application/pdf',repeat('b',64)),'Metadata reservation denied');
  perform pg_temp.denied(format('select public.finalize_attachment(%L,%L)',b,'f8000000-0000-0000-0000-000000000001'),'Finalize denied');
  perform pg_temp.denied(format('select public.archive_attachment(%L,%L)',b,'f8000000-0000-0000-0000-000000000001'),'Attachment archive denied');
  perform pg_temp.denied(format('select public.set_business_archived(%L,true,1,%L)',b,'Unauthorized'),'Business archive denied');
  perform pg_temp.denied(format('select public.set_master_archived(%L,%L,%L,true,1,%L)',b,'catalog_items','f6000000-0000-0000-0000-000000000001','Unauthorized'),'Master archive denied');
  perform pg_temp.denied(format('select public.set_business_member(%L,%L,%L,true)',b,actor,'owner'),'Membership escalation denied');
  perform pg_temp.denied(format('select public.transfer_business_ownership(%L,%L)',b,actor),'Ownership transfer denied');
 end loop;
end $$;
-- Ordinary member remains a trusted legacy operator, including cost/raw result
-- access; existing report restrictions remain unchanged.
select set_config('request.jwt.claim.sub','f1000000-0000-0000-0000-000000000003',true);
do $$ declare b uuid:='f2000000-0000-0000-0000-000000000001'; inv uuid; saved jsonb; begin
 select invoice,result into inv,saved from role_fixture;
 perform pg_temp.assert_role((select purchase_price_minor=7391 from public.catalog_items where business_id=b),'Legacy member catalog cost preserved');
 perform pg_temp.assert_role((select cost_minor=7391 from public.financial_document_items where business_id=b and document_id=inv),'Legacy member document cost preserved');
 perform pg_temp.assert_role((select count(*)>0 from public.financial_audit where business_id=b),'Legacy member financial audit preserved');
 perform pg_temp.assert_role((select count(*)>0 from public.operations where business_id=b),'Legacy member operation history preserved');
 perform pg_temp.assert_role(public.sales_document(b,inv)=(select projection from role_fixture),'Legacy member safe projection');
 perform pg_temp.assert_role(public.can_download_attachment(b,'f8000000-0000-0000-0000-000000000001'),'Legacy member gateway entitlement');
 perform pg_temp.assert_role(public.post_command(b,'f7000000-0000-0000-0000-000000000002','invoice',
  '{"transaction_date":"2026-12-05","party_id":"f3000000-0000-0000-0000-000000000001","warehouse_id":"f5000000-0000-0000-0000-000000000001","items":[{"catalog_item_id":"f6000000-0000-0000-0000-000000000001","quantity_milli":1000,"unit_price_minor":12000}]}')=saved,'Legacy committed retry exact result');
 perform pg_temp.denied(format('select public.cloud_report(%L,%L)',b,'profit_loss'),'Legacy member finance-report restriction preserved');
 perform pg_temp.assert_role(public.cloud_report(b,'sales_summary',null,'2026-12-05')#>>'{data,net_sales_minor}'='12000','Legacy member sales report preserved');
 perform pg_temp.assert_role(not app_private.role_has_capability(b,'unrecognized'),'Unknown capability denied');
end $$;
-- Anonymous claims on an authenticated DB connection must not pass.
select set_config('request.jwt.claims','{"is_anonymous":true}',true);
select pg_temp.assert_role(not public.can_download_attachment('f2000000-0000-0000-0000-000000000001','f8000000-0000-0000-0000-000000000001'),'Anonymous claim denied');
select set_config('request.jwt.claims','{}',true);
select set_config('request.jwt.claim.sub','f1000000-0000-0000-0000-000000000007',true);
select pg_temp.assert_role(not public.can_download_attachment('f2000000-0000-0000-0000-000000000001','f8000000-0000-0000-0000-000000000001'),'Outsider denied');
reset role;
select set_config('request.jwt.claim.sub','',true);
update public.business_members set active=false where business_id='f2000000-0000-0000-0000-000000000001'
 and user_id='f1000000-0000-0000-0000-000000000003';
set local role authenticated;
select set_config('request.jwt.claim.sub','f1000000-0000-0000-0000-000000000003',true);
do $$ declare b uuid:='f2000000-0000-0000-0000-000000000001'; begin
 perform pg_temp.assert_role(not app_private.is_member(b) and not app_private.role_has_capability(b,'trusted_data'),'Inactive legacy member denied');
 perform pg_temp.assert_role(not public.can_download_attachment(b,'f8000000-0000-0000-0000-000000000001'),'Revoked gateway probe denied');
 perform pg_temp.assert_role((select count(*)=0 from public.operations where business_id=b),'Revoked result history denied');
 perform pg_temp.denied(format('select public.post_command(%L,%L,%L,%L::jsonb)',b,'f7000000-0000-0000-0000-000000000001','setup','{"name":"Cash"}'),'Revoked committed retry denied');
 perform pg_temp.assert_role(not public.can_download_attachment(b,'f8000000-0000-0000-0000-000000000099'),'Missing attachment denied');
 perform pg_temp.assert_role(not app_private.can_access_attachment('malformed/path'),'Malformed path returns false');
 perform set_config('request.jwt.claim.sub','',true);
 perform pg_temp.assert_role(not app_private.role_has_capability(b,'trusted_data'),'Signed out capability denied');
 perform pg_temp.denied(format('select public.sales_document(%L,%L)',b,(select invoice from role_fixture)),'Signed out sales projection denied');
end $$;
reset role;
-- No client can bypass the public wrapper through a chained definer engine.
do $$ declare f record; begin
 for f in select p.oid,p.oid::regprocedure::text signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='app_private' and p.proname in ('post_command_before_role_guard','cloud_report_before_role_guard')
 loop
  perform pg_temp.assert_role(not has_function_privilege('authenticated',f.oid,'execute')
   and not has_function_privilege('anon',f.oid,'execute'),'Private wrapped engine denied: '||f.signature);
 end loop;
 perform pg_temp.assert_role(not has_function_privilege('anon','public.sales_document(uuid,uuid)','execute')
  and not has_function_privilege('anon','public.can_download_attachment(uuid,uuid)','execute'),'New RPC anonymous grants denied');
end $$;
select 'PASS: restricted-role assertions = '||current_setting('test.restricted_assertions') as result;
rollback;
