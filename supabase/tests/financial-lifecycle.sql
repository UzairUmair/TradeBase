-- Rollback-only native PostgreSQL acceptance after 001..011 (and 012 when available).
begin;
insert into auth.users(id,email) values
 ('f1000000-0000-0000-0000-000000000001','lifecycle-owner@example.test'),
 ('f1000000-0000-0000-0000-000000000002','lifecycle-member@example.test'),
 ('f1000000-0000-0000-0000-000000000003','lifecycle-outsider@example.test');
insert into public.businesses(id,name,owner_user_id) values
 ('f2000000-0000-0000-0000-000000000001','Financial lifecycle','f1000000-0000-0000-0000-000000000001'),
 ('f2000000-0000-0000-0000-000000000002','Dated reversal regression','f1000000-0000-0000-0000-000000000001'),
 ('f2000000-0000-0000-0000-000000000003','Draft currency regression','f1000000-0000-0000-0000-000000000001');
insert into public.business_members(business_id,user_id,role) values
 ('f2000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000001','owner'),
 ('f2000000-0000-0000-0000-000000000001','f1000000-0000-0000-0000-000000000002','member'),
 ('f2000000-0000-0000-0000-000000000002','f1000000-0000-0000-0000-000000000001','owner'),
 ('f2000000-0000-0000-0000-000000000003','f1000000-0000-0000-0000-000000000001','owner');
insert into public.customers(id,business_id,name) values
 ('f3000000-0000-0000-0000-000000000001','f2000000-0000-0000-0000-000000000001','Customer'),
 ('f3000000-0000-0000-0000-000000000002','f2000000-0000-0000-0000-000000000002','Dated customer'),
 ('f3000000-0000-0000-0000-000000000003','f2000000-0000-0000-0000-000000000003','Currency customer');
insert into public.suppliers(id,business_id,name) values
 ('f4000000-0000-0000-0000-000000000001','f2000000-0000-0000-0000-000000000001','Supplier');
insert into public.warehouses(id,business_id,name) values
 ('f5000000-0000-0000-0000-000000000001','f2000000-0000-0000-0000-000000000001','Warehouse'),
 ('f5000000-0000-0000-0000-000000000002','f2000000-0000-0000-0000-000000000002','Dated warehouse'),
 ('f5000000-0000-0000-0000-000000000003','f2000000-0000-0000-0000-000000000003','Currency warehouse');
insert into public.catalog_items(id,business_id,name,kind) values
 ('f6000000-0000-0000-0000-000000000001','f2000000-0000-0000-0000-000000000001','Product','product'),
 ('f6000000-0000-0000-0000-000000000002','f2000000-0000-0000-0000-000000000001','Service','service'),
 ('f6000000-0000-0000-0000-000000000003','f2000000-0000-0000-0000-000000000002','Dated service','service'),
 ('f6000000-0000-0000-0000-000000000004','f2000000-0000-0000-0000-000000000003','Currency service','service');
create temporary sequence financial_lifecycle_assertions;
grant usage,select on sequence financial_lifecycle_assertions to authenticated;
create function pg_temp.assert_lifecycle(ok boolean,label text) returns void language plpgsql as $$
begin
 if ok is distinct from true then raise exception 'FAILED: %',label; end if;
 perform nextval('pg_temp.financial_lifecycle_assertions');
end $$;
create function pg_temp.reject_lifecycle(statement text,label text,fragment text default null) returns void language plpgsql as $$
declare rejected boolean:=false;
begin
 begin execute statement; exception when others then
  rejected:=true;
  if fragment is not null and position(fragment in sqlerrm)=0 then raise exception 'FAILED wrong rejection %: %',label,sqlerrm; end if;
 end;
 if not rejected then raise exception 'FAILED accepted: %',label; end if;
 perform pg_temp.assert_lifecycle(true,label);
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','f1000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
do $$
declare
 b uuid:='f2000000-0000-0000-0000-000000000001'; customer uuid:='f3000000-0000-0000-0000-000000000001';
 supplier uuid:='f4000000-0000-0000-0000-000000000001'; wh uuid:='f5000000-0000-0000-0000-000000000001';
 product uuid:='f6000000-0000-0000-0000-000000000001'; service uuid:='f6000000-0000-0000-0000-000000000002';
 account uuid; invoice uuid; purchase uuid; payment uuid; draft uuid; quote uuid; journal uuid;
 r jsonb; saved jsonb; p jsonb; invoice_p jsonb; purchase_p jsonb; op uuid; before_count bigint; v bigint; item_id uuid;
begin
 r:=public.post_command(b,gen_random_uuid(),'setup','{"name":"Cash"}'); account:=(r->>'id')::uuid;
 perform public.post_command(b,gen_random_uuid(),'owner_contribution',jsonb_build_object('transaction_date','2026-12-01','financial_account_id',account,'amount_minor',10000));
 invoice_p:=jsonb_build_object('transaction_date','2026-12-02','party_id',customer,'warehouse_id',wh,'items',jsonb_build_array(jsonb_build_object('catalog_item_id',service,'quantity_milli',1000,'unit_price_minor',1000)));
 purchase_p:=jsonb_build_object('transaction_date','2026-12-02','party_id',supplier,'warehouse_id',wh,'items',jsonb_build_array(jsonb_build_object('catalog_item_id',product,'quantity_milli',10000,'unit_price_minor',100)));
 -- Purchase cancellation restores exact stock/cost and preserves immutable originals.
 r:=public.post_command(b,gen_random_uuid(),'purchase',purchase_p); purchase:=(r->>'id')::uuid;
 op:=gen_random_uuid(); p:=jsonb_build_object('transaction_date','2026-12-03','original_type','purchase','original_id',purchase,'reason','Duplicate bill');
 r:=public.post_command(b,op,'correct',p);
 perform pg_temp.assert_lifecycle(r=public.post_command(b,op,'correct',p),'Correction first response equals retry');
 perform pg_temp.assert_lifecycle((select quantity_milli=0 and inventory_value_minor=0 from public.stock_balances where business_id=b and catalog_item_id=product),'Purchase cancellation restores stock');
 perform pg_temp.assert_lifecycle((select state='posted' and total_minor=1000 from public.financial_documents where business_id=b and id=purchase),'Original purchase retained');
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''correct'',%L)',b,gen_random_uuid(),p),'Duplicate cancellation','Already corrected');
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''correct'',%L)',b,op,p||'{"reason":"Changed"}'),'Payload collision','Idempotency key collision');
 perform pg_temp.assert_lifecycle((public.reconcile_business(b)->>'ok')::boolean,'Cancelled purchase reconciles: '||public.reconcile_business(b)::text);
 -- Receipt allocations remain historical; reversal releases the debt for a later receipt.
 r:=public.post_command(b,gen_random_uuid(),'invoice',invoice_p); invoice:=(r->>'id')::uuid;
 p:=jsonb_build_object('transaction_date','2026-12-03','party_id',customer,'financial_account_id',account,'amount_minor',1000,'allocations',jsonb_build_array(jsonb_build_object('document_id',invoice,'amount_minor',1000)));
 r:=public.post_command(b,gen_random_uuid(),'receipt',p); payment:=(r->>'id')::uuid;
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''correct'',%L)',b,gen_random_uuid(),jsonb_build_object('transaction_date','2026-12-03','original_type','invoice','original_id',invoice,'reason','Paid')),'Paid invoice blocked','Only unpaid');
 perform public.post_command(b,gen_random_uuid(),'correct',jsonb_build_object('transaction_date','2026-12-04','original_type','payment','original_id',payment,'reason','Wrong receipt'));
 perform pg_temp.assert_lifecycle((select count(*)=1 from public.payment_allocations where business_id=b and payment_id=payment),'Reversed receipt allocation retained');
 perform pg_temp.assert_lifecycle((public.reconcile_business(b)->>'ok')::boolean,'Reversed payment independently reconciles: '||public.reconcile_business(b)::text);
 -- Same payload with a new operation can settle released debt without double counting.
 p:=p||'{"transaction_date":"2026-12-04"}';
 r:=public.post_command(b,gen_random_uuid(),'receipt',p); payment:=(r->>'id')::uuid;
 perform pg_temp.assert_lifecycle((public.reconcile_business(b)->>'ok')::boolean,'Replacement settlement reconciles');
 -- Later party activity is ordered even within the same SQL transaction/date.
 perform public.post_command(b,gen_random_uuid(),'invoice',invoice_p||'{"transaction_date":"2026-12-04"}');
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''correct'',%L)',b,gen_random_uuid(),jsonb_build_object('transaction_date','2026-12-04','original_type','payment','original_id',payment,'reason','Unsafe')),'Later party activity blocked','party activity');
 -- Cancel an unpaid service invoice; never use raw journal-only reversal to cancel it.
 r:=public.post_command(b,gen_random_uuid(),'invoice',invoice_p); invoice:=(r->>'id')::uuid; journal:=(r->>'journal_id')::uuid; item_id:=(r->'item_ids'->>0)::uuid;
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''correct'',%L)',b,gen_random_uuid(),jsonb_build_object('transaction_date','2026-12-04','journal_id',journal,'reason','Raw')),'Raw invoice journal blocked','Explicit document');
 perform public.post_command(b,gen_random_uuid(),'correct',jsonb_build_object('transaction_date','2026-12-04','original_type','invoice','original_id',invoice,'reason','Unpaid cancellation'));
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''receipt'',%L)',b,gen_random_uuid(),jsonb_build_object('transaction_date','2026-12-04','party_id',customer,'financial_account_id',account,'amount_minor',1,'allocations',jsonb_build_array(jsonb_build_object('document_id',invoice,'amount_minor',1)))),'Cancelled allocation blocked','Cancelled document');
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''sales_return'',%L)',b,gen_random_uuid(),jsonb_build_object('transaction_date','2026-12-04','invoice_id',invoice,'items',jsonb_build_array(jsonb_build_object('invoice_item_id',item_id,'quantity_milli',1000,'restock',false)))),'Cancelled return blocked','Cancelled document');
 perform pg_temp.assert_lifecycle((public.reconcile_business(b)->>'ok')::boolean,'Unpaid invoice cancellation reconciles');
 -- Backward-compatible expense journal correction is now also recorded append-only.
 r:=public.post_command(b,gen_random_uuid(),'expense',jsonb_build_object('transaction_date','2026-12-04','financial_account_id',account,'amount_minor',23));
 perform public.post_command(b,gen_random_uuid(),'correct',jsonb_build_object('transaction_date','2026-12-05','journal_id',r->>'journal_id','reason','Duplicate expense'));
 -- Saving/revising a draft never posts a journal or consumes stock.
 select count(*) into before_count from public.journal_entries where business_id=b;
 op:=gen_random_uuid(); p:=jsonb_build_object('kind','invoice','document',invoice_p);
 r:=public.post_command(b,op,'draft_save',p); draft:=(r->>'id')::uuid;
 perform pg_temp.assert_lifecycle(r=public.post_command(b,op,'draft_save',p),'Draft retry stable');
 perform pg_temp.assert_lifecycle((select count(*)=before_count from public.journal_entries where business_id=b),'Draft has no journal');
 r:=public.post_command(b,gen_random_uuid(),'draft_save',jsonb_build_object('draft_id',draft,'expected_version',1,'document',invoice_p||'{"document_discount_minor":1}'));
 perform pg_temp.assert_lifecycle(r->>'version'='2' and r->>'total_minor'='999','Draft revision priced');
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''draft_finalize'',%L)',b,gen_random_uuid(),jsonb_build_object('draft_id',draft,'expected_version',1,'transaction_date','2026-12-05')),'Stale finalize','Stale draft version');
 op:=gen_random_uuid(); p:=jsonb_build_object('draft_id',draft,'expected_version',2,'transaction_date','2026-12-05');
 r:=public.post_command(b,op,'draft_finalize',p); saved:=r;
 perform pg_temp.assert_lifecycle(r->>'total_minor'='999' and r=public.post_command(b,op,'draft_finalize',p),'Finalize posts exact total and retries');
 perform pg_temp.assert_lifecycle((select state='converted' and posted_document_id=(r->>'id')::uuid from public.financial_drafts where id=draft),'Draft link stored atomically');
 perform pg_temp.assert_lifecycle((select count(*)=1 from public.financial_audit where business_id=b and parent_operation_id=op),'Finalization child audit linked');
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''draft_finalize'',%L)',b,gen_random_uuid(),p||'{"expected_version":3}'),'Double finalization','Draft already completed');
 -- Quotation tax/defaults and document discount are snapshotted once.
 p:=jsonb_build_object('document',invoice_p||'{"document_discount_minor":101}','valid_until','2026-12-10');
 r:=public.post_command(b,gen_random_uuid(),'quotation_save',p); quote:=(r->>'id')::uuid;
 perform pg_temp.assert_lifecycle(r->>'number'='QUO-000001' and r->>'total_minor'='899','Quotation number and pricing');
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''quotation_convert'',%L)',b,gen_random_uuid(),jsonb_build_object('draft_id',quote,'expected_version',1,'transaction_date','2026-12-11')),'Expired quotation','validity');
 r:=public.post_command(b,gen_random_uuid(),'quotation_convert',jsonb_build_object('draft_id',quote,'expected_version',1,'transaction_date','2026-12-06'));
 perform pg_temp.assert_lifecycle(r->>'total_minor'='899','Quote conversion keeps exact price');
 -- Purchase drafts finalize through the same inventory/AP engine.
 r:=public.post_command(b,gen_random_uuid(),'draft_save',jsonb_build_object('kind','purchase','document',purchase_p||'{"transaction_date":"2026-12-06"}')); draft:=(r->>'id')::uuid;
 r:=public.post_command(b,gen_random_uuid(),'draft_finalize',jsonb_build_object('draft_id',draft,'expected_version',1,'transaction_date','2026-12-06'));
 purchase:=(r->>'id')::uuid;
 perform pg_temp.assert_lifecycle((select quantity_milli=10000 and inventory_value_minor=1000 from public.stock_balances where business_id=b and catalog_item_id=product),'Purchase draft posts stock');
 perform public.post_command(b,gen_random_uuid(),'stock_adjust',jsonb_build_object('transaction_date','2026-12-06','catalog_item_id',product,'warehouse_id',wh,'quantity_milli',1000,'unit_cost_minor',100,'reason','Later stock'));
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''correct'',%L)',b,gen_random_uuid(),jsonb_build_object('transaction_date','2026-12-06','original_type','purchase','original_id',purchase,'reason','Unsafe')),'Later stock cancellation blocked','stock activity');
 perform pg_temp.assert_lifecycle((public.reconcile_business(b)->>'ok')::boolean,'All lifecycle sources reconcile: '||public.reconcile_business(b)::text);
 -- Discard is versioned and cannot subsequently post.
 r:=public.post_command(b,gen_random_uuid(),'draft_save',jsonb_build_object('kind','invoice','document',invoice_p)); draft:=(r->>'id')::uuid;
 perform public.post_command(b,gen_random_uuid(),'draft_discard',jsonb_build_object('draft_id',draft,'expected_version',1));
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''draft_finalize'',%L)',b,gen_random_uuid(),jsonb_build_object('draft_id',draft,'expected_version',2,'transaction_date','2026-12-06')),'Discarded draft blocked','Draft already completed');
 -- Closed period failure leaves draft and child operation absent/unchanged.
 r:=public.post_command(b,gen_random_uuid(),'draft_save',jsonb_build_object('kind','invoice','document',invoice_p)); draft:=(r->>'id')::uuid;
 perform public.post_command(b,gen_random_uuid(),'period_close','{"start_date":"2026-12-07","end_date":"2026-12-07","reason":"Close","confirmation":"CLOSE 2026-12-07 2026-12-07"}');
 op:=gen_random_uuid();
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''draft_finalize'',%L)',b,op,jsonb_build_object('draft_id',draft,'expected_version',1,'transaction_date','2026-12-07')),'Closed finalization','Accounting period is closed');
 perform pg_temp.assert_lifecycle(not exists(select 1 from public.operations where business_id=b and id=op) and (select state='draft' and version=1 from public.financial_drafts where id=draft),'Failed finalize rolls back parent and draft');
 perform pg_temp.assert_lifecycle(not has_table_privilege('authenticated','public.financial_drafts','insert') and not has_table_privilege('authenticated','public.financial_corrections','update'),'No raw lifecycle writes');
 perform pg_temp.assert_lifecycle(not has_function_privilege('authenticated','app_private.post_command_before_011(uuid,uuid,text,jsonb)','execute'),'No private posting bypass');
 perform pg_temp.reject_lifecycle('update public.financial_corrections set reason=''Tamper''','Client correction immutable');
 perform pg_temp.reject_lifecycle('delete from public.financial_drafts','Client draft deletion denied');
 perform set_config('request.jwt.claim.sub','f1000000-0000-0000-0000-000000000002',true);
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''correct'',%L)',b,gen_random_uuid(),jsonb_build_object('transaction_date','2026-12-06','original_type','purchase','original_id',purchase,'reason','Member')),'Member correction denied');
 perform set_config('request.jwt.claim.sub','f1000000-0000-0000-0000-000000000003',true);
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''draft_save'',%L)',b,gen_random_uuid(),jsonb_build_object('kind','invoice','document',invoice_p)),'Outsider denied');
 perform pg_temp.assert_lifecycle((select count(*)=0 from public.financial_drafts),'Outsider draft RLS');
end $$;
select set_config('request.jwt.claim.sub','f1000000-0000-0000-0000-000000000001',true);
-- P2: effective allocations must not release debt before the actual reversal date.
do $$ declare b uuid:='f2000000-0000-0000-0000-000000000002'; account uuid; invoice uuid; payment uuid;
 r jsonb; p jsonb; cancellation jsonb; op uuid; begin
 r:=public.post_command(b,gen_random_uuid(),'setup','{"name":"Cash"}'); account:=(r->>'id')::uuid;
 r:=public.post_command(b,gen_random_uuid(),'invoice','{"transaction_date":"2026-12-01","party_id":"f3000000-0000-0000-0000-000000000002","warehouse_id":"f5000000-0000-0000-0000-000000000002","items":[{"catalog_item_id":"f6000000-0000-0000-0000-000000000003","quantity_milli":1000,"unit_price_minor":100}]}'); invoice:=(r->>'id')::uuid;
 p:=jsonb_build_object('transaction_date','2026-12-02','party_id','f3000000-0000-0000-0000-000000000002','financial_account_id',account,'amount_minor',100,'allocations',jsonb_build_array(jsonb_build_object('document_id',invoice,'amount_minor',100)));
 r:=public.post_command(b,gen_random_uuid(),'receipt',p); payment:=(r->>'id')::uuid;
 perform public.post_command(b,gen_random_uuid(),'correct',jsonb_build_object('transaction_date','2026-12-10','original_type','payment','original_id',payment,'reason','Late reversal'));
 op:=gen_random_uuid();
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''receipt'',%L)',b,op,p||'{"transaction_date":"2026-12-03"}'),'Backdated replacement receipt rejected','cannot precede a prior payment reversal');
 perform pg_temp.assert_lifecycle(not exists(select 1 from public.operations where business_id=b and id=op),'Backdated receipt leaves no operation');
 cancellation:=jsonb_build_object('transaction_date','2026-12-03','original_type','invoice','original_id',invoice,'reason','Backdated cancellation');
 op:=gen_random_uuid();
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''correct'',%L)',b,op,cancellation),'Backdated invoice cancellation rejected','cannot precede a prior payment reversal');
 perform pg_temp.assert_lifecycle(not exists(select 1 from public.operations where business_id=b and id=op),'Backdated cancellation leaves no operation');
 perform pg_temp.assert_lifecycle(public.cloud_report(b,'receivables',null,'2026-12-03')#>>'{data,balances,0,balance_minor}'='0','No negative AR between receipt and reversal');
 r:=public.post_command(b,gen_random_uuid(),'receipt',p||'{"transaction_date":"2026-12-10"}'); payment:=(r->>'id')::uuid;
 perform pg_temp.assert_lifecycle(r->>'total_minor'='100','Replacement on reversal date accepted');
 perform public.post_command(b,gen_random_uuid(),'correct',jsonb_build_object('transaction_date','2026-12-10','original_type','payment','original_id',payment,'reason','Reverse replacement'));
 perform public.post_command(b,gen_random_uuid(),'correct',cancellation||'{"transaction_date":"2026-12-10"}');
 perform pg_temp.assert_lifecycle((public.reconcile_business(b)->>'ok')::boolean,'Same-date dependent reversal and cancellation reconcile');
end $$;
-- P2: unchanged numeric totals cannot silently reinterpret a saved currency.
do $$ declare b uuid:='f2000000-0000-0000-0000-000000000003'; quote uuid; draft uuid; op uuid; r jsonb; document jsonb; begin
 document:='{"transaction_date":"2026-12-01","party_id":"f3000000-0000-0000-0000-000000000003","warehouse_id":"f5000000-0000-0000-0000-000000000003","items":[{"catalog_item_id":"f6000000-0000-0000-0000-000000000004","quantity_milli":1000,"unit_price_minor":10000}]}';
 r:=public.post_command(b,gen_random_uuid(),'quotation_save',jsonb_build_object('document',document,'valid_until','2026-12-10')); quote:=(r->>'id')::uuid;
 r:=public.post_command(b,gen_random_uuid(),'draft_save',jsonb_build_object('kind','invoice','document',document)); draft:=(r->>'id')::uuid;
 perform pg_temp.assert_lifecycle((select master_snapshot#>>'{business,currency_code}'='PKR' from public.financial_drafts where id=quote),'Quote saved in PKR without posted history');
 perform public.create_master(b,'business_settings',gen_random_uuid(),'{"key":"business_profile","value_json":{"currency_code":"USD"}}');
 perform pg_temp.assert_lifecycle((select currency_code='USD' from public.businesses where id=b),'Profile currency changes before posted history');
 perform public.post_command(b,gen_random_uuid(),'setup','{"name":"Cash"}');
 op:=gen_random_uuid();
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''quotation_convert'',%L)',b,op,jsonb_build_object('draft_id',quote,'expected_version',1,'transaction_date','2026-12-02')),'Quote currency reinterpretation rejected','Draft currency differs');
 perform pg_temp.assert_lifecycle(not exists(select 1 from public.operations where business_id=b and id=op) and (select state='draft' and version=1 from public.financial_drafts where id=quote),'Currency rejection rolls back quote and parent');
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''draft_finalize'',%L)',b,gen_random_uuid(),jsonb_build_object('draft_id',draft,'expected_version',1,'transaction_date','2026-12-02')),'Draft currency reinterpretation rejected','Draft currency differs');
 perform pg_temp.assert_lifecycle(not exists(select 1 from public.journal_entries where business_id=b),'Currency rejection creates no posted child');
 -- Explicit revision captures the new currency, making a subsequent conversion intentional.
 perform public.post_command(b,gen_random_uuid(),'quotation_save',jsonb_build_object('draft_id',quote,'expected_version',1,'document',document,'valid_until','2026-12-10'));
 r:=public.post_command(b,gen_random_uuid(),'quotation_convert',jsonb_build_object('draft_id',quote,'expected_version',2,'transaction_date','2026-12-02'));
 perform pg_temp.assert_lifecycle(r->>'total_minor'='10000' and (select business_snapshot->>'currency_code'='USD' from public.financial_documents where id=(r->>'id')::uuid),'Explicitly revised quote posts in new currency');
end $$;
savepoint lifecycle_additional;
do $$
declare b uuid:='f2000000-0000-0000-0000-000000000001'; account uuid; invoice uuid; purchase uuid; payment uuid;
 r jsonb; p jsonb; journal uuid; item uuid;
begin
 select id into account from public.financial_accounts where business_id=b and name='Cash';
 -- Product invoice cancellation restores its original moving-average cost.
 p:='{"transaction_date":"2026-12-06","party_id":"f3000000-0000-0000-0000-000000000001","warehouse_id":"f5000000-0000-0000-0000-000000000001","items":[{"catalog_item_id":"f6000000-0000-0000-0000-000000000001","quantity_milli":1000,"unit_price_minor":200}]}';
 r:=public.post_command(b,gen_random_uuid(),'invoice',p); invoice:=(r->>'id')::uuid;
 perform public.post_command(b,gen_random_uuid(),'correct',jsonb_build_object('transaction_date','2026-12-06','original_type','invoice','original_id',invoice,'reason','Product cancellation'));
 perform pg_temp.assert_lifecycle((select quantity_milli=11000 and inventory_value_minor=1100 from public.stock_balances where business_id=b and catalog_item_id='f6000000-0000-0000-0000-000000000001'),'Product cancellation exact stock/cost');
 -- Supplier reversal releases purchase debt and restores dated cash.
 p:=p||'{"party_id":"f4000000-0000-0000-0000-000000000001"}';
 r:=public.post_command(b,gen_random_uuid(),'purchase',p); purchase:=(r->>'id')::uuid;
 r:=public.post_command(b,gen_random_uuid(),'supplier_payment',jsonb_build_object('transaction_date','2026-12-06','party_id','f4000000-0000-0000-0000-000000000001','financial_account_id',account,'amount_minor',200,'allocations',jsonb_build_array(jsonb_build_object('document_id',purchase,'amount_minor',200)))); payment:=(r->>'id')::uuid;
 perform public.post_command(b,gen_random_uuid(),'correct',jsonb_build_object('transaction_date','2026-12-06','original_type','payment','original_id',payment,'reason','Wrong supplier payment'));
 perform public.post_command(b,gen_random_uuid(),'correct',jsonb_build_object('transaction_date','2026-12-06','original_type','purchase','original_id',purchase,'reason','Now unpaid'));
 perform pg_temp.assert_lifecycle((public.reconcile_business(b)->>'ok')::boolean,'Supplier payment reversal plus purchase cancellation reconciles');
 -- Returns prevent unpaid cancellation as well as payment reversal.
 p:='{"transaction_date":"2026-12-06","party_id":"f3000000-0000-0000-0000-000000000001","warehouse_id":"f5000000-0000-0000-0000-000000000001","items":[{"catalog_item_id":"f6000000-0000-0000-0000-000000000002","quantity_milli":1000,"unit_price_minor":200}]}';
 r:=public.post_command(b,gen_random_uuid(),'invoice',p); invoice:=(r->>'id')::uuid; item:=(r->'item_ids'->>0)::uuid;
 perform public.post_command(b,gen_random_uuid(),'sales_return',jsonb_build_object('transaction_date','2026-12-06','invoice_id',invoice,'items',jsonb_build_array(jsonb_build_object('invoice_item_id',item,'quantity_milli',500,'restock',false))));
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''correct'',%L)',b,gen_random_uuid(),jsonb_build_object('transaction_date','2026-12-06','original_type','invoice','original_id',invoice,'reason','Has return')),'Returned invoice cancellation','Documents with returns');
 -- Cash was spent by non-party activity: party ordering alone must not permit reversal.
 r:=public.post_command(b,gen_random_uuid(),'account_create','{"name":"Isolated bank","account_type":"bank"}'); account:=(r->>'id')::uuid;
 r:=public.post_command(b,gen_random_uuid(),'receipt',jsonb_build_object('transaction_date','2026-12-06','party_id','f3000000-0000-0000-0000-000000000001','financial_account_id',account,'amount_minor',5)); payment:=(r->>'id')::uuid;
 perform public.post_command(b,gen_random_uuid(),'owner_withdrawal',jsonb_build_object('transaction_date','2026-12-06','financial_account_id',account,'amount_minor',5));
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''correct'',%L)',b,gen_random_uuid(),jsonb_build_object('transaction_date','2026-12-06','original_type','payment','original_id',payment,'reason','Spent receipt')),'Spent cash reversal','Insufficient dated funds');
 perform pg_temp.assert_lifecycle((public.reconcile_business(b)->>'ok')::boolean,'Rejected corrections leave clean controls');
end $$;
rollback to lifecycle_additional;
do $$ declare b uuid:='f2000000-0000-0000-0000-000000000001'; operation public.operations%rowtype; version bigint; begin
 select * into operation from public.operations where business_id=b and command='draft_finalize' limit 1;
 select x.version into version from public.businesses x where x.id=b;
 perform public.set_business_archived(b,true,version,'Lifecycle archive retry');
 perform pg_temp.assert_lifecycle(public.post_command(b,operation.id,operation.command,operation.payload)=operation.result,'Archived completed lifecycle retry exact');
 perform pg_temp.reject_lifecycle(format('select public.post_command(%L,%L,''draft_save'',%L)',b,gen_random_uuid(),'{"kind":"invoice","document":{}}'),'Archived new draft rejected','Business is archived');
end $$;
reset role;
-- Privileged mutations are still blocked by append-only triggers.
select pg_temp.reject_lifecycle('update public.financial_corrections set reason=''Tamper''','Privileged correction history immutable','append-only');
savepoint lifecycle_corruption;
alter table public.financial_corrections disable trigger financial_history_immutable;
update public.financial_corrections set actor_user_id='f1000000-0000-0000-0000-000000000003';
select pg_temp.assert_lifecycle(exists(select 1 from jsonb_array_elements(public.reconcile_business('f2000000-0000-0000-0000-000000000001')->'issues') x
 where x->>'check'='lifecycle_correction_reference'),'Independent correction metadata corruption detected');
rollback to lifecycle_corruption;
set constraints all immediate;
do $$ begin raise notice 'Financial lifecycle assertions passed: %',currval('pg_temp.financial_lifecycle_assertions'); end $$;
rollback;
