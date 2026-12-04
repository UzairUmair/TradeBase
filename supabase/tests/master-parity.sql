-- Native PostgreSQL acceptance; run after migrations as migration owner.
begin;
create function pg_temp.assert_true(v boolean,m text) returns void language plpgsql as $$
begin if v is distinct from true then raise exception 'ASSERT: %',m; end if; end $$;
create function pg_temp.expect_error(q text,s text) returns void language plpgsql as $$
begin begin execute q; exception when others then
 if sqlstate=s then return; end if; raise exception 'Expected %, got %: %',s,sqlstate,sqlerrm;
 end; raise exception 'Expected error %: %',s,q; end $$;
insert into auth.users(id,email) values
 ('a6000000-0000-0000-0000-000000000001','master-owner@example.invalid'),
 ('a6000000-0000-0000-0000-000000000002','master-member@example.invalid'),
 ('a6000000-0000-0000-0000-000000000003','master-stranger@example.invalid');
create temp table master_fixture(k text primary key,id uuid);
grant select,insert on master_fixture to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','a6000000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","is_anonymous":false}',true);
insert into master_fixture values('business',public.create_business('Master parity','PKR','b6000000-0000-0000-0000-000000000001'));
select public.set_business_member((select id from master_fixture where k='business'),'a6000000-0000-0000-0000-000000000002','member');
select public.create_master(id,'units','c6000000-0000-0000-0000-000000000001','{"name":"Piece","short_name":"pc"}') from master_fixture where k='business';
select public.create_master(id,'categories','c6000000-0000-0000-0000-000000000002','{"name":"Products","kind":"product"}') from master_fixture where k='business';
select public.create_master(id,'categories','c6000000-0000-0000-0000-000000000003','{"name":"Customers","kind":"customer"}') from master_fixture where k='business';
insert into public.catalog_items(id,business_id,name,sku,barcode,unit_id,category_id,retail_price_minor)
 select 'c6000000-0000-0000-0000-000000000004',id,'Parent',' SKU-1 ',' BC-1 ','c6000000-0000-0000-0000-000000000001','c6000000-0000-0000-0000-000000000002',250 from master_fixture where k='business';
insert into public.catalog_items(id,business_id,name,unit_id)
 select 'c6000000-0000-0000-0000-000000000005',id,'Child','c6000000-0000-0000-0000-000000000001' from master_fixture where k='business';
select public.create_master(id,'catalog_variant_links','c6000000-0000-0000-0000-000000000009','{"parent_catalog_item_id":"c6000000-0000-0000-0000-000000000004","child_catalog_item_id":"c6000000-0000-0000-0000-000000000005","label":"Blue"}') from master_fixture where k='business';
select pg_temp.assert_true((select count(*)=2 from public.catalog_items),'variants retain independent catalog identities');
select pg_temp.expect_error($q$insert into public.catalog_items(business_id,name,sku) select id,'Duplicate','sku-1' from master_fixture where k='business'$q$,'23505');
select pg_temp.expect_error($q$insert into public.catalog_items(business_id,name,barcode) select id,'Duplicate','bc-1' from master_fixture where k='business'$q$,'23505');
select pg_temp.expect_error($q$insert into public.customers(business_id,name,category_id) select id,'Wrong kind','c6000000-0000-0000-0000-000000000002' from master_fixture where k='business'$q$,'23514');
insert into public.customers(id,business_id,name,code,contact_person,phone,email,address,city,category_id,credit_limit_minor,credit_days,notes)
 select 'c6000000-0000-0000-0000-000000000006',id,'Customer','C1','Person','123','c@example.invalid','Street','City','c6000000-0000-0000-0000-000000000003',5000,30,'Notes' from master_fixture where k='business';
insert into public.warehouses(id,business_id,name,is_default) select 'c6000000-0000-0000-0000-000000000007',id,'Main',true from master_fixture where k='business';
select public.create_master(id,'business_settings','c6000000-0000-0000-0000-000000000008','{"key":"default_warehouse_id","value_json":"c6000000-0000-0000-0000-000000000007"}') from master_fixture where k='business';
select public.create_master(id,'business_settings',gen_random_uuid(),'{"key":"default_payment_method","value_json":"easypaisa"}') from master_fixture where k='business';
select public.create_master(id,'business_settings',gen_random_uuid(),'{"key":"invoice_preferences","value_json":{"prefix":"INV","tax_inclusive":true,"terms":"Due"}}') from master_fixture where k='business';
select pg_temp.expect_error($q$select public.create_master(id,'business_settings',gen_random_uuid(),'{"key":"default_tax_rate_bps","value_json":1.5}') from master_fixture where k='business'$q$,'23514');
select pg_temp.expect_error($q$select public.create_master(id,'business_settings',gen_random_uuid(),'{"key":"negative_stock_allowed","value_json":true}') from master_fixture where k='business'$q$,'23514');
select pg_temp.expect_error($q$update public.units set name='Bypass'$q$,'42501');
do $$ declare t text; begin
 foreach t in array array['customers','suppliers','warehouses','catalog_items','categories','units','business_settings'] loop
  perform pg_temp.assert_true(not has_table_privilege('authenticated','public.'||t,'UPDATE'),t||' has no client update grant');
  perform pg_temp.expect_error(format('update public.%I set business_id=business_id',t),'42501');
 end loop;
end $$;
select pg_temp.assert_true((public.update_master((select id from master_fixture where k='business'),'customers','c6000000-0000-0000-0000-000000000006',1,'{"name":"Updated","credit_limit_minor":6000}')->>'version')::bigint=2,'RPC increments one version');
select pg_temp.expect_error($q$select public.update_master((select id from master_fixture where k='business'),'customers','c6000000-0000-0000-0000-000000000006',1,'{"name":"Stale"}')$q$,'40001');
select pg_temp.expect_error($q$select public.update_master((select id from master_fixture where k='business'),'customers','c6000000-0000-0000-0000-000000000006',2,'{"credit_limit_minor":1.5}')$q$,'22023');
select pg_temp.expect_error($q$select public.update_master((select id from master_fixture where k='business'),'customers','c6000000-0000-0000-0000-000000000006',2,'{"credit_limit_minor":9007199254740992}')$q$,'22023');
select pg_temp.expect_error($q$select public.update_master((select id from master_fixture where k='business'),'customers','c6000000-0000-0000-0000-000000000006',2,'{"business_id":null}')$q$,'22023');
select pg_temp.expect_error($q$select public.update_master((select id from master_fixture where k='business'),'customers','c6000000-0000-0000-0000-000000000006',2,'{"is_walk_in":true}')$q$,'22023');
select pg_temp.expect_error($q$select public.update_master((select id from master_fixture where k='business'),'catalog_items','c6000000-0000-0000-0000-000000000005',1,'{"unit_id":null}')$q$,'23514');
select pg_temp.expect_error($q$select public.create_master(id,'catalog_variant_links',gen_random_uuid(),'{"parent_catalog_item_id":"c6000000-0000-0000-0000-000000000005","child_catalog_item_id":"c6000000-0000-0000-0000-000000000004","label":"Nested"}') from master_fixture where k='business'$q$,'23514');
insert into public.suppliers(id,business_id,name,code,contact_person,phone,email,address,city,payment_terms_days,notes)
 select 'c6000000-0000-0000-0000-000000000010',id,'Supplier','S1','Agent','123','s@example.invalid','Street','City',15,'Notes' from master_fixture where k='business';
select public.create_master(id,'business_settings','c6000000-0000-0000-0000-000000000014',
 '{"key":"business_profile","value_json":{"name":"Profile business","owner_name":"Owner","phone":"123","email":"business@example.invalid","address":"Street","city":"Lahore","country":"Pakistan","timezone":"Asia/Karachi","date_format":"YYYY-MM-DD","registration_no":"REG","ntn":"NTN","strn":"STRN","fiscal_year_start":"07-01","logo_uri":null}}') from master_fixture where k='business';
select pg_temp.assert_true((select name='Profile business' and version=2 from public.businesses where id=(select id from master_fixture where k='business')),'profile name synchronizes canonical business and version');
select pg_temp.assert_true((select value_json @> '{"owner_name":"Owner","phone":"123","email":"business@example.invalid","address":"Street","city":"Lahore","country":"Pakistan","timezone":"Asia/Karachi","date_format":"YYYY-MM-DD","registration_no":"REG","ntn":"NTN","strn":"STRN","fiscal_year_start":"07-01","logo_uri":null,"currency_code":"PKR"}'::jsonb from public.business_settings where key='business_profile'),'all profile metadata is stored without dropping fields');
select public.update_master(business_id,'business_settings',id,1,jsonb_build_object('value_json',value_json||'{"currency_code":"USD"}'::jsonb)) from public.business_settings where key='business_profile';
select pg_temp.assert_true((select currency_code='USD' from public.businesses where id=(select id from master_fixture where k='business')),'currency may change before financial history');
select pg_temp.expect_error($q$select public.update_master(business_id,'business_settings',id,1,jsonb_build_object('value_json',value_json)) from public.business_settings where key='business_profile'$q$,'40001');
select pg_temp.expect_error($q$select public.update_master(business_id,'business_settings',id,2,jsonb_build_object('value_json',value_json||'{"owner_name":42}'::jsonb)) from public.business_settings where key='business_profile'$q$,'23514');
select pg_temp.expect_error($q$select public.update_master(business_id,'business_settings',id,2,jsonb_build_object('value_json',value_json||'{"fiscal_year_start":"02-30"}'::jsonb)) from public.business_settings where key='business_profile'$q$,'23514');
select pg_temp.expect_error($q$select public.update_master(business_id,'business_settings',id,2,jsonb_build_object('value_json',value_json||'{"timezone":"Imaginary/Timezone"}'::jsonb)) from public.business_settings where key='business_profile'$q$,'23514');
select pg_temp.expect_error($q$select public.update_master(business_id,'business_settings',id,2,jsonb_build_object('value_json',value_json||'{"date_format":"DD-YY"}'::jsonb)) from public.business_settings where key='business_profile'$q$,'23514');
select pg_temp.expect_error($q$select public.update_master(business_id,'business_settings',id,2,jsonb_build_object('value_json',value_json||'{"currency_code":"usd"}'::jsonb)) from public.business_settings where key='business_profile'$q$,'23514');
select pg_temp.expect_error($q$select public.update_master(business_id,'business_settings',id,2,jsonb_build_object('value_json',value_json||'{"owner_user_id":"a6000000-0000-0000-0000-000000000002"}'::jsonb)) from public.business_settings where key='business_profile'$q$,'P0001');
select public.post_command(id,'b6000000-0000-0000-0000-000000000002','setup','{}') from master_fixture where k='business';
select public.create_master(f.id,'business_settings',gen_random_uuid(),jsonb_build_object('key','default_financial_account_id','value_json',a.id))
 from master_fixture f join public.financial_accounts a on a.business_id=f.id where f.k='business';
select public.post_command(id,'b6000000-0000-0000-0000-000000000006','account_create','{"name":"Bank account","account_type":"bank"}') from master_fixture where k='business';
select public.update_master(f.id,'business_settings',s.id,s.version,jsonb_build_object('value_json',a.id))
 from master_fixture f join public.business_settings s on s.business_id=f.id and s.key='default_financial_account_id'
 join public.financial_accounts a on a.business_id=f.id and a.account_type='bank' where f.k='business';
select pg_temp.assert_true(exists(select 1 from public.business_settings s join public.financial_accounts a
 on a.business_id=s.business_id and a.id::text=s.value_json#>>'{}' where s.key='default_financial_account_id' and a.account_type='bank'),'default account accepts noninitial bank ID from migration 005');
select pg_temp.expect_error($q$select public.update_master(id,'business_settings','c6000000-0000-0000-0000-000000000008',1,'{"value_json":"c6000000-0000-0000-0000-000000000010"}') from master_fixture where k='business'$q$,'23514');
select public.post_command(id,'b6000000-0000-0000-0000-000000000003','purchase',
 '{"transaction_date":"2026-12-04","party_id":"c6000000-0000-0000-0000-000000000010","warehouse_id":"c6000000-0000-0000-0000-000000000007","items":[{"catalog_item_id":"c6000000-0000-0000-0000-000000000004","quantity_milli":1000,"unit_price_minor":100}]}') from master_fixture where k='business';
select pg_temp.expect_error($q$select public.update_master(business_id,'business_settings',id,2,jsonb_build_object('value_json',value_json||'{"currency_code":"GBP"}'::jsonb)) from public.business_settings where key='business_profile'$q$,'23514');
select pg_temp.assert_true((select version=2 and value_json->>'currency_code'='USD' from public.business_settings where key='business_profile'),'failed currency edit rolls back profile version and snapshot');
select pg_temp.assert_true((select currency_code='USD' and version=3 from public.businesses where id=(select id from master_fixture where k='business')),'failed currency edit preserves canonical currency and version');
select public.update_master(business_id,'business_settings',id,2,jsonb_build_object('value_json',value_json||'{"owner_name":"New contact"}'::jsonb)) from public.business_settings where key='business_profile';
select pg_temp.assert_true((select version=3 and value_json->>'owner_name'='New contact' and value_json->>'registration_no'='REG' and value_json->>'currency_code'='USD' from public.business_settings where key='business_profile'),'metadata remains editable after history without losing profile or currency');
select pg_temp.expect_error($q$select public.update_master(id,'catalog_items','c6000000-0000-0000-0000-000000000004',1,'{"category_id":null}') from master_fixture where k='business'$q$,'23514');
select pg_temp.expect_error($q$select public.update_master(id,'units','c6000000-0000-0000-0000-000000000001',1,'{"short_name":"kg"}') from master_fixture where k='business'$q$,'23514');
select pg_temp.expect_error($q$select public.update_master(id,'categories','c6000000-0000-0000-0000-000000000002',1,'{"kind":"service"}') from master_fixture where k='business'$q$,'23514');
insert into public.warehouses(id,business_id,name) select 'c6000000-0000-0000-0000-000000000011',id,'Second' from master_fixture where k='business';
select public.update_master(id,'business_settings','c6000000-0000-0000-0000-000000000008',1,'{"value_json":"c6000000-0000-0000-0000-000000000011"}') from master_fixture where k='business';
select pg_temp.assert_true((select count(*)=1 and bool_and(id='c6000000-0000-0000-0000-000000000011') from public.warehouses where is_default),'setting atomically switches the single default warehouse');
select pg_temp.expect_error($q$select public.update_master(id,'warehouses','c6000000-0000-0000-0000-000000000007',2,'{"is_default":true}') from master_fixture where k='business'$q$,'23514');
insert into public.catalog_items(id,business_id,name,sku) select 'c6000000-0000-0000-0000-000000000012',id,'Retired SKU','REUSE' from master_fixture where k='business';
select public.set_master_archived(id,'catalog_items','c6000000-0000-0000-0000-000000000012',true,1,'Reuse fixture') from master_fixture where k='business';
insert into public.catalog_items(business_id,name,sku) select id,'Replacement',' reuse ' from master_fixture where k='business';
select pg_temp.expect_error($q$select public.set_master_archived(id,'catalog_items','c6000000-0000-0000-0000-000000000012',false,2,'Collision') from master_fixture where k='business'$q$,'23505');
insert into master_fixture values('foreign',public.create_business('Other master business','PKR','b6000000-0000-0000-0000-000000000004'));
select public.create_master(id,'units','c6000000-0000-0000-0000-000000000013','{"name":"Foreign unit","short_name":"f"}') from master_fixture where k='foreign';
select pg_temp.expect_error($q$insert into public.catalog_items(business_id,name,unit_id) select id,'Foreign unit assignment','c6000000-0000-0000-0000-000000000013' from master_fixture where k='business'$q$,'23514');
select public.post_command(id,'b6000000-0000-0000-0000-000000000005','setup','{}') from master_fixture where k='foreign';
select pg_temp.expect_error($q$select public.update_master(f.id,'business_settings',s.id,s.version,jsonb_build_object('value_json',a.id))
 from master_fixture f join public.business_settings s on s.business_id=f.id and s.key='default_financial_account_id'
 cross join public.financial_accounts a where f.k='business' and a.business_id=(select id from master_fixture where k='foreign')$q$,'23514');
select set_config('request.jwt.claim.sub','a6000000-0000-0000-0000-000000000002',true);
select pg_temp.assert_true((select count(*)=1 from public.units),'member reads master definitions');
select pg_temp.expect_error($q$update public.customers set phone='Bypass' where id='c6000000-0000-0000-0000-000000000006'$q$,'42501');
select public.update_master(id,'customers','c6000000-0000-0000-0000-000000000006',2,'{"phone":"456"}') from master_fixture where k='business';
select pg_temp.assert_true((select version=3 and phone='456' from public.customers where id='c6000000-0000-0000-0000-000000000006'),'RPC requires expected version and increments once');
select pg_temp.expect_error($q$select public.update_master(id,'catalog_items','c6000000-0000-0000-0000-000000000004',1,'{"retail_price_minor":500}') from master_fixture where k='business'$q$,'42501');
select pg_temp.expect_error($q$update public.catalog_items set retail_price_minor=500 where id='c6000000-0000-0000-0000-000000000004'$q$,'42501');
select pg_temp.expect_error($q$select public.create_master(id,'business_settings',gen_random_uuid(),'{"key":"default_tax_rate_bps","value_json":100}') from master_fixture where k='business'$q$,'42501');
select pg_temp.expect_error($q$select public.update_master(business_id,'business_settings',id,3,jsonb_build_object('value_json',value_json||'{"owner_name":"Member bypass"}'::jsonb)) from public.business_settings where key='business_profile'$q$,'42501');
select set_config('request.jwt.claim.sub','a6000000-0000-0000-0000-000000000003',true);
do $$ declare t text; n integer; begin
 foreach t in array array['categories','units','business_settings','catalog_variant_links'] loop
  execute format('select count(*) from public.%I',t) into n;
  perform pg_temp.assert_true(n=0,t||' hidden from stranger');
  perform pg_temp.expect_error(format('update public.%I set business_id=business_id',t),'42501');
  perform pg_temp.expect_error(format('delete from public.%I',t),'42501');
 end loop;
end $$;
select pg_temp.expect_error($q$insert into public.units(business_id,name,short_name) select id,'Foreign','f' from master_fixture where k='business'$q$,'42501');
select pg_temp.expect_error($q$select public.update_master((select id from master_fixture where k='business'),'customers','c6000000-0000-0000-0000-000000000006',3,'{"name":"Stolen"}')$q$,'42501');
select set_config('request.jwt.claim.sub','a6000000-0000-0000-0000-000000000001',true);
select pg_temp.assert_true((select customers.name='Updated' and retail_price_minor=250 from public.customers cross join public.catalog_items where customers.id='c6000000-0000-0000-0000-000000000006' and catalog_items.id='c6000000-0000-0000-0000-000000000004'),'denied writes preserve master values');
select public.set_business_archived(id,true,version,'Archived fixture') from public.businesses where id=(select id from master_fixture where k='business');
select pg_temp.expect_error($q$select public.create_master(id,'units',gen_random_uuid(),'{"name":"Archived","short_name":"a"}') from master_fixture where k='business'$q$,'55000');
select pg_temp.expect_error($q$select public.update_master((select id from master_fixture where k='business'),'customers','c6000000-0000-0000-0000-000000000006',3,'{"name":"Archived edit"}')$q$,'55000');
set local role anon;
do $$ declare t text; begin
 foreach t in array array['categories','units','business_settings','catalog_variant_links'] loop
  perform pg_temp.expect_error(format('select * from public.%I',t),'42501');
  perform pg_temp.expect_error(format('insert into public.%I default values',t),'42501');
  perform pg_temp.expect_error(format('update public.%I set business_id=business_id',t),'42501');
  perform pg_temp.expect_error(format('delete from public.%I',t),'42501');
 end loop;
end $$;
reset role;
select pg_temp.expect_error($q$update public.businesses set currency_code='GBP' where id=(select id from master_fixture where k='business')$q$,'23514');
set constraints all immediate;
rollback;
