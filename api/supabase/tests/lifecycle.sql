-- psql -X -v ON_ERROR_STOP=1 after migrations 001-008.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
 ('b3100000-0000-0000-0000-000000000001','lifecycle-owner@example.test'),
 ('b3100000-0000-0000-0000-000000000002','lifecycle-member@example.test'),
 ('b3100000-0000-0000-0000-000000000003','lifecycle-outsider@example.test');
create function pg_temp.lifecycle_assert(ok boolean,label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAILED: %',label; end if; end $$;
create function pg_temp.lifecycle_reject(statement text,expected_state text,label text) returns void language plpgsql as $$
declare rejected boolean:=false;
begin
  begin execute statement;
  exception when others then
    if sqlstate<>expected_state then raise exception 'FAILED: %; expected %, got % (%)',label,expected_state,sqlstate,sqlerrm; end if;
    rejected:=true;
  end;
  perform pg_temp.lifecycle_assert(rejected,label);
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','b3100000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
do $$
declare b uuid; other_b uuid; account uuid; customer uuid:=gen_random_uuid(); unused_customer uuid:=gen_random_uuid();
  supplier uuid:=gen_random_uuid(); wh uuid:=gen_random_uuid(); product uuid:=gen_random_uuid();
  op uuid:=gen_random_uuid(); saved jsonb; invoice jsonb; p jsonb; v bigint; bv bigint; audit_count bigint;
begin
  b:=public.create_business('Lifecycle fixture','PKR',gen_random_uuid());
  other_b:=public.create_business('Lifecycle foreign fixture','PKR',gen_random_uuid());
  perform public.set_business_member(b,'b3100000-0000-0000-0000-000000000002','member',true);
  insert into public.customers(id,business_id,name) values(customer,b,'Customer'),(unused_customer,b,'Unused customer');
  insert into public.suppliers(id,business_id,name) values(supplier,b,'Supplier');
  insert into public.warehouses(id,business_id,name) values(wh,b,'Warehouse');
  insert into public.catalog_items(id,business_id,name,kind) values(product,b,'Product','product');
  saved:=public.post_command(b,op,'setup','{"name":"Cash"}'); account:=(saved->>'id')::uuid;
  perform pg_temp.lifecycle_reject(format('select public.set_business_member(%L,%L,''salesperson'',true)',b,'b3100000-0000-0000-0000-000000000002'),'22023','Unverified salesperson cannot be assigned');
  perform pg_temp.lifecycle_reject(format('select public.set_business_member(%L,%L,''manager'',true)',b,'b3100000-0000-0000-0000-000000000002'),'22023','Unverified manager cannot be assigned');
  perform pg_temp.lifecycle_reject(format('select public.set_business_member(%L,%L,''accountant'',true)',b,'b3100000-0000-0000-0000-000000000002'),'22023','Unverified accountant cannot be assigned');
  perform pg_temp.lifecycle_reject(format('update public.catalog_items set archived_at=now() where id=%L',product),'42501','Direct archive denied');
  perform pg_temp.lifecycle_reject(format('update public.catalog_items set name=''Bypass'' where id=%L',product),'42501','Raw ordinary master update denied');
  perform pg_temp.lifecycle_reject(format('update public.catalog_items set version=99 where id=%L',product),'42501','Raw forged version denied');
  perform pg_temp.lifecycle_reject(format('select public.update_master(%L,''catalog_items'',%L,1,''{"version":99}'')',b,product),'22023','Version cannot be forged through RPC');
  v:=public.set_master_archived(b,'customers',unused_customer,true,1,'Inactive customer');
  perform pg_temp.lifecycle_assert(v=2,'Archive increments version');
  perform pg_temp.lifecycle_assert(public.set_master_archived(b,'customers',unused_customer,true,v,'Retry')=v,'Same-state no-op');
  perform pg_temp.lifecycle_reject(format('update public.customers set name=''Changed'' where id=%L',unused_customer),'42501','Raw archived master edit denied');
  perform pg_temp.lifecycle_reject(format('select public.update_master(%L,''customers'',%L,2,''{"name":"Changed"}'')',b,unused_customer),'42501','Archived master edit denied through versioned RPC');
  perform pg_temp.lifecycle_reject(format('select public.set_master_archived(%L,''customers'',%L,false,1,''Stale'')',b,unused_customer),'40001','Stale version denied');
  perform pg_temp.lifecycle_reject(format('select public.set_master_archived(%L,''customers'',%L,false,2,''Foreign'')',other_b,unused_customer),'22023','Cross-business master denied');
  p:=jsonb_build_object('transaction_date','2026-12-04','party_id',unused_customer,'financial_account_id',account,'amount_minor',1);
  perform pg_temp.lifecycle_reject(format('select public.post_command(%L,%L,''receipt'',%L::jsonb)',b,gen_random_uuid(),p),'23514','Archived customer payment denied');
  perform pg_temp.lifecycle_assert(public.set_master_archived(b,'customers',unused_customer,false,2,'Reactivated')=3,'Restore increments version');
  p:=jsonb_build_object('transaction_date','2026-12-04','party_id',supplier,'warehouse_id',wh,'items',jsonb_build_array(jsonb_build_object('catalog_item_id',product,'quantity_milli',1000,'unit_price_minor',100)));
  perform public.post_command(b,gen_random_uuid(),'purchase',p);
  perform pg_temp.lifecycle_reject(format('select public.set_master_archived(%L,''catalog_items'',%L,true,1,''Stock'')',b,product),'23514','Product with stock cannot archive');
  perform pg_temp.lifecycle_reject(format('select public.set_master_archived(%L,''warehouses'',%L,true,1,''Stock'')',b,wh),'23514','Warehouse with stock cannot archive');
  perform pg_temp.lifecycle_reject(format('select public.set_master_archived(%L,''suppliers'',%L,true,1,''Debt'')',b,supplier),'23514','Supplier with payable cannot archive');
  perform pg_temp.lifecycle_reject(format('update public.catalog_items set kind=''service'' where id=%L',product),'42501','Raw catalog kind update denied');
  perform pg_temp.lifecycle_reject(format('select public.update_master(%L,''catalog_items'',%L,1,''{"kind":"service"}'')',b,product),'23514','History prevents kind change through authorized RPC');
  perform pg_temp.lifecycle_assert((select kind='product' and version=1 from public.catalog_items where id=product),'Rejected kind change preserves product and version');
  p:=p||jsonb_build_object('party_id',customer);
  invoice:=public.post_command(b,gen_random_uuid(),'invoice',p);
  perform pg_temp.lifecycle_reject(format('select public.set_master_archived(%L,''customers'',%L,true,1,''Debt'')',b,customer),'23514','Customer with receivable cannot archive');
  v:=public.set_master_archived(b,'catalog_items',product,true,1,'Sold out');
  perform pg_temp.lifecycle_reject(format('select public.post_command(%L,%L,''invoice'',%L::jsonb)',b,gen_random_uuid(),p),'23514','Archived item invoice denied');
  perform pg_temp.lifecycle_reject(format('select public.post_command(%L,%L,''purchase'',%L::jsonb)',b,gen_random_uuid(),p||jsonb_build_object('party_id',supplier)),'23514','Archived item purchase denied');
  p:=jsonb_build_object('transaction_date','2026-12-04','invoice_id',invoice->>'id','items',jsonb_build_array(jsonb_build_object('invoice_item_id',invoice->'item_ids'->>0,'quantity_milli',1000,'restock',true)));
  perform public.post_command(b,gen_random_uuid(),'sales_return',p);
  perform pg_temp.lifecycle_assert((select quantity_milli=1000 from public.stock_balances where business_id=b and catalog_item_id=product),'Historical return can restock archived product');
  select version into bv from public.businesses where id=b;
  bv:=public.set_business_archived(b,true,bv,'Business pause');
  perform pg_temp.lifecycle_assert(public.post_command(b,op,'setup','{"name":"Cash"}')=saved,'Committed retry survives business archival');
  perform pg_temp.lifecycle_reject(format('select public.post_command(%L,%L,''setup'',''{"name":"Different"}'')',b,op),'P0001','Archived retry still validates payload collision');
  perform pg_temp.lifecycle_reject(format('select public.post_command(%L,%L,''expense'',''{}'')',b,op),'P0001','Archived retry still validates command collision');
  perform pg_temp.lifecycle_reject(format('select public.post_command(%L,%L,''setup'',''{}'')',b,gen_random_uuid()),'55000','New archived business commands denied');
  perform pg_temp.lifecycle_reject(format('insert into public.customers(business_id,name) values(%L,''Blocked'')',b),'55000','Archived business master create denied');
  perform pg_temp.lifecycle_reject(format('update public.customers set name=''Blocked'' where id=%L',customer),'42501','Raw archived business master update denied');
  perform pg_temp.lifecycle_reject(format('select public.update_master(%L,''customers'',%L,1,''{"name":"Blocked"}'')',b,customer),'55000','Archived business master update denied through versioned RPC');
  perform pg_temp.lifecycle_reject(format('select public.set_master_archived(%L,''catalog_items'',%L,false,%s,''Blocked'')',b,product,v),'55000','Archived business master restore denied');
  perform pg_temp.lifecycle_assert((select count(*)>0 from public.financial_documents where business_id=b),'Archived history remains readable');
  perform set_config('request.jwt.claim.sub','b3100000-0000-0000-0000-000000000002',true);
  perform pg_temp.lifecycle_reject(format('select public.set_business_archived(%L,false,%s,''Member'')',b,bv),'42501','Member cannot restore');
  perform pg_temp.lifecycle_assert(public.post_command(b,op,'setup','{"name":"Cash"}')=saved,'Active member retry survives changed command permission');
  perform set_config('request.jwt.claim.sub','b3100000-0000-0000-0000-000000000003',true);
  perform pg_temp.lifecycle_assert(not exists(select 1 from public.lifecycle_audit where business_id=b),'Outsider audit RLS');
  perform pg_temp.lifecycle_reject(format('select public.post_command(%L,%L,''setup'',''{"name":"Cash"}'')',b,op),'42501','Outsider cannot retry');
  perform set_config('request.jwt.claim.sub','b3100000-0000-0000-0000-000000000001',true);
  perform public.set_business_archived(b,false,bv,'Resume');
  select count(*) into audit_count from public.lifecycle_audit where business_id=b;
  perform pg_temp.lifecycle_assert(audit_count=5,'Only actual lifecycle transitions are audited');
  perform pg_temp.lifecycle_reject(format('update public.lifecycle_audit set reason=''Forged'' where business_id=%L',b),'42501','Audit direct writes denied');
  perform pg_temp.lifecycle_assert(not has_function_privilege('authenticated','app_private.post_command_v1(uuid,uuid,text,jsonb)','EXECUTE'),'Underlying command private');
  perform pg_temp.lifecycle_assert(not has_function_privilege('authenticated','app_private.require_command_access(uuid,text)','EXECUTE'),'Command helper private');
  perform pg_temp.lifecycle_assert(not has_table_privilege('authenticated','app_private.lifecycle_permits','INSERT'),'Permit cannot be forged');
end $$;
reset role;
-- Run private helper contract checks as the harness owner, retaining real JWTs.
-- This also catches later migrations accidentally replacing the shared allowlist.
do $$ declare b uuid; cmd text; denied boolean; begin
  select id into b from public.businesses where name='Lifecycle fixture';
  perform set_config('request.jwt.claim.sub','b3100000-0000-0000-0000-000000000001',true);
  foreach cmd in array array['account_create','account_transfer','account_transfer_reversal','cash_sale',
    'opening_stock','stock_adjustment','stock_transfer','stock_reconcile','purchase_return','attachment_write','master_write'] loop
    perform app_private.require_command_access(b,cmd);
  end loop;
  perform set_config('request.jwt.claim.sub','b3100000-0000-0000-0000-000000000002',true);
  foreach cmd in array array['cash_sale','attachment_write','master_write'] loop
    perform app_private.require_command_access(b,cmd);
  end loop;
  foreach cmd in array array['account_create','account_transfer','account_transfer_reversal',
    'opening_stock','stock_adjustment','stock_transfer','stock_reconcile','purchase_return'] loop
    denied:=false;
    begin perform app_private.require_command_access(b,cmd);
    exception when insufficient_privilege then denied:=true; end;
    perform pg_temp.lifecycle_assert(denied,'Member denied administrative command: '||cmd);
  end loop;
end $$;
-- Independently inspect every new definer's execution grants and search path.
do $$ declare f record; begin
  for f in select p.* from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','app_private') and p.prosecdef loop
    if not exists(select 1 from unnest(f.proconfig) s where s like 'search_path=%' and s not like '%public%') then
      raise exception 'Unsafe definer path: %',f.proname; end if;
    if has_function_privilege('anon',f.oid,'EXECUTE') then raise exception 'Anonymous definer execution: %',f.proname; end if;
    if exists(select 1 from aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') then
      raise exception 'PUBLIC definer execution: %',f.proname; end if;
  end loop;
end $$;
select 'PASS: lifecycle, retries, role gates, archived masters, balances, audit and definer hardening' as acceptance;
rollback;
