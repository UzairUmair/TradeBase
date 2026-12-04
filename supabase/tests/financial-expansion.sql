-- Native PostgreSQL acceptance after 001..005. Independent integer constants.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
 ('e5100000-0000-0000-0000-000000000001','expansion@example.test'),
 ('e5100000-0000-0000-0000-000000000002','expansion-member@example.test');
insert into public.businesses(id,name,currency_code,owner_user_id)
 values('e5200000-0000-0000-0000-000000000001','Expansion','PKR','e5100000-0000-0000-0000-000000000001');
insert into public.business_members(business_id,user_id,role,active)
  values('e5200000-0000-0000-0000-000000000001','e5100000-0000-0000-0000-000000000001','owner',true),
  ('e5200000-0000-0000-0000-000000000001','e5100000-0000-0000-0000-000000000002','member',true) on conflict do nothing;
select set_config('request.jwt.claim.sub','e5100000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
insert into public.businesses(id,name,currency_code,owner_user_id)
 values('e5200000-0000-0000-0000-000000000002','Independent numbering','USD','e5100000-0000-0000-0000-000000000001');
insert into public.business_members(business_id,user_id,role,active)
 values('e5200000-0000-0000-0000-000000000002','e5100000-0000-0000-0000-000000000001','owner',true) on conflict do nothing;
insert into public.warehouses(id,business_id,name) values('e5400000-0000-0000-0000-000000000003','e5200000-0000-0000-0000-000000000002','Independent');
insert into public.catalog_items(id,business_id,name,sku,kind)
 values('e5500000-0000-0000-0000-000000000006','e5200000-0000-0000-0000-000000000002','Independent service','OTHER-S','service');
insert into public.suppliers(id,business_id,name) values('e5300000-0000-0000-0000-000000000001','e5200000-0000-0000-0000-000000000001','Supplier');
insert into public.customers(id,business_id,name) values('e5300000-0000-0000-0000-000000000002','e5200000-0000-0000-0000-000000000001','Named customer');
insert into public.warehouses(id,business_id,name) values
 ('e5400000-0000-0000-0000-000000000001','e5200000-0000-0000-0000-000000000001','Source'),
 ('e5400000-0000-0000-0000-000000000002','e5200000-0000-0000-0000-000000000001','Destination');
insert into public.catalog_items(id,business_id,name,sku,kind) values
 ('e5500000-0000-0000-0000-000000000001','e5200000-0000-0000-0000-000000000001','Product','EXP','product'),
 ('e5500000-0000-0000-0000-000000000002','e5200000-0000-0000-0000-000000000001','Opening product','EXP-OPEN','product'),
 ('e5500000-0000-0000-0000-000000000003','e5200000-0000-0000-0000-000000000001','Pricing A','EXP-A','product'),
 ('e5500000-0000-0000-0000-000000000004','e5200000-0000-0000-0000-000000000001','Pricing B','EXP-B','product'),
 ('e5500000-0000-0000-0000-000000000005','e5200000-0000-0000-0000-000000000001','Service','EXP-S','service');
do $$ begin
 if to_regclass('public.units') is not null then
  execute 'insert into public.units(id,business_id,name,short_name) values(''e5700000-0000-0000-0000-000000000001'',''e5200000-0000-0000-0000-000000000001'',''Original unit'',''ou'')';
  execute 'update public.catalog_items set unit_id=''e5700000-0000-0000-0000-000000000001'' where business_id=''e5200000-0000-0000-0000-000000000001'' and id=''e5500000-0000-0000-0000-000000000003''';
 end if;
end $$;
create function pg_temp.exp_assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAILED: %',label; end if; end $$;
create function pg_temp.exp_reject(cmd text,p jsonb,expected text) returns void language plpgsql as $$
declare rejected boolean:=false;
begin
 begin perform public.post_command('e5200000-0000-0000-0000-000000000001',gen_random_uuid(),cmd,p);
 exception when others then
  if position(expected in sqlerrm)=0 then raise exception 'Unexpected rejection for %: %',cmd,sqlerrm; end if;
  rejected:=true;
 end;
 perform pg_temp.exp_assert(rejected,'Expected rejection: '||expected);
end $$;
create function pg_temp.exp_master_patch(b uuid,t text,entity uuid,p jsonb) returns void
 language plpgsql security definer set search_path=pg_catalog as $$
declare ver bigint; field text;
begin
 if to_regprocedure('public.update_master(uuid,text,uuid,bigint,jsonb)') is not null then
  execute format('select version from public.%I where business_id=$1 and id=$2',t) into ver using b,entity;
  execute 'select public.update_master($1,$2,$3,$4,$5)' using b,t,entity,ver,p;
 else
  for field in select jsonb_object_keys(p) loop
   execute format('update public.%I set %I=(jsonb_populate_record(null::public.%I,$3)).%I where business_id=$1 and id=$2',t,field,t,field) using b,entity,p;
  end loop;
 end if;
end $$;
set local role authenticated;
do $$
declare
 b uuid:='e5200000-0000-0000-0000-000000000001'; cash uuid; bank uuid; wallet uuid; transfer uuid;
 op uuid:=gen_random_uuid(); p jsonb; r jsonb; saved jsonb; purchase uuid; purchase_item uuid; before_ops bigint;
  sale_op uuid:='e5600000-0000-0000-0000-000000000001'; sale_payload jsonb; sale jsonb; walk_in uuid; n bigint; balance bigint; rejected boolean;
  prefix_op uuid; prefix_payload jsonb;
begin
 r:=public.post_command(b,gen_random_uuid(),'setup','{"name":"Cash"}'); cash:=(r->>'id')::uuid;
 r:=public.post_command(b,gen_random_uuid(),'account_create','{"name":"Bank","account_type":"bank"}'); bank:=(r->>'id')::uuid;
 r:=public.post_command(b,gen_random_uuid(),'account_create','{"name":"Wallet","account_type":"wallet"}'); wallet:=(r->>'id')::uuid;
 perform pg_temp.exp_assert((select count(*) from public.financial_accounts where business_id=b)=3,'Three independent account records');
 perform public.post_command(b,gen_random_uuid(),'owner_contribution',jsonb_build_object('transaction_date','2026-12-04','financial_account_id',cash,'amount_minor',10000));
 perform pg_temp.exp_reject('expense',jsonb_build_object('transaction_date','2026-12-04','financial_account_id',bank,'amount_minor',1),'Insufficient dated funds in financial account');
 p:=jsonb_build_object('transaction_date','2026-12-04','from_account_id',cash,'to_account_id',bank,'amount_minor',3000);
 saved:=public.post_command(b,op,'account_transfer',p); transfer:=(saved->>'journal_id')::uuid;
 perform pg_temp.exp_assert(saved->>'number'='TRF-000001','Owner transfer has first business-scoped transfer number');
 perform pg_temp.exp_assert(public.post_command(b,op,'account_transfer',p)=saved,'Transfer retries return stored result');
 perform pg_temp.exp_assert((select sum(debit_minor-credit_minor) from public.journal_lines where business_id=b and financial_account_id=cash)=7000,'Cash 7000');
 perform pg_temp.exp_assert((select sum(debit_minor-credit_minor) from public.journal_lines where business_id=b and financial_account_id=bank)=3000,'Bank 3000');
 perform pg_temp.exp_assert((select sum(debit_minor-credit_minor) from public.journal_lines where business_id=b and account_key='cash')=10000,'Transfer preserves aggregate assets');
 perform public.post_command(b,gen_random_uuid(),'account_transfer_reverse',jsonb_build_object('transaction_date','2026-12-04','journal_id',transfer,'reason','Wrong account'));
 perform pg_temp.exp_reject('account_transfer_reverse',jsonb_build_object('transaction_date','2026-12-04','journal_id',transfer,'reason','Again'),'already reversed');
 perform public.post_command(b,gen_random_uuid(),'account_transfer',jsonb_build_object('transaction_date','2026-12-05','from_account_id',cash,'to_account_id',bank,'amount_minor',9000));
 perform pg_temp.exp_reject('expense',jsonb_build_object('transaction_date','2026-12-04','financial_account_id',cash,'amount_minor',1001),'Insufficient dated funds in financial account');
 perform pg_temp.exp_reject('account_transfer',p||jsonb_build_object('to_account_id',cash),'Two distinct');
 perform pg_temp.exp_reject('account_create','{"name":"X","account_type":"bank","balance_minor":500}','Unsupported payload fields');
 perform pg_temp.exp_reject('setup','{}','Financial setup already exists');
 -- Legacy corrections must retain their original account dimension.
 r:=public.post_command(b,gen_random_uuid(),'expense',jsonb_build_object('transaction_date','2026-12-05','financial_account_id',bank,'amount_minor',101));
 r:=public.post_command(b,gen_random_uuid(),'correct',jsonb_build_object('transaction_date','2026-12-05','journal_id',r->>'journal_id','reason','Duplicate'));
 perform pg_temp.exp_assert((select count(*)=1 and min(financial_account_id::text)=bank::text from public.journal_lines where business_id=b and journal_entry_id=(r->>'journal_id')::uuid and account_key='cash'),'Correction preserves bank attribution');
 perform pg_temp.exp_assert((select sum(debit_minor-credit_minor) from public.journal_lines where business_id=b and financial_account_id=bank)=9000,'Correction restores bank balance');
 r:=public.post_command(b,gen_random_uuid(),'account_transfer',jsonb_build_object('transaction_date','2026-12-05','from_account_id',bank,'to_account_id',wallet,'amount_minor',100));
 perform public.post_command(b,gen_random_uuid(),'expense',jsonb_build_object('transaction_date','2026-12-05','financial_account_id',wallet,'amount_minor',100));
 perform pg_temp.exp_reject('account_transfer_reverse',jsonb_build_object('transaction_date','2026-12-05','journal_id',r->>'journal_id','reason','Funds already spent'),'Insufficient dated funds in financial account');
 -- Weighted supplier credit: buy 3 for 300, then 2 for 400. Returning one
 -- from the first bill credits 100 but removes the current carrying cost 140.
 r:=public.post_command(b,gen_random_uuid(),'purchase','{"transaction_date":"2026-12-04","party_id":"e5300000-0000-0000-0000-000000000001","warehouse_id":"e5400000-0000-0000-0000-000000000001","items":[{"catalog_item_id":"e5500000-0000-0000-0000-000000000001","quantity_milli":3000,"unit_price_minor":100}]}');
 purchase:=(r->>'id')::uuid; purchase_item:=(r->'item_ids'->>0)::uuid;
 perform public.post_command(b,gen_random_uuid(),'purchase','{"transaction_date":"2026-12-04","party_id":"e5300000-0000-0000-0000-000000000001","warehouse_id":"e5400000-0000-0000-0000-000000000001","items":[{"catalog_item_id":"e5500000-0000-0000-0000-000000000001","quantity_milli":2000,"unit_price_minor":200}]}');
 r:=public.post_command(b,gen_random_uuid(),'purchase_return',jsonb_build_object('transaction_date','2026-12-04','purchase_id',purchase,'items',jsonb_build_array(jsonb_build_object('purchase_item_id',purchase_item,'quantity_milli',1000))));
 perform pg_temp.exp_assert((r->>'total_minor')::bigint=100 and (r->>'cost_minor')::bigint=140,'Supplier credit 100 / carrying cost 140');
 perform pg_temp.exp_assert((select sum(debit_minor-credit_minor) from public.journal_lines where business_id=b and account_key='inventory_losses')=40,'40 loss variance');
 perform pg_temp.exp_assert((select quantity_milli=4000 and inventory_value_minor=560 from public.stock_balances where business_id=b),'Stock 4 / value 560');
 perform pg_temp.exp_reject('supplier_payment',jsonb_build_object('transaction_date','2026-12-05','party_id','e5300000-0000-0000-0000-000000000001','financial_account_id',bank,'amount_minor',201,'allocations',jsonb_build_array(jsonb_build_object('document_id',purchase,'amount_minor',201))),'Allocation exceeds purchase balance after supplier credits');
 perform public.post_command(b,gen_random_uuid(),'supplier_payment',jsonb_build_object('transaction_date','2026-12-05','party_id','e5300000-0000-0000-0000-000000000001','financial_account_id',bank,'amount_minor',200,'allocations',jsonb_build_array(jsonb_build_object('document_id',purchase,'amount_minor',200))));
 r:=public.post_command(b,gen_random_uuid(),'purchase_return',jsonb_build_object('transaction_date','2026-12-05','purchase_id',purchase,'items',jsonb_build_array(jsonb_build_object('purchase_item_id',purchase_item,'quantity_milli',1000))));
 perform pg_temp.exp_assert((select sum(debit_minor-credit_minor) from public.journal_lines where business_id=b and account_key='supplier_advances')=100,'Paid bill returns become supplier advance');
 perform public.post_command(b,gen_random_uuid(),'stock_transfer','{"transaction_date":"2026-12-05","catalog_item_id":"e5500000-0000-0000-0000-000000000001","warehouse_id":"e5400000-0000-0000-0000-000000000001","destination_warehouse_id":"e5400000-0000-0000-0000-000000000002","quantity_milli":1000,"reason":"Move stock"}');
 perform pg_temp.exp_assert((select quantity_milli=1000 and inventory_value_minor=140 from public.stock_balances where business_id=b and warehouse_id='e5400000-0000-0000-0000-000000000002'),'Transfer receives exact carrying value');
 perform public.post_command(b,gen_random_uuid(),'stock_reconcile','{"transaction_date":"2026-12-05","catalog_item_id":"e5500000-0000-0000-0000-000000000001","warehouse_id":"e5400000-0000-0000-0000-000000000001","quantity_milli":1000,"reason":"Count"}');
 perform public.post_command(b,gen_random_uuid(),'stock_adjust','{"transaction_date":"2026-12-05","catalog_item_id":"e5500000-0000-0000-0000-000000000001","warehouse_id":"e5400000-0000-0000-0000-000000000001","quantity_milli":1000,"unit_cost_minor":50,"reason":"Found"}');
 perform pg_temp.exp_assert((select sum(quantity_milli)=3000 and sum(inventory_value_minor)=330 from public.stock_balances where business_id=b),'Reconcile / found stock final 3 / 330');
 perform pg_temp.exp_assert((select sum(debit_minor-credit_minor) from public.journal_lines where business_id=b and account_key='inventory')=330,'Inventory ledger equals stock value');
 select count(*) into before_ops from public.operations where business_id=b;
 perform pg_temp.exp_reject('stock_transfer','{"transaction_date":"2026-12-04","catalog_item_id":"e5500000-0000-0000-0000-000000000001","warehouse_id":"e5400000-0000-0000-0000-000000000001","destination_warehouse_id":"e5400000-0000-0000-0000-000000000002","quantity_milli":1000,"reason":"Backdate"}','Stock cannot predate');
 perform pg_temp.exp_assert((select count(*) from public.operations where business_id=b)=before_ops,'Rejected command is atomic');
 perform pg_temp.exp_assert(not exists(select 1 from public.journal_entries e join public.journal_lines l on l.business_id=e.business_id and l.journal_entry_id=e.id where e.business_id=b group by e.id having sum(l.debit_minor)<>sum(l.credit_minor) or e.state<>'posted'),'All journals balanced / posted');
 perform pg_temp.exp_assert(not exists(select 1 from public.journal_lines where business_id=b and account_key='cash' and financial_account_id is null),'Every cash line attributed');
 -- Opening inventory is capital, never adjustment income, and must precede
 -- every movement for this product/warehouse (not merely a currently zero balance).
 r:=public.post_command(b,gen_random_uuid(),'opening_stock','{"transaction_date":"2026-12-06","catalog_item_id":"e5500000-0000-0000-0000-000000000002","warehouse_id":"e5400000-0000-0000-0000-000000000001","quantity_milli":3000,"unit_cost_minor":1000,"reason":"Migration count"}');
 perform pg_temp.exp_assert((r->>'total_minor')::bigint=3000,'Opening inventory value 3000');
 perform pg_temp.exp_assert((select sum(credit_minor-debit_minor) from public.journal_lines where business_id=b and journal_entry_id=(r->>'journal_id')::uuid and account_key='owner_equity')=3000,'Opening stock credits equity');
 perform pg_temp.exp_assert(not exists(select 1 from public.journal_lines where business_id=b and journal_entry_id=(r->>'journal_id')::uuid and account_key='other_income'),'Opening stock creates no income');
 perform pg_temp.exp_reject('opening_stock','{"transaction_date":"2026-12-06","catalog_item_id":"e5500000-0000-0000-0000-000000000002","warehouse_id":"e5400000-0000-0000-0000-000000000001","quantity_milli":1000,"unit_cost_minor":1,"reason":"Again"}','precede all');
 r:=public.post_command(b,gen_random_uuid(),'opening_stock','{"transaction_date":"2026-12-06","catalog_item_id":"e5500000-0000-0000-0000-000000000002","warehouse_id":"e5400000-0000-0000-0000-000000000002","quantity_milli":1000,"unit_cost_minor":0,"reason":"Zero carrying value"}');
 perform pg_temp.exp_assert(r->>'journal_id' is null and (r->>'total_minor')::bigint=0,'Zero-value opening stock has no fake money journal');
 perform pg_temp.exp_assert((select quantity_milli=1000 and inventory_value_minor=0 from public.stock_balances where business_id=b and catalog_item_id='e5500000-0000-0000-0000-000000000002' and warehouse_id='e5400000-0000-0000-0000-000000000002'),'Zero-cost opening quantity is tracked');
 r:=public.post_command(b,gen_random_uuid(),'stock_reconcile','{"transaction_date":"2026-12-06","catalog_item_id":"e5500000-0000-0000-0000-000000000002","warehouse_id":"e5400000-0000-0000-0000-000000000002","quantity_milli":0,"reason":"Clear zero-cost stock"}');
 perform pg_temp.exp_assert(r->>'journal_id' is null and (r->>'total_minor')::bigint=0,'Zero-value reconciliation has no fake money journal');
 -- Same independent constants as the local exclusive-tax domain vector:
 -- 20000 gross - 2000 line discount - 500 document discount + 2625 tax + 200 shipping.
 sale_payload:=jsonb_build_object('transaction_date','2026-12-06','financial_account_id',wallet,'warehouse_id','e5400000-0000-0000-0000-000000000001',
  'document_discount_minor',500,'shipping_minor',200,'items',jsonb_build_array(jsonb_build_object('catalog_item_id','e5500000-0000-0000-0000-000000000002','quantity_milli',2000,'unit_price_minor',10000,'discount',jsonb_build_object('kind','percentage','value',1000),'tax_rate_bps',1500)));
 perform pg_temp.exp_reject('cash_sale',sale_payload||jsonb_build_object('items',jsonb_build_array(sale_payload->'items'->0,
  jsonb_build_object('catalog_item_id','e5500000-0000-0000-0000-000000000004','quantity_milli',1000,'unit_price_minor',1000))),'Insufficient stock');
 perform pg_temp.exp_assert(not exists(select 1 from public.customers where business_id=b and is_walk_in),'First failed cash sale rolls back synthetic walk-in creation');
 perform pg_temp.exp_assert((select quantity_milli=3000 and inventory_value_minor=3000 from public.stock_balances where business_id=b and catalog_item_id='e5500000-0000-0000-0000-000000000002' and warehouse_id='e5400000-0000-0000-0000-000000000001'),'First failed cash sale restores opening stock');
  select count(*) into before_ops from public.operations where business_id=b;
 sale:=public.post_command(b,sale_op,'cash_sale',sale_payload); walk_in:=(sale->>'party_id')::uuid;
 perform pg_temp.exp_assert(sale->>'number'='INV-000001' and sale->>'payment_number'='REC-000001','Failed sale did not consume invoice/receipt numbers');
 perform pg_temp.exp_assert(sale->>'invoice_operation_id'='654eddd4-79cf-9949-1179-bb33bb1fccdc' and sale->>'receipt_operation_id'='62070e4b-ea2c-a83d-9c2f-7d066104fb41','Stable derived child UUID constants');
 perform pg_temp.exp_assert((sale->>'total_minor')::bigint=20325 and (sale->>'cost_minor')::bigint=2000,'Cash sale total 20325 / cost 2000');
 perform pg_temp.exp_assert((select count(*) from public.operations where business_id=b)=before_ops+3,'Atomic sale parent plus invoice and receipt children');
 perform pg_temp.exp_assert((select is_walk_in and name='Walk-in sales' from public.customers where business_id=b and id=walk_in),'Controlled walk-in customer');
 perform pg_temp.exp_assert((select sum(debit_minor-credit_minor) from public.journal_lines where business_id=b and party_id=walk_in and account_key='accounts_receivable')=0,'Walk-in sale leaves no receivable');
 perform pg_temp.exp_assert(not exists(select 1 from public.journal_lines where business_id=b and party_id=walk_in and account_key='customer_advances'),'Exact cash sale creates no phantom advance');
 perform pg_temp.exp_assert((select sum(debit_minor-credit_minor) from public.journal_lines where business_id=b and financial_account_id=wallet)=20325,'Full receipt goes into selected wallet');
 perform pg_temp.exp_assert((select amount_minor=20325 and financial_account_id=wallet from public.payments where business_id=b and id=(sale->>'payment_id')::uuid),'Receipt amount is the server invoice total');
 perform pg_temp.exp_assert((select amount_minor=20325 from public.payment_allocations where business_id=b and payment_id=(sale->>'payment_id')::uuid and document_id=(sale->>'id')::uuid),'Full receipt allocated to child invoice');
 perform pg_temp.exp_assert((select gross_minor=20000 and item_discount_minor=2000 and document_discount_minor=500 and subtotal_minor=17500 and tax_minor=2625 and total_minor=20125 from public.financial_document_items where business_id=b and document_id=(sale->>'id')::uuid),'Exact exclusive line pricing snapshots');
 perform pg_temp.exp_assert(public.post_command(b,sale_op,'cash_sale',sale_payload)=sale,'Cash sale retry returns identical child IDs and result');
 perform pg_temp.exp_assert((select count(*) from public.operations where business_id=b)=before_ops+3,'Cash sale retry has no child duplication');
 perform pg_temp.exp_assert((select count(*) from public.financial_audit where business_id=b and (operation_id=sale_op or parent_operation_id=sale_op))=3,'Cash sale audit links exactly one parent and two children');
 perform pg_temp.exp_assert((select result_snapshot=sale and document_number='INV-000001' from public.financial_audit where business_id=b and operation_id=sale_op),'Audit stores the sealed first response including numbers');
 -- A client-reserved derived ID is a collision, never a child to adopt.
 perform public.post_command(b,'78a37d15-d733-8bff-3108-fea3794dfe83','owner_contribution',jsonb_build_object('transaction_date','2026-12-06','financial_account_id',bank,'amount_minor',1));
 select count(*) into before_ops from public.operations where business_id=b;
 rejected:=false;
 begin perform public.post_command(b,'e5600000-0000-0000-0000-000000000002','cash_sale',sale_payload);
 exception when others then rejected:=position('Cash-sale child operation identifier collision' in sqlerrm)>0; end;
 perform pg_temp.exp_assert(rejected and (select count(*) from public.operations where business_id=b)=before_ops,'Derived child collision atomically rejects parent');
 rejected:=false;
 begin perform public.post_command(b,sale_op,'cash_sale',sale_payload||'{"shipping_minor":201}');
 exception when others then rejected:=position('Idempotency key collision' in sqlerrm)>0; end;
 perform pg_temp.exp_assert(rejected,'Cash-sale parent retry remains bound to exact payload');
  -- Walk-in cannot be repurposed as a credit customer or edited by a client.
 perform pg_temp.exp_reject('invoice',(sale_payload-'financial_account_id')||jsonb_build_object('party_id',walk_in),'Walk-in invoices require atomic cash_sale');
 rejected:=false;
  begin perform pg_temp.exp_master_patch(b,'customers',walk_in,'{"name":"Repurposed"}');
 exception when others then rejected:=position('Walk-in customer is server controlled' in sqlerrm)>0; end;
 perform pg_temp.exp_assert(rejected,'Walk-in customer cannot be repurposed');
 -- Inclusive service sale reuses the controlled customer. 11500 includes 1500
 -- tax; an untaxed 500 charge makes the settled total 12000.
 r:=public.post_command(b,gen_random_uuid(),'cash_sale',jsonb_build_object('transaction_date','2026-12-06','financial_account_id',wallet,'warehouse_id','e5400000-0000-0000-0000-000000000001',
  'additional_charges',jsonb_build_array(jsonb_build_object('amount_minor',500)),
  'items',jsonb_build_array(jsonb_build_object('catalog_item_id','e5500000-0000-0000-0000-000000000005','quantity_milli',1000,'unit_price_minor',11500,'tax_rate_bps',1500,'tax_inclusive',true))));
 perform pg_temp.exp_assert((r->>'total_minor')::bigint=12000 and (r->>'party_id')::uuid=walk_in,'Inclusive cash sale 12000 / same walk-in');
 perform pg_temp.exp_assert((select tax_minor=1500 and subtotal_minor=10000 and charges_minor=500 from public.financial_documents where business_id=b and id=(r->>'id')::uuid),'Inclusive tax 1500 extracted once');
 -- After master parity 006, omitted invoice tax uses the catalog default, as
 -- invoiceService does. Explicit zero still overrides that default.
 if exists(select 1 from pg_attribute where attrelid='public.catalog_items'::regclass and attname='tax_rate_bps' and not attisdropped) then
  perform pg_temp.exp_master_patch(b,'catalog_items','e5500000-0000-0000-0000-000000000005','{"tax_rate_bps":1500}');
  r:=public.post_command(b,gen_random_uuid(),'cash_sale',jsonb_build_object('transaction_date','2026-12-06','financial_account_id',wallet,'warehouse_id','e5400000-0000-0000-0000-000000000001',
   'items',jsonb_build_array(jsonb_build_object('catalog_item_id','e5500000-0000-0000-0000-000000000005','quantity_milli',1000,'unit_price_minor',100))));
  perform pg_temp.exp_assert((r->>'total_minor')::bigint=115,'Omitted invoice tax uses 1500 bps catalog default');
  r:=public.post_command(b,gen_random_uuid(),'cash_sale',jsonb_build_object('transaction_date','2026-12-06','financial_account_id',wallet,'warehouse_id','e5400000-0000-0000-0000-000000000001',
   'items',jsonb_build_array(jsonb_build_object('catalog_item_id','e5500000-0000-0000-0000-000000000005','quantity_milli',1000,'unit_price_minor',100,'tax_rate_bps',0))));
  perform pg_temp.exp_assert((r->>'total_minor')::bigint=100,'Explicit zero overrides catalog tax');
  perform pg_temp.exp_master_patch(b,'catalog_items','e5500000-0000-0000-0000-000000000005','{"tax_rate_bps":0}');
 end if;
 -- Fail after an earlier line would have issued valid stock. The entire parent,
 -- children, stock issue and cash receipt must disappear together.
 select count(*) into before_ops from public.operations where business_id=b;
 select sum(debit_minor-credit_minor) into balance from public.journal_lines where business_id=b and financial_account_id=wallet;
 perform pg_temp.exp_reject('cash_sale',jsonb_build_object('transaction_date','2026-12-06','financial_account_id',wallet,'warehouse_id','e5400000-0000-0000-0000-000000000001',
  'items',jsonb_build_array(jsonb_build_object('catalog_item_id','e5500000-0000-0000-0000-000000000002','quantity_milli',1000,'unit_price_minor',1),jsonb_build_object('catalog_item_id','e5500000-0000-0000-0000-000000000004','quantity_milli',1000,'unit_price_minor',1))),'Insufficient stock');
 perform pg_temp.exp_assert((select count(*) from public.operations where business_id=b)=before_ops,'Failed cash sale removes parent and children');
 perform pg_temp.exp_assert((select quantity_milli=1000 and inventory_value_minor=1000 from public.stock_balances where business_id=b and catalog_item_id='e5500000-0000-0000-0000-000000000002' and warehouse_id='e5400000-0000-0000-0000-000000000001'),'Failed cash sale restores earlier stock issue');
 perform pg_temp.exp_assert((select sum(debit_minor-credit_minor) from public.journal_lines where business_id=b and financial_account_id=wallet)=balance,'Failed cash sale leaves wallet unchanged');
 perform pg_temp.exp_reject('cash_sale',sale_payload||'{"amount_minor":1}','Unsupported payload fields');
 -- Equal eligible values deliberately exercise largest-remainder tie breaking.
 -- Each gross 115, percentage discount rounds 11.5 up to 12. A document
 -- discount of 3 allocates 2 to A, 1 to B: inclusive totals 101 and 102.
 -- Taxed shipping 10+1 and inclusive charge 11 allocate landed costs 11/11.
 r:=public.post_command(b,gen_random_uuid(),'purchase','{"transaction_date":"2026-12-06","party_id":"e5300000-0000-0000-0000-000000000001","warehouse_id":"e5400000-0000-0000-0000-000000000001","document_discount_minor":3,"shipping":{"amount_minor":10,"tax_rate_bps":1000},"additional_charges":[{"amount_minor":11,"tax_rate_bps":1000,"tax_inclusive":true}],"items":[{"catalog_item_id":"e5500000-0000-0000-0000-000000000004","quantity_milli":1000,"unit_price_minor":115,"discount_bps":1000,"tax_rate_bps":1500,"tax_inclusive":true},{"catalog_item_id":"e5500000-0000-0000-0000-000000000003","quantity_milli":1000,"unit_price_minor":115,"discount_bps":1000,"tax_rate_bps":1500,"tax_inclusive":true}]}');
 purchase:=(r->>'id')::uuid;
 perform pg_temp.exp_assert((select snapshot_status='captured' and business_snapshot->>'currency_code'='PKR' and party_snapshot->>'name'='Supplier' and warehouse_snapshot->>'name'='Source' from public.financial_documents where business_id=b and id=purchase),'Document captures currency, party and warehouse names');
 perform pg_temp.exp_assert((r->>'total_minor')::bigint=225 and (r->>'cost_minor')::bigint=225,'Inclusive landed purchase total / cost 225');
 perform pg_temp.exp_assert((select gross_minor=230 and item_discount_minor=24 and document_discount_minor=3 and subtotal_minor=177 and tax_minor=28 and shipping_minor=11 and charges_minor=11 and charge_tax_minor=2 from public.financial_documents where business_id=b and id=purchase),'Purchase pricing and charge tax exact totals');
 perform pg_temp.exp_assert((select document_discount_minor=2 and subtotal_minor=88 and tax_minor=13 and landed_charges_minor=11 and total_minor=112 and cost_minor=112 from public.financial_document_items where business_id=b and document_id=purchase and catalog_item_id='e5500000-0000-0000-0000-000000000003'),'First UUID wins discount remainder / landed A 112');
 perform pg_temp.exp_assert((select document_discount_minor=1 and subtotal_minor=89 and tax_minor=13 and landed_charges_minor=11 and total_minor=113 and cost_minor=113 from public.financial_document_items where business_id=b and document_id=purchase and catalog_item_id='e5500000-0000-0000-0000-000000000004'),'Second line landed B 113');
 select id into purchase_item from public.financial_document_items where business_id=b and document_id=purchase and catalog_item_id='e5500000-0000-0000-0000-000000000003';
 perform pg_temp.exp_assert((select snapshot_status='captured' and catalog_snapshot->>'name'='Pricing A' and catalog_snapshot->>'sku'='EXP-A' and catalog_snapshot->>'kind'='product' and tax_rate_bps=1500 and tax_inclusive from public.financial_document_items where business_id=b and id=purchase_item),'Item captures name, SKU, kind and actual tax pricing');
 if to_regclass('public.units') is not null then
  perform pg_temp.exp_assert((select catalog_snapshot->'unit'->>'name'='Original unit' from public.financial_document_items where business_id=b and id=purchase_item),'Catalog unit name captured at posting');
  if to_regprocedure('public.update_master(uuid,text,uuid,bigint,jsonb)') is not null then
   rejected:=false;
   begin update public.customers set name='Repurposed' where business_id=b and id=walk_in;
   exception when insufficient_privilege then rejected:=sqlstate='42501'; end;
   perform pg_temp.exp_assert(rejected,'Direct client walk-in edit denied with 42501');
  end if;
  rejected:=false;
  begin perform pg_temp.exp_master_patch(b,'units','e5700000-0000-0000-0000-000000000001','{"name":"Renamed unit"}');
  exception when others then rejected:=position('Unit meaning is fixed after financial history' in sqlerrm)>0; end;
  perform pg_temp.exp_assert(rejected,'Unit meaning remains protected after posting');
 end if;
 perform pg_temp.exp_master_patch(b,'suppliers','e5300000-0000-0000-0000-000000000001','{"name":"Renamed supplier"}');
 perform pg_temp.exp_master_patch(b,'catalog_items','e5500000-0000-0000-0000-000000000003','{"name":"Renamed product","sku":"RENAMED-A"}');
 r:=public.post_command(b,gen_random_uuid(),'purchase_return',jsonb_build_object('transaction_date','2026-12-06','purchase_id',purchase,'items',jsonb_build_array(jsonb_build_object('purchase_item_id',purchase_item,'quantity_milli',1000))));
 perform pg_temp.exp_assert((r->>'total_minor')::bigint=112 and (r->>'cost_minor')::bigint=112,'Purchase return preserves landed supplier credit and carrying cost');
 perform pg_temp.exp_assert((select snapshot_status='inherited' and party_snapshot->>'name'='Supplier' and business_snapshot->>'currency_code'='PKR' from public.financial_documents where business_id=b and id=(r->>'id')::uuid),'Return inherits original party/currency rather than live renamed master');
 perform pg_temp.exp_assert((select snapshot_status='inherited' and catalog_snapshot->>'name'='Pricing A' and catalog_snapshot->>'sku'='EXP-A' and tax_rate_bps=1500 and tax_inclusive from public.financial_document_items where business_id=b and document_id=(r->>'id')::uuid),'Return inherits original catalog and tax snapshots');
 if to_regclass('public.units') is not null then
  perform pg_temp.exp_assert((select catalog_snapshot->'unit'->>'name'='Original unit' from public.financial_document_items where business_id=b and document_id=(r->>'id')::uuid),'Return retains original unit name after rename');
 end if;
 perform pg_temp.exp_reject('cash_sale',jsonb_set(sale_payload,'{items,0,discount}', '{"kind":"percentage","value":10001}'),'Invalid line discount');
 perform pg_temp.exp_reject('cash_sale',sale_payload||'{"document_discount_minor":20001}','Document discount exceeds');
 perform pg_temp.exp_reject('cash_sale',sale_payload||'{"shipping":{"amount_minor":1,"client_total":2}}','Choose one shipping representation');
 perform pg_temp.exp_reject('cash_sale',(sale_payload-'shipping_minor')||'{"shipping":{"amount_minor":1,"client_total":2}}','Unsupported payload fields');
 perform pg_temp.exp_assert(not has_table_privilege('authenticated','app_private.financial_walk_in_customers','SELECT,INSERT,UPDATE,DELETE')
  and not has_table_privilege('authenticated','app_private.financial_command_children','SELECT,INSERT,UPDATE,DELETE'),'Walk-in mapping / child namespace inaccessible');
 perform pg_temp.exp_assert(not has_function_privilege('authenticated','app_private.financial_post_priced_document(uuid,uuid,text,jsonb)','EXECUTE')
  and not has_function_privilege('authenticated','app_private.financial_derived_uuid(uuid,uuid,text)','EXECUTE'),'New financial internals inaccessible');
 perform public.post_command(b,gen_random_uuid(),'period_close','{"start_date":"2026-12-07","end_date":"2026-12-07","reason":"Closed day","confirmation":"CLOSE 2026-12-07 2026-12-07"}');
 perform pg_temp.exp_reject('cash_sale',sale_payload||'{"transaction_date":"2026-12-07"}','Accounting period is closed');
 perform set_config('request.jwt.claim.sub','e5100000-0000-0000-0000-000000000002',true);
 perform pg_temp.exp_reject('opening_stock','{}','Owner or admin required');
 perform pg_temp.exp_reject('account_transfer',jsonb_build_object('transaction_date','2026-12-06','from_account_id',cash,'to_account_id',bank,'amount_minor',1),'Owner or admin required');
 perform pg_temp.exp_reject('account_transfer_reverse','{}','Owner or admin required');
 r:=public.post_command(b,gen_random_uuid(),'cash_sale',jsonb_build_object('transaction_date','2026-12-06','financial_account_id',wallet,'warehouse_id','e5400000-0000-0000-0000-000000000001',
  'items',jsonb_build_array(jsonb_build_object('catalog_item_id','e5500000-0000-0000-0000-000000000005','quantity_milli',1000,'unit_price_minor',1))));
 perform pg_temp.exp_assert((r->>'total_minor')::bigint=1 and (r->>'party_id')::uuid=walk_in,'Posting member may complete exact-settled cash sale');
 perform set_config('request.jwt.claim.sub','e5100000-0000-0000-0000-000000000001',true);
 perform pg_temp.exp_reject('account_transfer_reversal','{}','Unsupported command');
 perform pg_temp.exp_assert((select count(*) from public.financial_audit where business_id=b)=(select count(*) from public.operations where business_id=b and result is not null),'Exactly one audit record per completed operation / no failed-command audit');
 perform pg_temp.exp_assert(not has_table_privilege('authenticated','public.financial_audit','INSERT,UPDATE,DELETE')
  and not has_function_privilege('authenticated','app_private.financial_next_number(uuid,text)','EXECUTE'),'Audit and numbering cannot be forged by clients');
 if to_regclass('public.business_settings') is not null then
  select count(*)+1 into n from public.financial_documents where business_id=b and kind='invoice';
  execute 'select public.create_master($1,''business_settings'',$2,$3)' using b,'e5800000-0000-0000-0000-000000000001'::uuid,
   '{"key":"invoice_preferences","value_json":{"prefix":"SALE"}}'::jsonb;
  execute 'select public.create_master($1,''business_settings'',$2,$3)' using b,'e5800000-0000-0000-0000-000000000002'::uuid,
   '{"key":"business_profile","value_json":{"address":"Original business address","ntn":"ORIGINAL-TAX"}}'::jsonb;
  perform pg_temp.exp_master_patch(b,'customers','e5300000-0000-0000-0000-000000000002','{"address":"Original customer address"}');
   prefix_payload:=jsonb_build_object('transaction_date','2026-12-06','party_id','e5300000-0000-0000-0000-000000000002','financial_account_id',wallet,
   'warehouse_id','e5400000-0000-0000-0000-000000000001','items',jsonb_build_array(jsonb_build_object('catalog_item_id','e5500000-0000-0000-0000-000000000005','quantity_milli',1000,'unit_price_minor',100)));
   prefix_op:=gen_random_uuid(); r:=public.post_command(b,prefix_op,'cash_sale',prefix_payload);
  perform pg_temp.exp_assert(r->>'number'='SALE-'||lpad(n::text,6,'0') and not (r->>'walk_in')::boolean,'Custom prefix continues existing counter and supplied customer cash sale');
  perform pg_temp.exp_assert((select business_snapshot->'profile'->>'address'='Original business address' and business_snapshot->'profile'->>'ntn'='ORIGINAL-TAX'
   and party_snapshot->>'address'='Original customer address' from public.financial_documents where business_id=b and id=(r->>'id')::uuid),'Profile tax/address and party address captured');
  perform pg_temp.exp_master_patch(b,'business_settings','e5800000-0000-0000-0000-000000000001','{"value_json":{"prefix":"NEXT"}}');
  perform pg_temp.exp_master_patch(b,'business_settings','e5800000-0000-0000-0000-000000000002','{"value_json":{"address":"Changed address","ntn":"NEW-TAX"}}');
  perform pg_temp.exp_master_patch(b,'customers','e5300000-0000-0000-0000-000000000002','{"address":"Changed customer address"}');
   perform pg_temp.exp_assert(public.post_command(b,prefix_op,'cash_sale',prefix_payload)=r,'Prefix and master edits cannot alter committed retry');
  perform pg_temp.exp_assert((select business_snapshot->'profile'->>'ntn'='ORIGINAL-TAX' and party_snapshot->>'address'='Original customer address'
   from public.financial_documents where business_id=b and id=(r->>'id')::uuid),'Original tax/address snapshots survive master edits');
   r:=public.post_command(b,gen_random_uuid(),'cash_sale',prefix_payload);
  perform pg_temp.exp_assert(r->>'number'='NEXT-'||lpad((n+1)::text,6,'0'),'Changing invoice prefix never resets counter');
 end if;
 perform pg_temp.exp_assert(not exists(select 1 from public.journal_entries e join public.journal_lines l on l.business_id=e.business_id and l.journal_entry_id=e.id where e.business_id=b group by e.id having sum(l.debit_minor)<>sum(l.credit_minor) or e.state<>'posted'),'All expanded journals balanced / posted');
 -- A historical retry survives archival, fresh work does not.
 perform public.set_business_archived(b,true,(select version from public.businesses where id=b),'End fixture');
 perform pg_temp.exp_assert(public.post_command(b,op,'account_transfer',p)=saved,'Stored retry survives archived business');
 perform pg_temp.exp_assert(public.post_command(b,sale_op,'cash_sale',sale_payload)=sale,'Atomic cash sale retry survives archive');
 perform pg_temp.exp_reject('account_create','{"name":"Late","account_type":"cash"}','Business is archived');
 raise notice 'Financial expansion account, transfer, dated funds, stock, supplier credit and retry assertions passed';
end $$;
reset role;
set local role authenticated;
do $$ declare b uuid:='e5200000-0000-0000-0000-000000000002'; r jsonb; cash uuid; begin
 r:=public.post_command(b,gen_random_uuid(),'setup','{"name":"Other cash"}'); cash:=(r->>'id')::uuid;
 r:=public.post_command(b,gen_random_uuid(),'cash_sale',jsonb_build_object('transaction_date','2026-12-06','financial_account_id',cash,
  'warehouse_id','e5400000-0000-0000-0000-000000000003','items',jsonb_build_array(jsonb_build_object('catalog_item_id','e5500000-0000-0000-0000-000000000006','quantity_milli',1000,'unit_price_minor',100))));
 perform pg_temp.exp_assert(r->>'number'='INV-000001' and r->>'payment_number'='REC-000001','Business counters and prefix preferences are isolated');
 perform pg_temp.exp_assert((select business_snapshot->>'currency_code'='USD' from public.financial_documents where business_id=b and id=(r->>'id')::uuid),'Currency snapshot is scoped to the posting business');
end $$;
reset role;
-- Check immutable metadata as a privileged writer too, beyond client grant denial.
do $$ declare blocked boolean:=false; b uuid:='e5200000-0000-0000-0000-000000000001'; begin
 begin update public.financial_documents set document_number='FORGED' where business_id=b;
 exception when others then blocked:=position('Document number and snapshots are immutable' in sqlerrm)>0; end;
 perform pg_temp.exp_assert(blocked,'Server document numbers immutable');
 blocked:=false;
 begin update public.financial_documents set party_snapshot='{"name":"Forged"}' where business_id=b;
 exception when others then blocked:=position('Document number and snapshots are immutable' in sqlerrm)>0; end;
 perform pg_temp.exp_assert(blocked,'Document master snapshots immutable');
 blocked:=false;
 begin update public.operations set result=result||'{"number":"FORGED"}' where business_id=b and result is not null;
 exception when others then blocked:=position('Completed operation result is immutable' in sqlerrm)>0; end;
 perform pg_temp.exp_assert(blocked,'Completed result including numbers immutable');
 blocked:=false;
 begin update public.financial_audit set command='forged' where business_id=b;
 exception when others then blocked:=position('Financial history is append-only' in sqlerrm)>0; end;
 perform pg_temp.exp_assert(blocked,'Dedicated financial audit append-only');
end $$;
set constraints all immediate;
rollback;
