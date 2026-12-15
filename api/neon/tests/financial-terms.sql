-- Disposable native harness, migrations 001-042 + financial-terms.sql.
-- Same pre-pilot boundary as the legacy sync-command-receipts suite.
-- Native PostgreSQL only, after the current migrations. Synthetic fixture rolls back entirely.
\set ON_ERROR_STOP on
begin;
create function pg_temp.assert_sync(value boolean,label text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception 'FAILED: %',label; end if; end $$;
insert into auth.users(id,email) values
 ('a1500000-0000-4000-8000-000000000001','receipt-owner@example.invalid'),
 ('a1500000-0000-4000-8000-000000000002','receipt-admin@example.invalid');
create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
insert into auth.sessions values
 ('e1500000-0000-4000-8000-000000000001','a1500000-0000-4000-8000-000000000001'),
 ('e1500000-0000-4000-8000-000000000002','a1500000-0000-4000-8000-000000000002');
insert into app_private.firebase_identities(project_id,subject,user_id) values
 ('tradebase-5a52c','receipt-owner','a1500000-0000-4000-8000-000000000001'),
 ('tradebase-5a52c','receipt-admin','a1500000-0000-4000-8000-000000000002');
insert into public.businesses(id,name,owner_user_id) values
 ('b1500000-0000-4000-8000-000000000001','Receipt business','a1500000-0000-4000-8000-000000000001');
insert into public.business_members(business_id,user_id,role) values
 ('b1500000-0000-4000-8000-000000000001','a1500000-0000-4000-8000-000000000001','owner'),
 ('b1500000-0000-4000-8000-000000000001','a1500000-0000-4000-8000-000000000002','admin');
set local role authenticated;
select set_config('request.jwt.claim.sub','a1500000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims','{"sub":"a1500000-0000-4000-8000-000000000001","role":"authenticated","session_id":"e1500000-0000-4000-8000-000000000001","is_anonymous":false}',true);
create temp table receipt_fixture(k text primary key,v jsonb);
create function pg_temp.send_sync(cmd text,p jsonb,local_type text,op uuid default gen_random_uuid(),bindings jsonb default '[]') returns jsonb language plpgsql as $$
declare env jsonb; b uuid:='b1500000-0000-4000-8000-000000000001'; d uuid;
begin
 select (v->>'deviceId')::uuid into d from receipt_fixture where k='device';
 env:=jsonb_build_object('schemaVersion',1,'accountId',auth.uid(),'businessId',b,'operationId',op,'localCommandType',local_type,
  'payloadHash',repeat('a',64),'deviceId',d,'deviceGeneration',1,'bindings',bindings);
 return public.sync_post_command(b,op,cmd,p,env);
end $$;
insert into receipt_fixture values('device',public.register_sync_device('b1500000-0000-4000-8000-000000000001',gen_random_uuid(),'Receipt fixture'));
select public.approve_sync_device_transfer('b1500000-0000-4000-8000-000000000001',(v->>'deviceId')::uuid,0,(v->>'frontier')::bigint) from receipt_fixture where k='device';
do $$
declare b uuid:='b1500000-0000-4000-8000-000000000001'; d uuid; op uuid:=gen_random_uuid();
 r jsonb; p jsonb; account uuid; warehouse uuid; unit_id uuid; service uuid; sale jsonb; page jsonb;
begin
 select (v->>'deviceId')::uuid into d from receipt_fixture where k='device';
 p:='{"name":"Cash in hand","warehouse":{"name":"Main warehouse","address":"","city":"","is_default":true},"units":[{"name":"Each","short_name":"ea"}],"categories":[{"name":"General products","kind":"product"}],"profile":{"name":"Receipt business","currency_code":"PKR"},"preferences":{"prefix":"INV","notes":"","terms":"","tax_inclusive":false},"default_tax_rate_bps":0}';
 r:=pg_temp.send_sync('business_init',p,'business.create',op);
 select (value->>'serverId')::uuid into account from jsonb_array_elements(r->'identities') where value->>'role'='default_financial_account';
 select (value->>'serverId')::uuid into warehouse from jsonb_array_elements(r->'identities') where value->>'role'='default_warehouse';
 select (value->>'serverId')::uuid into unit_id from jsonb_array_elements(r->'identities') where value->>'role'='unit:ea';
 p:=jsonb_build_object('name','Service','kind','service','tracks_inventory',false,'unit_id',unit_id,'sku','S1');
 r:=pg_temp.send_sync('catalog_create',p,'catalog.create'); service:=(r#>>'{result,id}')::uuid;
 p:=jsonb_build_object('transaction_date','2026-12-08','warehouse_id',warehouse,'financial_account_id',account,
   'items',jsonb_build_array(jsonb_build_object('catalog_item_id',service,'quantity_milli',1000,'unit_price_minor',200)));
 r:=pg_temp.send_sync('cash_sale',p,'invoice.post');
 perform pg_temp.assert_sync(not exists(select from jsonb_array_elements(r->'effects') e where (e->'values') ?| array['due_date','payment_method']), 'legacy effects unchanged');
 p:=p||'{"due_date":"2027-01-20","payment_method":"card"}'::jsonb;
 op:=gen_random_uuid();
 sale:=pg_temp.send_sync('cash_sale',p,'invoice.post',op);
 perform pg_temp.assert_sync(sale=pg_temp.send_sync('cash_sale',p,'invoice.post',op),'sealed replay');
 perform pg_temp.assert_sync(sale->'effects' @> '[{"role":"document","values":{"due_date":"2027-01-20"}},{"role":"payment","values":{"payment_method":"card"}}]'::jsonb,'authoritative effects');
 page:=public.sync_snapshot(b,d,1,gen_random_uuid());
 perform pg_temp.assert_sync(exists(select from jsonb_array_elements(page->'changes') e where e->>'table'='financial_documents' and e#>>'{row,id}'=sale#>>'{result,id}' and e#>>'{row,due_date}'='2027-01-20'),'snapshot due date');
 perform pg_temp.assert_sync(exists(select from jsonb_array_elements(page->'changes') e where e->>'table'='payments' and e#>>'{row,id}'=sale#>>'{result,payment_id}' and e#>>'{row,payment_method}'='card'),'snapshot method');
 begin
   perform pg_temp.send_sync('cash_sale',p||'{"payment_method":"invalid"}'::jsonb,'invoice.post');
   raise exception 'Invalid method accepted';
 exception when check_violation then null; end;
 begin
   perform pg_temp.send_sync('cash_sale',p||'{"due_date":"2025-01-01"}'::jsonb,'invoice.post');
   raise exception 'Invalid due date accepted';
 exception when check_violation then null; end;
end $$;
rollback;
