-- From the repository root, run psql -v ON_ERROR_STOP=1 -f api/supabase/tests/reporting.sql after migrations 001..008.
-- Independent, rollback-only fixture; expected totals are calculated here by hand.
begin;
insert into auth.users(id,email) values
 ('e1000000-0000-0000-0000-000000000001','report-owner@example.test'),
 ('e1000000-0000-0000-0000-000000000002','report-outsider@example.test'),
 ('e1000000-0000-0000-0000-000000000003','report-member@example.test');
insert into public.businesses(id,name,owner_user_id) values
 ('e2000000-0000-0000-0000-000000000001','Report fixture','e1000000-0000-0000-0000-000000000001');
insert into public.business_members(business_id,user_id,role) values
 ('e2000000-0000-0000-0000-000000000001','e1000000-0000-0000-0000-000000000001','owner'),
 ('e2000000-0000-0000-0000-000000000001','e1000000-0000-0000-0000-000000000003','member');
set local role authenticated;
select set_config('request.jwt.claim.sub','e1000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
insert into public.customers(id,business_id,name) values
 ('e3000000-0000-0000-0000-000000000001','e2000000-0000-0000-0000-000000000001','Customer'),
 ('e3000000-0000-0000-0000-000000000002','e2000000-0000-0000-0000-000000000001','Opening customer'),
 ('e3000000-0000-0000-0000-000000000003','e2000000-0000-0000-0000-000000000001','Advance customer');
insert into public.suppliers(id,business_id,name) values
 ('e4000000-0000-0000-0000-000000000001','e2000000-0000-0000-0000-000000000001','Supplier');
insert into public.warehouses(id,business_id,name) values
 ('e5000000-0000-0000-0000-000000000001','e2000000-0000-0000-0000-000000000001','Warehouse');
insert into public.catalog_items(id,business_id,name,kind) values
 ('e6000000-0000-0000-0000-000000000001','e2000000-0000-0000-0000-000000000001','Product','product'),
 ('e6000000-0000-0000-0000-000000000002','e2000000-0000-0000-0000-000000000001','Service','service');
create function pg_temp.assert_report(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAILED: %',label; end if; end $$;
do $$
declare b uuid:='e2000000-0000-0000-0000-000000000001'; account uuid; bank uuid; purchase uuid; invoice uuid;
 item uuid; opening uuid; r jsonb; expense_journal uuid; ledger jsonb; n integer;
begin
 r:=public.post_command(b,gen_random_uuid(),'setup','{"name":"Cash"}'); account:=(r->>'id')::uuid;
 perform public.post_command(b,gen_random_uuid(),'owner_contribution',jsonb_build_object('transaction_date','2026-12-04','financial_account_id',account,'amount_minor',10000000));
 r:=public.post_command(b,gen_random_uuid(),'purchase','{"transaction_date":"2026-12-04","party_id":"e4000000-0000-0000-0000-000000000001","warehouse_id":"e5000000-0000-0000-0000-000000000001","items":[{"catalog_item_id":"e6000000-0000-0000-0000-000000000001","quantity_milli":100000,"unit_price_minor":80000}]}'); purchase:=(r->>'id')::uuid;
 r:=public.post_command(b,gen_random_uuid(),'invoice','{"transaction_date":"2026-12-04","party_id":"e3000000-0000-0000-0000-000000000001","warehouse_id":"e5000000-0000-0000-0000-000000000001","items":[{"catalog_item_id":"e6000000-0000-0000-0000-000000000001","quantity_milli":10000,"unit_price_minor":120000}]}');
 invoice:=(r->>'id')::uuid; item:=(r->'item_ids'->>0)::uuid;
 perform public.post_command(b,gen_random_uuid(),'receipt',jsonb_build_object('transaction_date','2026-12-04','party_id','e3000000-0000-0000-0000-000000000001','financial_account_id',account,'amount_minor',1200000,'allocations',jsonb_build_array(jsonb_build_object('document_id',invoice,'amount_minor',1200000))));
 perform public.post_command(b,gen_random_uuid(),'supplier_payment',jsonb_build_object('transaction_date','2026-12-04','party_id','e4000000-0000-0000-0000-000000000001','financial_account_id',account,'amount_minor',2000000,'allocations',jsonb_build_array(jsonb_build_object('document_id',purchase,'amount_minor',2000000))));
 perform public.post_command(b,gen_random_uuid(),'expense',jsonb_build_object('transaction_date','2026-12-04','financial_account_id',account,'amount_minor',150000));
 perform public.post_command(b,gen_random_uuid(),'sales_return',jsonb_build_object('transaction_date','2026-12-04','invoice_id',invoice,'items',jsonb_build_array(jsonb_build_object('invoice_item_id',item,'quantity_milli',2000,'restock',true))));
 perform public.post_command(b,gen_random_uuid(),'refund',jsonb_build_object('transaction_date','2026-12-04','party_type','customer','party_id','e3000000-0000-0000-0000-000000000001','financial_account_id',account,'amount_minor',240000));
 r:=public.cloud_report(b,'inventory',null,'2026-12-04');
 perform pg_temp.assert_report(r#>>'{data,stocks,0,quantity_milli}'='92000' and r#>>'{data,value_minor}'='7360000','92 units / 73600 inventory');
 r:=public.cloud_report(b,'profit_loss','2026-12-04','2026-12-04');
 perform pg_temp.assert_report(r#>>'{data,revenue_minor}'='960000' and r#>>'{data,profit_minor}'='170000','9600 revenue / 1700 profit');
 perform pg_temp.assert_report(jsonb_typeof(r#>'{data,profit_minor}')='string','Money is a decimal string');
 r:=public.cloud_report(b,'balance_sheet','2026-12-04','2026-12-04');
 perform pg_temp.assert_report(r#>>'{data,assets_minor}'='16170000' and r#>>'{data,liabilities_minor}'='6000000'
  and r#>>'{data,equity_including_accumulated_profit_minor}'='10170000' and r#>>'{data,difference_minor}'='0','Balance sheet totals');
 r:=public.cloud_report(b,'financial_account_balances',null,'2026-12-04');
 perform pg_temp.assert_report(r#>>'{data,accounts,0,balance_minor}'='8810000','88100 cash');
 perform pg_temp.assert_report(public.cloud_report(b,'purchase_summary',null,'2026-12-04')#>>'{data,purchase_minor}'='8000000','Purchase summary excludes payments');
 perform pg_temp.assert_report(public.cloud_report(b,'sales_summary',null,'2026-12-04')#>>'{data,net_sales_minor}'='960000','Net sales exclude tax and cost');
 r:=public.cloud_report(b,'trial_balance',null,'2026-12-04');
 perform pg_temp.assert_report(r#>>'{data,difference_minor}'='0','Trial balance balances');
 perform pg_temp.assert_report(public.cloud_report(b,'profit_loss','2026-12-05','2026-12-05')#>>'{data,profit_minor}'='0','Period excludes preceding activity');
 perform pg_temp.assert_report(public.cloud_report(b,'balance_sheet','2026-12-05','2026-12-05')#>>'{data,assets_minor}'='16170000','Balances include preceding activity');
 perform pg_temp.assert_report(public.cloud_report(b,'inventory',null,'2026-12-03')#>>'{data,value_minor}'='0','As-of excludes future movements');
 r:=public.reconcile_business(b);
 perform pg_temp.assert_report((r->>'ok')::boolean,'Clean fixture reconciles: '||r::text);
 -- A later dated reversal remains visible; period and as-of values use its date.
 r:=public.post_command(b,gen_random_uuid(),'expense',jsonb_build_object('transaction_date','2026-12-05','financial_account_id',account,'amount_minor',101));
 expense_journal:=(r->>'journal_id')::uuid;
 perform public.post_command(b,gen_random_uuid(),'correct',jsonb_build_object('transaction_date','2026-12-06','journal_id',expense_journal,'reason','Duplicate'));
 perform pg_temp.assert_report(public.cloud_report(b,'profit_loss','2026-12-05','2026-12-05')#>>'{data,profit_minor}'='-101','Original visible before reversal');
 perform pg_temp.assert_report(public.cloud_report(b,'profit_loss','2026-12-06','2026-12-06')#>>'{data,profit_minor}'='101','Reversal visible on its own date');
 perform pg_temp.assert_report(public.cloud_report(b,'profit_loss','2026-12-05','2026-12-06')#>>'{data,profit_minor}'='0','Both sides offset');
 -- Openings, direct settlements, and credit application independently reconcile.
 r:=public.post_command(b,gen_random_uuid(),'opening','{"transaction_date":"2026-12-04","party_type":"customer","party_id":"e3000000-0000-0000-0000-000000000002","amount_minor":10000}'); opening:=(r->>'id')::uuid;
 perform public.post_command(b,gen_random_uuid(),'opening_settlement',jsonb_build_object('transaction_date','2026-12-04','party_type','customer','party_id','e3000000-0000-0000-0000-000000000002','opening_id',opening,'financial_account_id',account,'amount_minor',10000));
 r:=public.post_command(b,gen_random_uuid(),'opening','{"transaction_date":"2026-12-04","party_type":"customer","party_id":"e3000000-0000-0000-0000-000000000003","amount_minor":-10000}'); opening:=(r->>'id')::uuid;
 r:=public.post_command(b,gen_random_uuid(),'invoice','{"transaction_date":"2026-12-04","party_id":"e3000000-0000-0000-0000-000000000003","warehouse_id":"e5000000-0000-0000-0000-000000000001","items":[{"catalog_item_id":"e6000000-0000-0000-0000-000000000002","quantity_milli":1000,"unit_price_minor":6000}]}'); invoice:=(r->>'id')::uuid;
 perform public.post_command(b,gen_random_uuid(),'advance_application',jsonb_build_object('transaction_date','2026-12-04','party_type','customer','party_id','e3000000-0000-0000-0000-000000000003','opening_id',opening,'amount_minor',6000,'allocations',jsonb_build_array(jsonb_build_object('document_id',invoice,'amount_minor',6000))));
 r:=public.cloud_report(b,'receivables',null,'2026-12-04','e3000000-0000-0000-0000-000000000003');
 perform pg_temp.assert_report(exists(select 1 from jsonb_array_elements(r#>'{data,balances}') x where x->>'account_key'='customer_advances' and x->>'balance_minor'='4000'),'Remaining opening advance');
 r:=public.cloud_report(b,'party_ledger','2026-12-04','2026-12-04','e3000000-0000-0000-0000-000000000003');
 perform pg_temp.assert_report(jsonb_array_length(r#>'{data,ledger}')=4,'Opening, invoice and two application lines visible');
 perform pg_temp.assert_report((public.reconcile_business(b)->>'ok')::boolean,'Openings / applications reconcile');
 -- Independent financial accounts aggregate by ID rather than the shared cash key.
 r:=public.post_command(b,gen_random_uuid(),'account_create','{"name":"Bank","account_type":"bank"}'); bank:=(r->>'id')::uuid;
 perform public.post_command(b,gen_random_uuid(),'account_transfer',jsonb_build_object('transaction_date','2026-12-07','from_account_id',account,'to_account_id',bank,'amount_minor',500));
 r:=public.cloud_report(b,'financial_account_balances','2026-12-07','2026-12-07');
 perform pg_temp.assert_report(exists(select 1 from jsonb_array_elements(r#>'{data,accounts}') x where x->>'financial_account_id'=bank::text and x->>'balance_minor'='500' and x->>'opening_minor'='0'),'Bank balance is independent');
 perform pg_temp.assert_report((public.reconcile_business(b)->>'ok')::boolean,'Account transfer reconciles');
 -- Each command fits the client safe range, while their aggregate exceeds it.
 perform public.post_command(b,gen_random_uuid(),'owner_contribution',jsonb_build_object('transaction_date','2026-12-08','financial_account_id',bank,'amount_minor',9007199254740991));
 perform public.post_command(b,gen_random_uuid(),'owner_contribution',jsonb_build_object('transaction_date','2026-12-08','financial_account_id',bank,'amount_minor',9007199254740991));
 r:=public.cloud_report(b,'financial_account_balances',null,'2026-12-08');
 perform pg_temp.assert_report(exists(select 1 from jsonb_array_elements(r#>'{data,accounts}') x
  where x->>'financial_account_id'=bank::text and x->>'balance_minor'='18014398509482482'), 'Aggregate above JS safe range remains exact');
 perform pg_temp.assert_report(not has_function_privilege('anon','public.cloud_report(uuid,text,date,date,uuid)','execute')
  and not has_function_privilege('anon','public.reconcile_business(uuid)','execute'),'Anonymous RPC access revoked');
end $$;

savepoint report_supplier_return;
do $$ declare b uuid:='e2000000-0000-0000-0000-000000000001'; purchase uuid; item uuid; account uuid; r jsonb; begin
 select d.id,i.id into purchase,item from public.financial_documents d join public.financial_document_items i
  on i.business_id=d.business_id and i.document_id=d.id where d.business_id=b and d.kind='purchase';
 select id into account from public.financial_accounts where business_id=b and name='Cash';
 perform public.post_command(b,gen_random_uuid(),'purchase_return',jsonb_build_object('transaction_date','2026-12-08','purchase_id',purchase,
  'items',jsonb_build_array(jsonb_build_object('purchase_item_id',item,'quantity_milli',1000))));
 perform pg_temp.assert_report(public.cloud_report(b,'purchase_summary',null,'2026-12-08')#>>'{data,purchase_minor}'='7920000','Supplier return reduces purchase activity');
 perform pg_temp.assert_report((public.reconcile_business(b)->>'ok')::boolean,'Supplier return against debt reconciles');
 perform public.post_command(b,gen_random_uuid(),'supplier_payment',jsonb_build_object('transaction_date','2026-12-08',
  'party_id','e4000000-0000-0000-0000-000000000001','financial_account_id',account,'amount_minor',5920000,
  'allocations',jsonb_build_array(jsonb_build_object('document_id',purchase,'amount_minor',5920000))));
 perform public.post_command(b,gen_random_uuid(),'purchase_return',jsonb_build_object('transaction_date','2026-12-08','purchase_id',purchase,
  'items',jsonb_build_array(jsonb_build_object('purchase_item_id',item,'quantity_milli',2000))));
 r:=public.cloud_report(b,'payables',null,'2026-12-08');
 perform pg_temp.assert_report(exists(select 1 from jsonb_array_elements(r#>'{data,balances}') x
  where x->>'account_key'='supplier_advances' and x->>'balance_minor'='160000'),'Paid supplier return becomes advance');
 perform pg_temp.assert_report((public.reconcile_business(b)->>'ok')::boolean,'Supplier return beyond debt reconciles');
end $$;
rollback to savepoint report_supplier_return;

savepoint report_quantity_only;
 do $$ declare b uuid:='e2000000-0000-0000-0000-000000000001'; r jsonb; begin
 r:=public.post_command(b,gen_random_uuid(),'stock_adjust','{"transaction_date":"2026-12-08","catalog_item_id":"e6000000-0000-0000-0000-000000000001","warehouse_id":"e5000000-0000-0000-0000-000000000001","quantity_milli":1000,"unit_cost_minor":0,"reason":"Free stock fixture"}');
  perform pg_temp.assert_report(r->>'journal_id' is null,'Zero-value adjustment has no artificial journal');
  perform pg_temp.assert_report(public.cloud_report(b,'inventory',null,'2026-12-08')#>>'{data,stocks,0,quantity_milli}'='93000','Completed quantity-only movement included');
  r:=public.reconcile_business(b);
  perform pg_temp.assert_report((r->>'ok')::boolean,'Completed quantity-only movement reconciles: '||r::text);
end $$;
rollback to savepoint report_quantity_only;

savepoint report_stock_commands;
insert into public.warehouses(id,business_id,name) values
 ('e5000000-0000-0000-0000-000000000002','e2000000-0000-0000-0000-000000000001','Transfer destination');
insert into public.catalog_items(id,business_id,name,kind) values
 ('e6000000-0000-0000-0000-000000000003','e2000000-0000-0000-0000-000000000001','Capital stock','product'),
 ('e6000000-0000-0000-0000-000000000004','e2000000-0000-0000-0000-000000000001','Zero-cost stock','product');
do $$ declare b uuid:='e2000000-0000-0000-0000-000000000001'; r jsonb; journals bigint; cash_before jsonb; begin
 select count(*) into journals from public.journal_entries where business_id=b;
 cash_before:=public.cloud_report(b,'financial_account_balances',null,'2026-12-08')->'data';
  r:=public.post_command(b,gen_random_uuid(),'opening_stock','{"transaction_date":"2026-12-09","catalog_item_id":"e6000000-0000-0000-0000-000000000003","warehouse_id":"e5000000-0000-0000-0000-000000000001","quantity_milli":3000,"unit_cost_minor":100,"reason":"Opening capital stock"}');
 perform pg_temp.assert_report(r->>'journal_id' is not null,'Valued opening has capital journal');
 r:=public.post_command(b,gen_random_uuid(),'opening_stock','{"transaction_date":"2026-12-09","catalog_item_id":"e6000000-0000-0000-0000-000000000004","warehouse_id":"e5000000-0000-0000-0000-000000000001","quantity_milli":2000,"unit_cost_minor":0,"reason":"Zero-value opening"}');
 perform pg_temp.assert_report(r->>'journal_id' is null,'Zero-value opening requires no artificial journal');
 r:=public.post_command(b,gen_random_uuid(),'stock_adjust','{"transaction_date":"2026-12-10","catalog_item_id":"e6000000-0000-0000-0000-000000000004","warehouse_id":"e5000000-0000-0000-0000-000000000001","quantity_milli":1000,"unit_cost_minor":0,"reason":"Free stock fixture"}');
 perform pg_temp.assert_report(r->>'journal_id' is null,'Zero-value adjustment requires no artificial journal');
 r:=public.cloud_report(b,'inventory',null,'2026-12-10');
 perform pg_temp.assert_report(exists(select 1 from jsonb_array_elements(r#>'{data,stocks}') x
   where x->>'catalog_item_id'='e6000000-0000-0000-0000-000000000004' and x->>'quantity_milli'='3000' and x->>'value_minor'='0'),'Completed zero-value movements included');
 r:=public.post_command(b,gen_random_uuid(),'stock_reconcile','{"transaction_date":"2026-12-11","catalog_item_id":"e6000000-0000-0000-0000-000000000004","warehouse_id":"e5000000-0000-0000-0000-000000000001","quantity_milli":1000,"reason":"Count zero-cost stock"}');
 perform pg_temp.assert_report(r->>'journal_id' is null,'Zero-value reconciliation requires no artificial journal');
 r:=public.post_command(b,gen_random_uuid(),'stock_transfer','{"transaction_date":"2026-12-12","catalog_item_id":"e6000000-0000-0000-0000-000000000001","warehouse_id":"e5000000-0000-0000-0000-000000000001","destination_warehouse_id":"e5000000-0000-0000-0000-000000000002","quantity_milli":2000,"reason":"Move carrying value"}');
 perform pg_temp.assert_report(r->>'journal_id' is null,'Warehouse transfer requires no money journal');
 r:=public.cloud_report(b,'inventory',null,'2026-12-12');
 perform pg_temp.assert_report(r#>>'{data,value_minor}'='7360300','Warehouse transfer preserves total inventory value');
 perform pg_temp.assert_report(exists(select 1 from jsonb_array_elements(r#>'{data,stocks}') x
  where x->>'warehouse_id'='e5000000-0000-0000-0000-000000000002' and x->>'quantity_milli'='2000' and x->>'value_minor'='160000'),'Transfer destination retains carrying value');
 perform pg_temp.assert_report(exists(select 1 from jsonb_array_elements(r#>'{data,stocks}') x
   where x->>'catalog_item_id'='e6000000-0000-0000-0000-000000000004' and x->>'quantity_milli'='1000'),'Zero-value count reflected');
 perform pg_temp.assert_report(public.cloud_report(b,'inventory',null,'2026-12-08')#>>'{data,value_minor}'='7360000','As-of excludes later completed stock commands');
 perform pg_temp.assert_report(public.cloud_report(b,'financial_account_balances',null,'2026-12-12')->'data'=cash_before,'Stock-only work never creates cash');
 perform pg_temp.assert_report(public.cloud_report(b,'profit_loss','2026-12-09','2026-12-12')#>>'{data,profit_minor}'='0','Opening capital and journal-free stock produce no profit');
 perform pg_temp.assert_report((select count(*)=journals+1 from public.journal_entries where business_id=b),'Only valued opening creates journal');
 r:=public.reconcile_business(b);
 perform pg_temp.assert_report((r->>'ok')::boolean,'All completed stock operations reconcile: '||r::text);
end $$;
rollback to savepoint report_stock_commands;

savepoint report_cash_sale;
insert into public.catalog_items(id,business_id,name,kind) values
 ('e6000000-0000-0000-0000-000000000003','e2000000-0000-0000-0000-000000000001','Cash sale opening stock','product');
do $$ declare b uuid:='e2000000-0000-0000-0000-000000000001'; account uuid; r jsonb; sale jsonb; payload jsonb; op uuid:=gen_random_uuid(); begin
 select id into account from public.financial_accounts where business_id=b and name='Cash';
 perform public.post_command(b,gen_random_uuid(),'opening_stock','{"transaction_date":"2026-12-09","catalog_item_id":"e6000000-0000-0000-0000-000000000003","warehouse_id":"e5000000-0000-0000-0000-000000000001","quantity_milli":3000,"unit_cost_minor":1000,"reason":"Cash sale opening"}');
 payload:=jsonb_build_object('transaction_date','2026-12-10','financial_account_id',account,'warehouse_id','e5000000-0000-0000-0000-000000000001',
  'document_discount_minor',500,'shipping_minor',200,'items',jsonb_build_array(jsonb_build_object('catalog_item_id','e6000000-0000-0000-0000-000000000003',
   'quantity_milli',2000,'unit_price_minor',10000,'discount_bps',1000,'tax_rate_bps',1500)));
 sale:=public.post_command(b,op,'cash_sale',payload);
 perform pg_temp.assert_report(sale->>'total_minor'='20325' and sale->>'cost_minor'='2000','Priced cash sale exact total / cost');
 perform pg_temp.assert_report(public.post_command(b,op,'cash_sale',payload)=sale,'Cash sale retry remains stable');
 perform pg_temp.assert_report(public.cloud_report(b,'sales_summary','2026-12-10','2026-12-10')#>>'{data,net_sales_minor}'='17700','Cash sale counted once through invoice child; tax excluded');
 r:=public.cloud_report(b,'profit_loss','2026-12-10','2026-12-10');
 perform pg_temp.assert_report(r#>>'{data,cost_of_goods_sold_minor}'='2000' and r#>>'{data,profit_minor}'='15700','Cash sale profit uses journal snapshots');
 r:=public.cloud_report(b,'receivables',null,'2026-12-10',(sale->>'party_id')::uuid);
 perform pg_temp.assert_report(not exists(select 1 from jsonb_array_elements(r#>'{data,balances}') x where x->>'balance_minor'<>'0'),'Walk-in cash sale has zero outstanding');
 perform pg_temp.assert_report(public.cloud_report(b,'inventory',null,'2026-12-10')#>>'{data,value_minor}'='7361000','Cash sale inventory includes remaining opening stock');
 r:=public.reconcile_business(b);
 perform pg_temp.assert_report((r->>'ok')::boolean,'Priced atomic cash sale reconciles: '||r::text);
end $$;
rollback to savepoint report_cash_sale;

-- Restricted members may read customer reports, never profit or supplier detail.
select set_config('request.jwt.claim.sub','e1000000-0000-0000-0000-000000000003',true);
do $$ declare b uuid:='e2000000-0000-0000-0000-000000000001'; report text; denied boolean; r jsonb; begin
 foreach report in array array['profit_loss','purchase_summary','payables','inventory','financial_account_balances','trial_balance','balance_sheet'] loop
  denied:=false;
  begin perform public.cloud_report(b,report); exception when insufficient_privilege then denied:=true; end;
  perform pg_temp.assert_report(denied,'Member denied '||report);
 end loop;
 r:=public.cloud_report(b,'party_ledger');
 perform pg_temp.assert_report(not exists(select 1 from jsonb_array_elements(r#>'{data,ledger}') x where x->>'party_type'<>'customer'),'Member ledger excludes suppliers');
 denied:=false;
 begin perform public.reconcile_business(b); exception when insufficient_privilege then denied:=true; end;
 perform pg_temp.assert_report(denied,'Member denied detailed reconciliation');
end $$;
select set_config('request.jwt.claim.sub','e1000000-0000-0000-0000-000000000002',true);
do $$ declare denied boolean:=false; begin
 begin perform public.cloud_report('e2000000-0000-0000-0000-000000000001','sales_summary'); exception when insufficient_privilege then denied:=true; end;
 perform pg_temp.assert_report(denied,'Outsider cannot use definer report');
end $$;
reset role;
savepoint report_missing_attribution;
-- Bare/incomplete operations and journal-requiring money commands cannot bless
-- stock rows. A completed transfer must also contain both conserving legs.
insert into public.operations(business_id,id,command,payload,actor_user_id,result)
 select 'e2000000-0000-0000-0000-000000000001',v.id,v.command,
  jsonb_build_object('transaction_date','2026-12-09','catalog_item_id','e6000000-0000-0000-0000-000000000001',
   'warehouse_id','e5000000-0000-0000-0000-000000000001','destination_warehouse_id','e5000000-0000-0000-0000-000000000002','quantity_milli',1),
  'e1000000-0000-0000-0000-000000000001',case when v.complete then jsonb_build_object('operation_id',v.id,'command',v.command,'journal_id',null,'total_minor',v.value) else null end
 from (values
  ('e7100000-0000-0000-0000-000000000001'::uuid,'stock_adjust',false,0),
  ('e7100000-0000-0000-0000-000000000002'::uuid,'expense',true,0),
  ('e7100000-0000-0000-0000-000000000003'::uuid,'stock_adjust',true,7),
  ('e7100000-0000-0000-0000-000000000004'::uuid,'stock_transfer',true,0)
 ) v(id,command,complete,value);
insert into public.stock_movements(business_id,operation_id,catalog_item_id,warehouse_id,transaction_date,quantity_delta_milli,value_delta_minor)
 select business_id,id,'e6000000-0000-0000-0000-000000000001','e5000000-0000-0000-0000-000000000001','2026-12-09',
  case when command='stock_transfer' then -1 else 1 end,case when id='e7100000-0000-0000-0000-000000000003' then 7 else 0 end
 from public.operations where business_id='e2000000-0000-0000-0000-000000000001' and id in
  ('e7100000-0000-0000-0000-000000000001','e7100000-0000-0000-0000-000000000002','e7100000-0000-0000-0000-000000000003','e7100000-0000-0000-0000-000000000004');
set local role authenticated;
select set_config('request.jwt.claim.sub','e1000000-0000-0000-0000-000000000001',true);
do $$ declare b uuid:='e2000000-0000-0000-0000-000000000001'; r jsonb; denied boolean:=false; begin
 begin perform public.cloud_report(b,'inventory',null,'2026-12-09'); exception when feature_not_supported then denied:=true; end;
 perform pg_temp.assert_report(denied,'Malicious missing attribution blocks inventory instead of returning incomplete totals');
 perform pg_temp.assert_report(public.cloud_report(b,'inventory',null,'2026-12-08')#>>'{data,value_minor}'='7360000','Future invalid attribution does not spoil earlier as-of stock');
 r:=public.reconcile_business(b);
 perform pg_temp.assert_report(r->>'status'='failed' and
  (select count(*)=4 from jsonb_array_elements(r->'issues') x where x->>'check'='unposted_sources'),'All four invalid stock sources have explicit diagnostics');
 perform pg_temp.assert_report(public.cloud_report(b,'profit_loss','2026-12-09','2026-12-09')#>>'{data,profit_minor}'='0','Fake completed operation results cannot create financial totals');
 perform pg_temp.assert_report(not has_function_privilege('authenticated','app_private.report_stock_movements(uuid)','EXECUTE'),'Stock attribution helper is private');
end $$;
rollback to savepoint report_missing_attribution;

savepoint report_draft;
insert into public.operations(business_id,id,command,payload,actor_user_id) values
 ('e2000000-0000-0000-0000-000000000001','e7000000-0000-0000-0000-000000000001','test','{}','e1000000-0000-0000-0000-000000000001');
insert into public.journal_entries(id,business_id,operation_id,transaction_date,source_type,actor_user_id) values
 ('e8000000-0000-0000-0000-000000000001','e2000000-0000-0000-0000-000000000001','e7000000-0000-0000-0000-000000000001','2026-12-04','test','e1000000-0000-0000-0000-000000000001');
insert into public.journal_lines(business_id,journal_entry_id,account_key,debit_minor,credit_minor,party_type,party_id) values
 ('e2000000-0000-0000-0000-000000000001','e8000000-0000-0000-0000-000000000001','accounts_receivable',999,0,'customer','e3000000-0000-0000-0000-000000000001'),
 ('e2000000-0000-0000-0000-000000000001','e8000000-0000-0000-0000-000000000001','sales_revenue',0,999,null,null);
set local role authenticated;
select set_config('request.jwt.claim.sub','e1000000-0000-0000-0000-000000000001',true);
do $$ declare r jsonb; begin
 perform pg_temp.assert_report(public.cloud_report('e2000000-0000-0000-0000-000000000001','sales_summary',null,'2026-12-04')#>>'{data,net_sales_minor}'='966000','Draft sales are excluded');
 r:=public.reconcile_business('e2000000-0000-0000-0000-000000000001');
 perform pg_temp.assert_report(r->>'status'='failed' and exists(select 1 from jsonb_array_elements(r->'issues') x where x->>'check'='draft_journals'),'Draft is a diagnostic failure');
end $$;
rollback to savepoint report_draft;

savepoint report_bad_sources;
-- Privileged corruption with valid FK scopes: detect semantic mismatches that FK checks cannot express.
insert into public.payment_allocations(business_id,payment_id,document_id,amount_minor)
 select p.business_id,p.id,d.id,1 from public.payments p cross join public.financial_documents d
 where p.business_id='e2000000-0000-0000-0000-000000000001' and d.business_id=p.business_id
  and p.kind='supplier_payment' and d.kind='invoice' and d.party_id='e3000000-0000-0000-0000-000000000001';
insert into public.financial_documents(id,business_id,operation_id,kind,party_type,party_id,original_id,transaction_date,total_minor)
 select 'e9000000-0000-0000-0000-000000000001',business_id,operation_id,'sales_return',party_type,party_id,original_id,'2026-12-08',12000000
 from public.financial_documents where business_id='e2000000-0000-0000-0000-000000000001' and kind='sales_return';
insert into public.financial_document_items(business_id,document_id,catalog_item_id,original_item_id,quantity_milli,unit_price_minor,subtotal_minor,total_minor)
 select business_id,'e9000000-0000-0000-0000-000000000001',catalog_item_id,original_item_id,1000000,120000,12000000,12000000
 from public.financial_document_items where business_id='e2000000-0000-0000-0000-000000000001' and original_item_id is not null
  and document_id<>'e9000000-0000-0000-0000-000000000001';
insert into public.financial_documents(id,business_id,operation_id,kind,party_type,party_id,transaction_date,total_minor)
 select 'e9000000-0000-0000-0000-000000000002',business_id,id,'opening','customer','efffffff-0000-0000-0000-000000000001','2026-12-08',1
 from public.operations where business_id='e2000000-0000-0000-0000-000000000001' and command='owner_contribution' limit 1;
set local role authenticated;
select set_config('request.jwt.claim.sub','e1000000-0000-0000-0000-000000000001',true);
do $$ declare r jsonb; code text; begin
 r:=public.reconcile_business('e2000000-0000-0000-0000-000000000001');
 foreach code in array array['allocation_integrity','payment_allocation_total','return_quantities','scoped_references','party_controls'] loop
  perform pg_temp.assert_report(exists(select 1 from jsonb_array_elements(r->'issues') x where x->>'check'=code),'Structured diagnostic: '||code);
 end loop;
end $$;
rollback to savepoint report_bad_sources;

update public.business_members set active=false where user_id='e1000000-0000-0000-0000-000000000003';
set local role authenticated;
select set_config('request.jwt.claim.sub','e1000000-0000-0000-0000-000000000003',true);
do $$ declare denied boolean:=false; begin
 begin perform public.cloud_report('e2000000-0000-0000-0000-000000000001','receivables'); exception when insufficient_privilege then denied:=true; end;
 perform pg_temp.assert_report(denied,'Revoked member denied immediately');
end $$;
reset role;
-- Deliberately corrupt a cache as the database owner. Diagnostics identify it and never repair it.
update public.stock_balances set quantity_milli=quantity_milli+1 where business_id='e2000000-0000-0000-0000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub','e1000000-0000-0000-0000-000000000001',true);
do $$ declare r jsonb; begin
 r:=public.reconcile_business('e2000000-0000-0000-0000-000000000001');
 perform pg_temp.assert_report(r->>'status'='failed' and exists(select 1 from jsonb_array_elements(r->'issues') x where x->>'check'='stock_cache'),'Cache drift is structured failure');
 perform pg_temp.assert_report(public.cloud_report('e2000000-0000-0000-0000-000000000001','inventory',null,'2026-12-07')#>>'{data,stocks,0,quantity_milli}'='92000','Report ignores corrupted cache');
end $$;
reset role;
set constraints all immediate;
rollback;
