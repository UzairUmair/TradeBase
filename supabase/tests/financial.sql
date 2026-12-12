-- Run with psql -v ON_ERROR_STOP=1 after migrations 001 and 002.
-- Fixtures are rolled back; no extension or pgTAP dependency.
begin;
insert into auth.users(id,email) values
 ('f1000000-0000-0000-0000-000000000001','financial-owner@example.test'),
 ('f1000000-0000-0000-0000-000000000002','financial-outsider@example.test'),
 ('f1000000-0000-0000-0000-000000000003','financial-member@example.test');
insert into public.businesses(id,name,currency_code,owner_user_id) values
 ('f2000000-0000-0000-0000-000000000001','Financial fixture','PKR','f1000000-0000-0000-0000-000000000001'),
 ('f2000000-0000-0000-0000-000000000002','Other fixture','PKR','f1000000-0000-0000-0000-000000000002');
insert into public.business_members(business_id,user_id,role,active) values
 ('f2000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000001','owner',true),
 ('f2000000-0000-0000-0000-000000000002','f1000000-0000-0000-0000-000000000002','owner',true),
 ('f2000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000003','member',true)
on conflict(business_id,user_id) do nothing;
insert into public.customers(id,business_id,name) values
 ('f3000000-0000-0000-0000-000000000001','f2000000-0000-0000-0000-000000000001','Customer'),
 ('f3000000-0000-0000-0000-000000000002','f2000000-0000-0000-0000-000000000001','Opening customer'),
 ('f3000000-0000-0000-0000-000000000003','f2000000-0000-0000-0000-000000000001','Advance customer'),
 ('f3000000-0000-0000-0000-000000000004','f2000000-0000-0000-0000-000000000002','Other customer');
insert into public.suppliers(id,business_id,name) values
 ('f4000000-0000-0000-0000-000000000001','f2000000-0000-0000-0000-000000000001','Supplier');
insert into public.warehouses(id,business_id,name) values
 ('f5000000-0000-0000-0000-000000000001','f2000000-0000-0000-0000-000000000001','Warehouse');
insert into public.catalog_items(id,business_id,name,sku,kind) values
 ('f6000000-0000-0000-0000-000000000001','f2000000-0000-0000-0000-000000000001','Product','F-P','product'),
 ('f6000000-0000-0000-0000-000000000002','f2000000-0000-0000-0000-000000000001','Service','F-S','service'),
 ('f6000000-0000-0000-0000-000000000003','f2000000-0000-0000-0000-000000000001','Rounding product','F-R','product');

-- Helpers are invoker functions in pg_temp, so commands run as real API roles.
create function pg_temp.assert_true(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAILED: %',label; end if; end $$;
create function pg_temp.reject(cmd text,p jsonb,label text) returns void language plpgsql as $$
declare rejected boolean:=false;
begin
 begin perform public.post_command('f2000000-0000-0000-0000-000000000001',gen_random_uuid(),cmd,p);
 exception when others then rejected:=true; end;
 perform pg_temp.assert_true(rejected,label);
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','f1000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select pg_temp.assert_true(not has_function_privilege('anon','public.post_command(uuid,uuid,text,jsonb)','EXECUTE'),'Anonymous RPC execution denied');
select pg_temp.assert_true(not exists(select 1 from unnest(array['ledger_accounts','financial_accounts','operations','accounting_periods','journal_entries','journal_lines','financial_documents','financial_document_items','payments','payment_allocations','stock_balances','stock_movements']) t where has_table_privilege('authenticated','public.'||t,'INSERT,UPDATE,DELETE,TRUNCATE')),'All raw financial write grants denied');
do $$
declare
 b uuid:='f2000000-0000-0000-0000-000000000001'; account uuid; purchase uuid; invoice uuid; invoice_item uuid;
 opening uuid; advance uuid; service_invoice uuid; period_result jsonb; r jsonb; retry jsonb;
 op uuid:=gen_random_uuid(); p jsonb; n bigint; v bigint; cash bigint; ar bigint; ap bigint; profit bigint; equity bigint;
 before_ops bigint; before_stock bigint;
begin
 r:=public.post_command(b,gen_random_uuid(),'setup','{"name":"Cash"}'); account:=(r->>'id')::uuid;
 p:=jsonb_build_object('transaction_date','2026-12-04','financial_account_id',account,'amount_minor',10000000);
 r:=public.post_command(b,op,'owner_contribution',p); retry:=public.post_command(b,op,'owner_contribution',p);
 perform pg_temp.assert_true(r=retry,'Stable idempotent result');
 begin
  perform public.post_command(b,op,'owner_contribution',p||'{"amount_minor":10000001}'::jsonb);
  raise exception 'Collision accepted';
 exception when raise_exception then if sqlerrm='Collision accepted' then raise; end if; end;
 begin
  perform public.post_command(b,op,'expense',p);
  raise exception 'Command collision accepted';
 exception when raise_exception then if sqlerrm='Command collision accepted' then raise; end if; end;
 r:=public.post_command(b,gen_random_uuid(),'purchase',jsonb_build_object('transaction_date','2026-12-04','party_id','f4000000-0000-0000-0000-000000000001','warehouse_id','f5000000-0000-0000-0000-000000000001','items',jsonb_build_array(jsonb_build_object('catalog_item_id','f6000000-0000-0000-0000-000000000001','quantity_milli',100000,'unit_price_minor',80000)))); purchase:=(r->>'id')::uuid;
 r:=public.post_command(b,gen_random_uuid(),'invoice',jsonb_build_object('transaction_date','2026-12-04','party_id','f3000000-0000-0000-0000-000000000001','warehouse_id','f5000000-0000-0000-0000-000000000001','items',jsonb_build_array(jsonb_build_object('catalog_item_id','f6000000-0000-0000-0000-000000000001','quantity_milli',10000,'unit_price_minor',120000)))); invoice:=(r->>'id')::uuid; invoice_item:=(r->'item_ids'->>0)::uuid;
 perform public.post_command(b,gen_random_uuid(),'receipt',jsonb_build_object('transaction_date','2026-12-04','party_id','f3000000-0000-0000-0000-000000000001','financial_account_id',account,'amount_minor',500000,'allocations',jsonb_build_array(jsonb_build_object('document_id',invoice,'amount_minor',500000))));
 perform public.post_command(b,gen_random_uuid(),'receipt',jsonb_build_object('transaction_date','2026-12-04','party_id','f3000000-0000-0000-0000-000000000001','financial_account_id',account,'amount_minor',700000,'allocations',jsonb_build_array(jsonb_build_object('document_id',invoice,'amount_minor',700000))));
 perform public.post_command(b,gen_random_uuid(),'supplier_payment',jsonb_build_object('transaction_date','2026-12-04','party_id','f4000000-0000-0000-0000-000000000001','financial_account_id',account,'amount_minor',2000000,'allocations',jsonb_build_array(jsonb_build_object('document_id',purchase,'amount_minor',2000000))));
 perform public.post_command(b,gen_random_uuid(),'expense',jsonb_build_object('transaction_date','2026-12-04','financial_account_id',account,'amount_minor',150000));
 perform public.post_command(b,gen_random_uuid(),'sales_return',jsonb_build_object('transaction_date','2026-12-04','invoice_id',invoice,'items',jsonb_build_array(jsonb_build_object('invoice_item_id',invoice_item,'quantity_milli',2000,'restock',true))));
 perform public.post_command(b,gen_random_uuid(),'refund',jsonb_build_object('transaction_date','2026-12-04','party_type','customer','party_id','f3000000-0000-0000-0000-000000000001','financial_account_id',account,'amount_minor',240000));
 select quantity_milli,inventory_value_minor into n,v from public.stock_balances where business_id=b;
 select coalesce(sum(debit_minor-credit_minor) filter(where account_key='cash'),0),coalesce(sum(debit_minor-credit_minor) filter(where account_key='accounts_receivable'),0),coalesce(sum(credit_minor-debit_minor) filter(where account_key='accounts_payable'),0),coalesce(sum(credit_minor-debit_minor) filter(where account_key in ('sales_revenue','service_revenue','sales_returns','cost_of_goods_sold','expense')),0),coalesce(sum(credit_minor-debit_minor) filter(where account_key='owner_equity'),0) into cash,ar,ap,profit,equity from public.journal_lines where business_id=b;
 perform pg_temp.assert_true(n=92000 and v=7360000,'92 quantity / 73600 inventory');
 perform pg_temp.assert_true(cash=8810000 and ar=0 and ap=6000000,'88100 cash / zero AR / 60000 AP');
 perform pg_temp.assert_true(profit=170000 and equity+profit=10170000 and cash+v=16170000,'1700 profit / 101700 equity / 161700 assets');
 perform pg_temp.assert_true(not exists(select 1 from public.journal_entries e left join public.journal_lines l on l.business_id=e.business_id and l.journal_entry_id=e.id where e.business_id=b group by e.id having sum(l.debit_minor) is distinct from sum(l.credit_minor) or e.state<>'posted'),'Every journal balanced and posted');
 perform pg_temp.assert_true(not exists(select 1 from public.stock_balances s where s.business_id=b and (s.quantity_milli<>(select sum(m.quantity_delta_milli) from public.stock_movements m where m.business_id=b and m.catalog_item_id=s.catalog_item_id and m.warehouse_id=s.warehouse_id) or s.inventory_value_minor<>(select sum(m.value_delta_minor) from public.stock_movements m where m.business_id=b and m.catalog_item_id=s.catalog_item_id and m.warehouse_id=s.warehouse_id))),'Movement reconciliation');
 select count(*) into before_ops from public.operations where business_id=b;
 select sum(quantity_milli) into before_stock from public.stock_balances where business_id=b;
 perform pg_temp.reject('invoice',jsonb_build_object('transaction_date','2026-12-04','party_id','f3000000-0000-0000-0000-000000000001','warehouse_id','f5000000-0000-0000-0000-000000000001','items',jsonb_build_array(jsonb_build_object('catalog_item_id','f6000000-0000-0000-0000-000000000001','quantity_milli',93000,'unit_price_minor',120000))),'Negative stock rejected');
 perform pg_temp.reject('invoice',jsonb_build_object('transaction_date','2026-12-04','party_id','f3000000-0000-0000-0000-000000000004','warehouse_id','f5000000-0000-0000-0000-000000000001','items',jsonb_build_array(jsonb_build_object('catalog_item_id','f6000000-0000-0000-0000-000000000001','quantity_milli',1000,'unit_price_minor',120000))),'Cross business party rejected after stock work');
 perform pg_temp.reject('refund',jsonb_build_object('transaction_date','2026-12-04','party_type','customer','party_id','f3000000-0000-0000-0000-000000000001','financial_account_id',account,'amount_minor',1),'Insufficient advance rejected');
 perform pg_temp.reject('expense',jsonb_build_object('transaction_date','2026-12-04','financial_account_id',account,'amount_minor',99999999),'Insufficient cash rejected');
 perform pg_temp.reject('expense',jsonb_build_object('transaction_date','2026-12-04','financial_account_id',account,'amount_minor',1.5),'Fractional money rejected');
 perform pg_temp.reject('expense',jsonb_build_object('transaction_date','2026-12-04','financial_account_id',account,'amount_minor',1,'total_minor',1),'Client total field rejected');
 perform pg_temp.reject('sales_return',jsonb_build_object('transaction_date','2026-12-04','invoice_id',invoice,'items',jsonb_build_array(jsonb_build_object('invoice_item_id',invoice_item,'quantity_milli',9000,'restock',true))),'Excess return rejected');
 perform pg_temp.reject('invoice',jsonb_build_object('transaction_date','2026-12-03','party_id','f3000000-0000-0000-0000-000000000001','warehouse_id','f5000000-0000-0000-0000-000000000001','items',jsonb_build_array(jsonb_build_object('catalog_item_id','f6000000-0000-0000-0000-000000000001','quantity_milli',1000,'unit_price_minor',120000))),'Backdated stock rejected');
 perform pg_temp.assert_true((select count(*) from public.operations where business_id=b)=before_ops and (select sum(quantity_milli) from public.stock_balances where business_id=b)=before_stock,'Failure rolls back all operation/journal/stock work');
 -- Nonuniform moving average and cumulative return rounding use exact integers.
 perform public.post_command(b,gen_random_uuid(),'purchase','{"transaction_date":"2026-12-04","party_id":"f4000000-0000-0000-0000-000000000001","warehouse_id":"f5000000-0000-0000-0000-000000000001","items":[{"catalog_item_id":"f6000000-0000-0000-0000-000000000003","quantity_milli":3000,"unit_price_minor":1}]}');
 perform public.post_command(b,gen_random_uuid(),'purchase','{"transaction_date":"2026-12-04","party_id":"f4000000-0000-0000-0000-000000000001","warehouse_id":"f5000000-0000-0000-0000-000000000001","items":[{"catalog_item_id":"f6000000-0000-0000-0000-000000000003","quantity_milli":2000,"unit_price_minor":2}]}');
 r:=public.post_command(b,gen_random_uuid(),'invoice','{"transaction_date":"2026-12-04","party_id":"f3000000-0000-0000-0000-000000000001","warehouse_id":"f5000000-0000-0000-0000-000000000001","items":[{"catalog_item_id":"f6000000-0000-0000-0000-000000000003","quantity_milli":2000,"unit_price_minor":10}]}');
 perform pg_temp.assert_true((r->>'cost_minor')::bigint=3,'Weighted moving average rounds 14/5 to 3');
 invoice:=(r->>'id')::uuid; invoice_item:=(r->'item_ids'->>0)::uuid;
 r:=public.post_command(b,gen_random_uuid(),'sales_return',jsonb_build_object('transaction_date','2026-12-04','invoice_id',invoice,'items',jsonb_build_array(jsonb_build_object('invoice_item_id',invoice_item,'quantity_milli',1000,'restock',true))));
 perform pg_temp.assert_true((r->>'cost_minor')::bigint=2,'First half return cost rounds 3/2 to 2');
 r:=public.post_command(b,gen_random_uuid(),'sales_return',jsonb_build_object('transaction_date','2026-12-04','invoice_id',invoice,'items',jsonb_build_array(jsonb_build_object('invoice_item_id',invoice_item,'quantity_milli',1000,'restock',true))));
 perform pg_temp.assert_true((r->>'cost_minor')::bigint=1,'Second half return uses cumulative difference');
 perform pg_temp.assert_true((select quantity_milli=5000 and inventory_value_minor=7 from public.stock_balances where business_id=b and catalog_item_id='f6000000-0000-0000-0000-000000000003'),'Split returns restore exact original stock value');
 -- Positive opening debt has direct settlement, no document allocation or advance.
 r:=public.post_command(b,gen_random_uuid(),'opening','{"transaction_date":"2026-12-04","party_type":"customer","party_id":"f3000000-0000-0000-0000-000000000002","amount_minor":10000}'); opening:=(r->>'id')::uuid;
 r:=public.post_command(b,gen_random_uuid(),'opening_settlement',jsonb_build_object('transaction_date','2026-12-04','party_type','customer','party_id','f3000000-0000-0000-0000-000000000002','opening_id',opening,'financial_account_id',account,'amount_minor',10000));
 perform pg_temp.assert_true(not exists(select 1 from public.payment_allocations where payment_id=(r->>'id')::uuid),'Opening debt settlement has no document allocation');
 perform pg_temp.reject('opening_settlement',jsonb_build_object('transaction_date','2026-12-04','party_type','customer','party_id','f3000000-0000-0000-0000-000000000002','opening_id',opening,'financial_account_id',account,'amount_minor',1),'Opening over settlement rejected');
 -- A negative opening is existing credit. Applying it must not add cash.
 r:=public.post_command(b,gen_random_uuid(),'opening','{"transaction_date":"2026-12-04","party_type":"customer","party_id":"f3000000-0000-0000-0000-000000000003","amount_minor":-10000}'); advance:=(r->>'id')::uuid;
 r:=public.post_command(b,gen_random_uuid(),'invoice','{"transaction_date":"2026-12-04","party_id":"f3000000-0000-0000-0000-000000000003","warehouse_id":"f5000000-0000-0000-0000-000000000001","items":[{"catalog_item_id":"f6000000-0000-0000-0000-000000000002","quantity_milli":1000,"unit_price_minor":6000}]}'); service_invoice:=(r->>'id')::uuid;
 select sum(debit_minor-credit_minor) into cash from public.journal_lines where business_id=b and account_key='cash';
 perform public.post_command(b,gen_random_uuid(),'advance_application',jsonb_build_object('transaction_date','2026-12-04','party_type','customer','party_id','f3000000-0000-0000-0000-000000000003','opening_id',advance,'amount_minor',6000,'allocations',jsonb_build_array(jsonb_build_object('document_id',service_invoice,'amount_minor',6000))));
 perform pg_temp.assert_true(cash=(select sum(debit_minor-credit_minor) from public.journal_lines where business_id=b and account_key='cash'),'Advance application is noncash');
 perform public.post_command(b,gen_random_uuid(),'refund',jsonb_build_object('transaction_date','2026-12-04','party_type','customer','party_id','f3000000-0000-0000-0000-000000000003','opening_id',advance,'financial_account_id',account,'amount_minor',4000));
 perform pg_temp.reject('refund',jsonb_build_object('transaction_date','2026-12-04','party_type','customer','party_id','f3000000-0000-0000-0000-000000000003','opening_id',advance,'financial_account_id',account,'amount_minor',1),'Exhausted opening advance rejected');
 -- Narrow append-only corrections and exact duplicate correction rejection.
 r:=public.post_command(b,gen_random_uuid(),'expense',jsonb_build_object('transaction_date','2026-12-04','financial_account_id',account,'amount_minor',101));
 perform public.post_command(b,gen_random_uuid(),'correct',jsonb_build_object('transaction_date','2026-12-04','journal_id',r->>'journal_id','reason','Duplicate expense'));
 perform pg_temp.reject('correct',jsonb_build_object('transaction_date','2026-12-04','journal_id',r->>'journal_id','reason','Again'),'Already corrected rejected');
 period_result:=public.post_command(b,gen_random_uuid(),'period_close','{"start_date":"2026-12-01","end_date":"2026-12-31","reason":"Month end","confirmation":"CLOSE 2026-12-01 2026-12-31"}');
 perform pg_temp.reject('expense',jsonb_build_object('transaction_date','2026-12-04','financial_account_id',account,'amount_minor',1),'Closed date rejected');
 perform pg_temp.assert_true(public.post_command(b,op,'owner_contribution',p)=retry,'Committed retry survives period close');
 perform public.post_command(b,gen_random_uuid(),'period_reopen','{"start_date":"2026-12-01","end_date":"2026-12-31","reason":"Approved adjustment","confirmation":"REOPEN 2026-12-01 2026-12-31"}');
 perform public.post_command(b,gen_random_uuid(),'expense',jsonb_build_object('transaction_date','2026-12-04','financial_account_id',account,'amount_minor',1));
 raise notice 'Financial parity, rollback, opening, correction, and period assertions passed';
end $$;
-- Real role write denial, rather than a privileged role simulating the RPC.
do $$ declare blocked boolean:=false; begin
 begin insert into public.journal_lines(business_id,journal_entry_id,account_key,debit_minor) values('f2000000-0000-0000-0000-000000000001',gen_random_uuid(),'cash',1); exception when insufficient_privilege then blocked:=true; end;
 perform pg_temp.assert_true(blocked,'Authenticated raw journal write denied');
 blocked:=false;
 begin update public.stock_balances set quantity_milli=-1; exception when insufficient_privilege then blocked:=true; end;
 perform pg_temp.assert_true(blocked,'Authenticated raw stock write denied');
 blocked:=false;
 begin perform app_private.financial_line('f2000000-0000-0000-0000-000000000001',gen_random_uuid(),'cash',1); exception when insufficient_privilege then blocked:=true; end;
 perform pg_temp.assert_true(blocked,'Internal helper execution denied');
end $$;
select set_config('request.jwt.claim.sub','f1000000-0000-0000-0000-000000000003',true);
select pg_temp.reject('period_close','{"start_date":"2027-01-01","end_date":"2027-01-31","reason":"No authority","confirmation":"CLOSE 2027-01-01 2027-01-31"}','Member cannot close periods');
select set_config('request.jwt.claim.sub','f1000000-0000-0000-0000-000000000002',true);
select pg_temp.assert_true((select count(*) from public.operations where business_id='f2000000-0000-0000-0000-000000000001')=0,'Cross business read hidden');
select pg_temp.reject('setup','{}','Cross business command rejected');
reset role;
-- Revoke membership and verify even an already committed key cannot leak a result.
select set_config('financial.test_retry',(select jsonb_build_object('id',id,'command',command,'payload',payload)::text from public.operations where business_id='f2000000-0000-0000-0000-000000000001' and command='owner_contribution' limit 1),true);
update public.business_members set active=false where business_id='f2000000-0000-0000-0000-000000000001' and user_id='f1000000-0000-0000-0000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub','f1000000-0000-0000-0000-000000000001',true);
do $$ declare o jsonb:=current_setting('financial.test_retry')::jsonb; denied boolean:=false; begin
 -- RLS must hide everything after revocation, including operations.
 perform pg_temp.assert_true((select count(*) from public.operations where business_id='f2000000-0000-0000-0000-000000000001')=0,'Revoked member cannot read operation results');
 perform pg_temp.reject('setup','{}','Revoked member cannot invoke financial command');
 begin perform public.post_command('f2000000-0000-0000-0000-000000000001',(o->>'id')::uuid,o->>'command',o->'payload'); exception when insufficient_privilege then denied:=true; end;
 perform pg_temp.assert_true(denied,'Membership rechecked before returning committed retry');
end $$;
reset role;
-- Restore the primary owner before evaluating migration 001's deferred invariant.
update public.business_members set active=true where business_id='f2000000-0000-0000-0000-000000000001' and user_id='f1000000-0000-0000-0000-000000000001';
-- Privileged tampering still encounters balanced-posting and immutable guards.
do $$ declare b uuid:='f2000000-0000-0000-0000-000000000001'; j uuid; o uuid:=gen_random_uuid(); failed boolean:=false; begin
 begin
  insert into public.operations(business_id,id,command,payload,actor_user_id) values(b,o,'test','{}','f1000000-0000-0000-0000-000000000001');
  insert into public.journal_entries(business_id,operation_id,transaction_date,source_type,actor_user_id) values(b,o,'2026-12-04','test','f1000000-0000-0000-0000-000000000001') returning id into j;
  insert into public.journal_lines(business_id,journal_entry_id,account_key,debit_minor) values(b,j,'cash',1);
  update public.journal_entries set state='posted' where id=j;
 exception when raise_exception then failed:=true; end;
 perform pg_temp.assert_true(failed,'Unbalanced posting rejected');
 failed:=false;
 begin
  insert into public.operations(business_id,id,command,payload,actor_user_id) values(b,o,'test','{}','f1000000-0000-0000-0000-000000000001');
  insert into public.journal_entries(business_id,operation_id,transaction_date,source_type,actor_user_id) values(b,o,'2026-12-04','test','f1000000-0000-0000-0000-000000000001');
  set constraints all immediate;
 exception when raise_exception then failed:=(sqlerrm='Draft journal cannot commit'); end;
 perform pg_temp.assert_true(failed,'Independent deferred guard rejects dangling draft');
 failed:=false;
 begin
  select id into strict j from public.journal_entries where business_id=b and state='posted' limit 1;
  insert into public.journal_lines(business_id,journal_entry_id,account_key,debit_minor) values(b,j,'cash',1);
 exception when raise_exception then failed:=(sqlerrm='Cannot append to posted journal'); end;
 perform pg_temp.assert_true(failed,'Cannot append unbalancing lines to posted journal');
 failed:=false;
 begin update public.journal_lines set debit_minor=debit_minor+1 where business_id=b; exception when raise_exception then failed:=true; end;
 perform pg_temp.assert_true(failed,'Posted lines immutable');
 failed:=false;
 begin delete from public.journal_entries where business_id=b; exception when raise_exception then failed:=true; end;
 perform pg_temp.assert_true(failed,'Posted entries immutable');
end $$;
set constraints all immediate;
rollback;
