-- Native PostgreSQL only, after the current migrations. Synthetic fixture rolls back entirely.
\set ON_ERROR_STOP on
begin;
create function pg_temp.assert_sync(value boolean,label text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception 'FAILED: %',label; end if; end $$;
create function pg_temp.reject_sync(statement text,fragment text) returns void language plpgsql as $$
begin
 begin execute statement;
 exception when others then
  if position(fragment in sqlerrm)>0 then return; end if;
  raise exception 'Wrong rejection (%): %',fragment,sqlerrm;
 end;
 raise exception 'Unexpected acceptance: %',statement;
end $$;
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
 r jsonb; saved jsonb; p jsonb; env jsonb; account uuid; warehouse uuid; unit_id uuid; customer uuid; supplier uuid; product uuid; service uuid;
 invoice uuid; purchase uuid; sale jsonb; item uuid; before_count bigint; duplicate_receipt jsonb; duplicate_payload jsonb; duplicate_op uuid;
begin
 select (v->>'deviceId')::uuid into d from receipt_fixture where k='device';
 perform pg_temp.assert_sync(public.sync_command_receipt(b,op,d,1) is null,'Missing receipt is null');
 p:='{"name":"Cash in hand","warehouse":{"name":"Main warehouse","address":"","city":"","is_default":true},"units":[{"name":"Each","short_name":"ea"}],"categories":[{"name":"General products","kind":"product"}],"profile":{"name":"Receipt business","currency_code":"PKR"},"preferences":{"prefix":"INV","notes":"","terms":"","tax_inclusive":false},"default_tax_rate_bps":0}';
 r:=pg_temp.send_sync('business_init',p,'business.create',op);
 perform pg_temp.assert_sync(r->'receiptVersion'='1' and r->>'serverRevision' is not null,'Versioned durable receipt');
 perform pg_temp.assert_sync(jsonb_array_length(r->'effects')=6,'Initialization effects and settings');
 select (value->>'serverId')::uuid into account from jsonb_array_elements(r->'identities') where value->>'role'='default_financial_account';
 select (value->>'serverId')::uuid into warehouse from jsonb_array_elements(r->'identities') where value->>'role'='default_warehouse';
 select (value->>'serverId')::uuid into unit_id from jsonb_array_elements(r->'identities') where value->>'role'='unit:ea';
 perform pg_temp.assert_sync(account is not null and warehouse is not null and unit_id is not null,'Server-generated seed roles');
 perform pg_temp.assert_sync(r=pg_temp.send_sync('business_init',p,'business.create',op),'Identical initialization retry');
 perform pg_temp.assert_sync(r=public.sync_command_receipt(b,op,d,1),'Read returns sealed receipt');
 insert into receipt_fixture values('init',r);
 env:=r->'envelope';
 perform pg_temp.reject_sync(format('select public.sync_post_command(%L,%L,%L,%L::jsonb,%L::jsonb)',b,op,'business_init',p,env||'{"payloadHash":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}'),'collision');
 perform pg_temp.reject_sync(format('select public.sync_post_command(%L,%L,%L,%L::jsonb,%L::jsonb)',b,op,'business_init',p,env||'{"expectedEffects":[]}'),'Unsupported payload fields');
 perform pg_temp.reject_sync(format('select public.sync_command_receipt(%L,%L,%L,2)',b,op,d),'current generation');
 perform pg_temp.reject_sync('select * from app_private.sync_command_receipts','permission denied');
 perform pg_temp.reject_sync(format('select app_private.sync_collect(%L,%L,%L,%L::jsonb)',b,op,'setup','{}'),'permission denied');
 r:=pg_temp.send_sync('customer_create','{"name":"Customer","code":"CUS-00001"}','customer.create'); customer:=(r#>>'{result,id}')::uuid;
 saved:=r; op:=(r->>'operationId')::uuid;
 perform pg_temp.assert_sync(saved=pg_temp.send_sync('customer_create','{"name":"Customer","code":"CUS-00001"}','customer.create',op),'Master retry returns same generated ID');
 perform pg_temp.assert_sync(r#>>'{effects,0,values,code}'='CUS-00001','Server-derived master fields');
 r:=pg_temp.send_sync('supplier_create','{"name":"Supplier","code":"SUP-00001"}','supplier.create'); supplier:=(r#>>'{result,id}')::uuid;
 p:=jsonb_build_object('name','Product','kind','product','tracks_inventory',true,'unit_id',unit_id,'sku','P1');
 r:=pg_temp.send_sync('catalog_create',p,'catalog.create'); product:=(r#>>'{result,id}')::uuid;
 p:=jsonb_build_object('name','Service','kind','service','tracks_inventory',false,'unit_id',unit_id,'sku','S1');
 r:=pg_temp.send_sync('catalog_create',p,'catalog.create'); service:=(r#>>'{result,id}')::uuid;
 r:=pg_temp.send_sync('owner_contribution',jsonb_build_object('transaction_date','2026-12-08','financial_account_id',account,'amount_minor',100000),'capital.contribute');
 op:=gen_random_uuid();
 p:=jsonb_build_object('transaction_date','2026-12-08','financial_account_id',account,'amount_minor',100001);
 perform pg_temp.reject_sync(format('select pg_temp.send_sync(%L,%L::jsonb,%L,%L)',
   'owner_withdrawal',p,'owner.adjust',op),'Insufficient dated funds in financial account');
 perform pg_temp.assert_sync(public.sync_command_receipt(b,op,d,1) is null
   and not exists(select 1 from public.journal_entries j where j.business_id=b and j.operation_id=op),
   'Insufficient owner withdrawal leaves neither a journal nor a receipt');
 perform pg_temp.assert_sync(r#>>'{effects,0,role}'='journal' and jsonb_array_length(r#>'{effects,0,values,lines}')=2,'Capital authoritative journal');
 p:=jsonb_build_object('transaction_date','2026-12-08','party_id',supplier,'warehouse_id',warehouse,'items',jsonb_build_array(jsonb_build_object('catalog_item_id',product,'quantity_milli',10000,'unit_price_minor',100)));
 -- An offline pre-019 request has only catalog-based line bindings and no line_id.
 -- Its first delivery occurs against the current schema, after 019/020.
 env:=jsonb_build_array(jsonb_build_object('role','item:'||product,'entityType','document_item','localId',gen_random_uuid()));
 op:=gen_random_uuid();
 r:=pg_temp.send_sync('purchase',p,'purchase.post',op,env); purchase:=(r#>>'{result,id}')::uuid;
 perform pg_temp.assert_sync(r->>'receiptVersion'='1' and not (r ? 'identityVersion') and exists(
  select 1 from jsonb_array_elements(r->'effects') effect where effect->>'role'='item:'||product
  and not ((effect->'values') ? 'client_line_id')),'First delivery of pre-019 purchase retains exact v1 line shape');
 perform pg_temp.assert_sync(r=pg_temp.send_sync('purchase',p,'purchase.post',op,env),'Pre-019 purchase replays original receipt');
 perform pg_temp.assert_sync(exists(select 1 from jsonb_array_elements(r->'effects') x where x->>'role'='purchase_price:'||product and x#>>'{values,purchase_price_minor}'='100'),'Purchase price effect');
 perform pg_temp.assert_sync((select purchase_price_minor=100 from public.catalog_items where id=product),'Purchase updates last price');
 perform pg_temp.assert_sync(exists(select 1 from jsonb_array_elements(r->'identities') x where x->>'role'='item:'||product and x->>'entityType'='document_item'),'Item identity uses catalog reference');
 p:=jsonb_build_object('transaction_date','2026-12-08','party_id',customer,'warehouse_id',warehouse,'items',jsonb_build_array(
  jsonb_build_object('catalog_item_id',service,'quantity_milli',1000,'unit_price_minor',500),
  jsonb_build_object('catalog_item_id',product,'quantity_milli',2000,'unit_price_minor',200)));
 r:=pg_temp.send_sync('invoice',p,'invoice.post'); invoice:=(r#>>'{result,id}')::uuid;
 perform pg_temp.assert_sync((r#>>'{result,total_minor}')::bigint=900 and (r#>>'{result,cost_minor}')::bigint=200,'Credit invoice totals/cost');
 select (x->>'serverId')::uuid into item from jsonb_array_elements(r->'identities') x where x->>'role'='item:'||product;
 r:=pg_temp.send_sync('receipt',jsonb_build_object('transaction_date','2026-12-08','party_id',customer,'financial_account_id',account,'amount_minor',300,'allocations',jsonb_build_array(jsonb_build_object('document_id',invoice,'amount_minor',300))),'payment.post');
 perform pg_temp.assert_sync(exists(select 1 from jsonb_array_elements(r->'effects') x where x->>'role'='allocation:'||invoice and x#>>'{values,amount_minor}'='300'),'Receipt allocation authoritative');
 r:=pg_temp.send_sync('supplier_payment',jsonb_build_object('transaction_date','2026-12-08','party_id',supplier,'financial_account_id',account,'amount_minor',100,'allocations',jsonb_build_array(jsonb_build_object('document_id',purchase,'amount_minor',100))),'payment.post');
 perform pg_temp.assert_sync(r#>>'{result,total_minor}'='100','Supplier payment');
 r:=pg_temp.send_sync('expense',jsonb_build_object('transaction_date','2026-12-08','financial_account_id',account,'amount_minor',50,'reason','Stationery'),'expense.post');
 perform pg_temp.assert_sync(exists(select 1 from jsonb_array_elements(r->'effects') x where x->>'role'='document' and x#>>'{values,kind}'='expense'),'Expense document');
 p:=jsonb_build_object('transaction_date','2026-12-08','invoice_id',invoice,'items',jsonb_build_array(jsonb_build_object('invoice_item_id',item,'quantity_milli',1000,'restock',true)));
 op:=gen_random_uuid();
 r:=pg_temp.send_sync('sales_return',p,'sales_return.post',op,env);
 perform pg_temp.assert_sync(r#>>'{result,total_minor}'='200' and r#>>'{result,cost_minor}'='100','Restocked return cost/credit');
 perform pg_temp.assert_sync(r->>'receiptVersion'='1' and not (r ? 'identityVersion') and exists(
  select 1 from jsonb_array_elements(r->'effects') effect where effect->>'role'='item:'||product
  and effect#>>'{values,original_item_id}'=item::text and not ((effect->'values') ? 'client_line_id')),
  'First delivery of pre-019 return retains catalog binding and referenced source line');
 perform pg_temp.assert_sync(r=pg_temp.send_sync('sales_return',p,'sales_return.post',op,env),'Pre-019 return replays original receipt');
 p:=jsonb_build_object('transaction_date','2026-12-08','warehouse_id',warehouse,'financial_account_id',account,'items',jsonb_build_array(jsonb_build_object('catalog_item_id',product,'quantity_milli',1000,'unit_price_minor',200)));
 sale:=pg_temp.send_sync('cash_sale',p,'invoice.post');
 perform pg_temp.assert_sync(sale#>>'{result,total_minor}'='200','Cash sale total');
 perform pg_temp.assert_sync(exists(select 1 from jsonb_array_elements(sale->'identities') x where x->>'role'='payment_operation'),'Cash child operation role');
 perform pg_temp.assert_sync(exists(select 1 from jsonb_array_elements(sale->'effects') x where x->>'role'='payment_journal'),'Cash child journal covered');
 perform pg_temp.assert_sync(exists(select 1 from jsonb_array_elements(sale->'effects') x where x->>'role'='document' and x#>'{values,party_id}'='null'::jsonb),'Walk-in normalized to local null party');
  -- Historical duplicate lines keep immutable receipts after newer purchases.
  duplicate_op:=gen_random_uuid();
  duplicate_payload:=jsonb_build_object('transaction_date','2026-12-08','party_id',supplier,'warehouse_id',warehouse,'items',jsonb_build_array(
    jsonb_build_object('line_id',gen_random_uuid(),'catalog_item_id',product,'quantity_milli',1000,'unit_price_minor',111),
    jsonb_build_object('line_id',gen_random_uuid(),'catalog_item_id',product,'quantity_milli',1000,'unit_price_minor',222)));
  duplicate_receipt:=pg_temp.send_sync('purchase',duplicate_payload,'purchase.post',duplicate_op);
  perform pg_temp.assert_sync(duplicate_receipt->>'receiptVersion'='2','Duplicate purchase uses line identity receipt');
  perform pg_temp.assert_sync((select purchase_price_minor=222 from public.catalog_items where id=product),'Duplicate purchase last line sets catalog price');
  perform pg_temp.assert_sync(duplicate_receipt=pg_temp.send_sync('purchase',duplicate_payload,'purchase.post',duplicate_op),'Immediate duplicate purchase retry is immutable');
  perform pg_temp.send_sync('purchase',jsonb_build_object('transaction_date','2026-12-08','party_id',supplier,'warehouse_id',warehouse,'items',jsonb_build_array(
    jsonb_build_object('catalog_item_id',product,'quantity_milli',1000,'unit_price_minor',333))),'purchase.post');
  select count(*) into before_count from public.operations where business_id=b;
  perform pg_temp.assert_sync(duplicate_receipt=pg_temp.send_sync('purchase',duplicate_payload,'purchase.post',duplicate_op),'Late duplicate purchase retry returns original receipt');
  perform pg_temp.assert_sync((select purchase_price_minor=333 from public.catalog_items where id=product),'Late duplicate retry preserves newer catalog price');
  perform pg_temp.assert_sync((select count(*) from public.operations where business_id=b)=before_count,'Late duplicate retry creates no operation');
  perform pg_temp.assert_sync(duplicate_receipt=public.sync_command_receipt(b,duplicate_op,d,1),'Late duplicate retry preserves durable receipt');
 -- An invalid binding is checked after posting, and rolls back all effects.
 select count(*) into before_count from public.operations where business_id=b;
 perform pg_temp.reject_sync(format('select pg_temp.send_sync(%L,%L::jsonb,%L,gen_random_uuid(),%L::jsonb)',
  'invoice',p-'financial_account_id'||jsonb_build_object('party_id',customer),'invoice.post','[{"role":"invented","entityType":"invoice","localId":"local"}]'),'Unknown authoritative');
 perform pg_temp.assert_sync((select count(*) from public.operations where business_id=b)=before_count,'Binding failure rolls back posting');
 perform pg_temp.reject_sync(format('select pg_temp.send_sync(%L,%L::jsonb,%L)','correct','{}','correct.post'),'Unsupported synchronization');
  -- Legacy command and master APIs cannot write after device enrollment.
  op:=gen_random_uuid(); p:=jsonb_build_object('transaction_date','2026-12-08','financial_account_id',account,'amount_minor',1);
  perform pg_temp.reject_sync(format('select public.post_command(%L,%L,%L,%L::jsonb)',b,op,'owner_contribution',p),'Versioned sync command');
  perform pg_temp.reject_sync(format('select public.create_master(%L,%L,%L,%L::jsonb)',b,'categories',gen_random_uuid(),'{}'),'Versioned sync command');
  perform pg_temp.reject_sync(format('select public.create_master_idempotent(%L,%L,%L,%L,%L::jsonb)',b,gen_random_uuid(),'customers',gen_random_uuid(),'{}'),'Versioned sync command');
  perform pg_temp.reject_sync(format('select public.update_master(%L,%L,%L,1,%L::jsonb)',b,'customers',customer,'{"name":"Edited later"}'),'Versioned sync command');
  perform pg_temp.assert_sync(saved=public.sync_command_receipt(b,(saved->>'operationId')::uuid,d,1),'Receipt snapshot remains immutable');
end $$;
reset role;
-- Even an enabled second actor cannot read another actor/device's receipt.
select set_config('request.jwt.claim.sub','a1500000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"a1500000-0000-4000-8000-000000000002","role":"authenticated","session_id":"e1500000-0000-4000-8000-000000000002","is_anonymous":false}',true);
set local role authenticated;
select pg_temp.reject_sync(format('select public.sync_command_receipt(%L,%L,%L,1)','b1500000-0000-4000-8000-000000000001',v->>'operationId',v#>>'{envelope,deviceId}'),'current generation') from receipt_fixture where k='init';
reset role;
select pg_temp.reject_sync('update app_private.sync_command_receipts set command=''forged''','append-only');
rollback;
