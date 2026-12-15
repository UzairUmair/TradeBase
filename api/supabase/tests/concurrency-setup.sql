-- Committed, uniquely named synthetic fixtures are necessary for independent sessions.
-- This suite never resets a database or edits an existing fixture.
begin;
do $$ begin
 if current_database() !~ '^tradebase_test_[a-z0-9_]+$' then
  raise exception 'Concurrency checks require a disposable tradebase_test database';
 end if;
end $$;
insert into auth.users(id,email) values (:'actor', :'actor' || '@concurrency.example.test');
insert into public.businesses(id,name,currency_code,owner_user_id)
 values (:'business','Disposable concurrency fixture','PKR',:'actor');
insert into public.business_members(business_id,user_id,role,active)
 values (:'business',:'actor','owner',true) on conflict (business_id,user_id) do nothing;
insert into public.customers(id,business_id,name) values (:'customer',:'business','Race customer');
insert into public.suppliers(id,business_id,name) values (:'supplier',:'business','Race supplier');
insert into public.warehouses(id,business_id,name) values (:'warehouse',:'business','Race warehouse');
insert into public.catalog_items(id,business_id,name,sku,kind)
 values (:'item',:'business','Race product','RACE','product');
set local role authenticated;
select set_config('request.jwt.claim.sub', :'actor', true) as actor_claim,
 set_config('request.jwt.claim.role','authenticated',true) as role_claim \gset
select public.post_command(:'business',gen_random_uuid(),'setup','{"name":"Race cash"}') as setup_result \gset
select public.post_command(:'business',gen_random_uuid(),'purchase',
 jsonb_build_object('transaction_date','2026-12-04','party_id',:'supplier','warehouse_id',:'warehouse',
 'items',jsonb_build_array(jsonb_build_object('catalog_item_id',:'item','quantity_milli',5000,'unit_price_minor',10)))) as purchase_result \gset
commit;
