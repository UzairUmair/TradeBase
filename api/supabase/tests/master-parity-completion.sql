-- Run with psql ON_ERROR_STOP after 012. All fixture changes roll back.
-- Optional upgrade vector: seed a pre-012 account with a posted balance of 321,
-- then pass -v upgrade_business_id=UUID -v upgrade_account_id=UUID after applying 012.
begin;
create function pg_temp.assert_true(v boolean,m text) returns void language plpgsql as $$
begin if v is distinct from true then raise exception 'ASSERT: %',m; end if; end $$;
\if :{?upgrade_business_id}
select pg_temp.assert_true((select version=1 and archived_at is null and created_at is null and updated_at is null
 from public.financial_accounts where business_id=:'upgrade_business_id' and id=:'upgrade_account_id'),
 'upgrade preserves legacy account and marks unknown timestamps honestly');
select pg_temp.assert_true((select count(*)=0 from public.master_audit where business_id=:'upgrade_business_id'),
 'upgrade never fabricates audit history');
select pg_temp.assert_true((select sum(l.debit_minor::numeric-l.credit_minor)=321 from public.journal_lines l
 join public.journal_entries e on e.business_id=l.business_id and e.id=l.journal_entry_id
 where l.business_id=:'upgrade_business_id' and l.financial_account_id=:'upgrade_account_id' and e.state='posted'),
 'upgrade preserves preexisting posted account balance exactly');
\endif
create function pg_temp.expect_error(q text,s text) returns void language plpgsql as $$
begin begin execute q; exception when others then
 if sqlstate=s then return; end if; raise exception 'Expected %, got %: %',s,sqlstate,sqlerrm;
 end; raise exception 'Expected error %: %',s,q; end $$;
insert into auth.users(id,email) values
 ('a1200000-0000-0000-0000-000000000001','completion-owner@example.invalid'),
 ('a1200000-0000-0000-0000-000000000002','completion-stranger@example.invalid');
set local role authenticated;
select set_config('request.jwt.claim.sub','a1200000-0000-0000-0000-000000000001',true);
select set_config('request.jwt.claims','{"role":"authenticated","is_anonymous":false}',true);
do $$
declare b uuid; other_business uuid; op uuid:=gen_random_uuid(); entity uuid:=gen_random_uuid();
 r jsonb; again jsonb; account_id uuid; second_id uuid; pref uuid:=gen_random_uuid(); retry_op uuid:=gen_random_uuid(); retry_entity uuid:=gen_random_uuid();
begin
 b:=public.create_business('Completion vectors','PKR',gen_random_uuid());
 other_business:=public.create_business('Other completion','PKR',gen_random_uuid());
 r:=public.create_master_idempotent(b,op,'units',entity,'{"name":"Piece","short_name":"pc"}');
 perform pg_temp.assert_true(r->>'id'=entity::text and r->>'version'='1','create result preserves stable UUID and initial version');
 again:=public.create_master_idempotent(b,op,'units',entity,'{"short_name":"pc","name":"Piece"}');
 perform pg_temp.assert_true(again=r,'JSONB-equivalent retry returns original result');
 perform pg_temp.assert_true((select count(*)=1 from public.master_audit where entity_id=entity),'retry emits no duplicate audit');
 perform public.update_master(b,'units',entity,1,'{"name":"Pieces"}');
 perform pg_temp.assert_true(public.create_master_idempotent(b,op,'units',entity,'{"name":"Piece","short_name":"pc"}')=r,'retry returns original receipt after later edits');
 perform pg_temp.assert_true((select name='Pieces' and version=2 from public.units where id=entity),'retry never overwrites later version');
 perform pg_temp.expect_error(format('select public.create_master_idempotent(%L,%L,''units'',%L,''{"name":"Changed","short_name":"pc"}'')',b,op,entity),'22023');
 perform pg_temp.expect_error(format('select public.create_master_idempotent(%L,%L,''units'',%L,''{"name":"Piece","short_name":"pc"}'')',b,op,gen_random_uuid()),'22023');
 perform pg_temp.expect_error(format('select public.create_master_idempotent(%L,%L,''categories'',%L,''{"name":"Piece","short_name":"pc"}'')',b,op,entity),'22023');
 perform pg_temp.expect_error(format('select public.create_master(%L,''units'',%L,''{"name":"Again","short_name":"again"}'')',b,entity),'23505');
 perform public.create_master_idempotent(other_business,op,'units',gen_random_uuid(),'{"name":"Other","short_name":"pc"}');
 perform pg_temp.assert_true((select count(*)=2 from public.master_audit where entity_id=entity),'create and update each audited once');
 perform pg_temp.assert_true((select before_snapshot->>'name'='Piece' and after_snapshot->>'name'='Pieces' and actor_user_id=auth.uid() from public.master_audit where entity_id=entity and action='update'),'audit captures actual before/after and actor');
 perform public.create_master_idempotent(b,gen_random_uuid(),'customers',gen_random_uuid(),'{"name":"Customer","credit_limit_minor":101,"credit_days":3}');
 perform public.create_master_idempotent(b,gen_random_uuid(),'suppliers',gen_random_uuid(),'{"name":"Supplier","payment_terms_days":7}');
 perform public.create_master_idempotent(b,gen_random_uuid(),'warehouses',gen_random_uuid(),'{"name":"Warehouse"}');
 perform public.create_master_idempotent(b,gen_random_uuid(),'catalog_items',gen_random_uuid(),'{"name":"Service","kind":"service","tracks_inventory":false}');
 perform pg_temp.expect_error(format('select public.create_master_idempotent(%L,%L,''customers'',%L,''{"name":"Fraction","credit_limit_minor":1.5}'')',b,gen_random_uuid(),gen_random_uuid()),'22023');
 perform pg_temp.expect_error(format('select public.create_master_idempotent(%L,%L,''customers'',%L,''{"name":"Overflow","credit_limit_minor":9007199254740992}'')',b,gen_random_uuid(),gen_random_uuid()),'22023');
 perform pg_temp.expect_error(format('select public.create_master_idempotent(%L,%L,''customers'',%L,''{"name":"Walk-in","is_walk_in":true}'')',b,gen_random_uuid(),gen_random_uuid()),'22023');
 perform pg_temp.expect_error(format('select public.create_master_idempotent(%L,%L,''catalog_items'',%L,''{"name":"Untracked","kind":"product","tracks_inventory":false}'')',b,gen_random_uuid(),gen_random_uuid()),'23514');
 perform pg_temp.expect_error(format('select public.create_master_idempotent(%L,%L,''units'',%L,''{"name":"","short_name":"retry"}'')',b,retry_op,retry_entity),'23514');
 perform public.create_master_idempotent(b,retry_op,'units',retry_entity,'{"name":"Recovered","short_name":"retry"}');
 perform pg_temp.assert_true((select count(*)=1 from public.master_audit where entity_id=retry_entity),'failed creation rolls back audit and leaves operation reusable');
 perform public.post_command(b,gen_random_uuid(),'setup','{}');
 select id into account_id from public.financial_accounts where business_id=b;
 r:=public.post_command(b,gen_random_uuid(),'account_create','{"name":"Bank","account_type":"bank"}'); second_id:=(r->>'id')::uuid;
 perform public.create_master(b,'business_settings',pref,jsonb_build_object('key','default_financial_account_id','value_json',account_id));
 perform pg_temp.expect_error(format('select public.update_financial_account(%L,%L,1,''{"archived":true}'')',b,account_id),'23514');
 perform public.update_master(b,'business_settings',pref,1,jsonb_build_object('value_json',second_id));
 r:=public.update_financial_account(b,account_id,1,'{"archived":true}');
 perform pg_temp.assert_true(r->>'version'='2' and r->>'archived_at' is not null,'zero balance account archives with version');
 perform pg_temp.expect_error(format('select public.update_financial_account(%L,%L,1,''{"archived":false}'')',b,account_id),'40001');
 perform pg_temp.expect_error(format('select public.update_financial_account(%L,%L,2,''{"name":"Archived edit"}'')',b,account_id),'55000');
 perform pg_temp.expect_error(format('select public.post_command(%L,%L,''owner_contribution'',%L)',b,gen_random_uuid(),jsonb_build_object('transaction_date','2026-12-05','financial_account_id',account_id,'amount_minor',100)),'23514');
 perform public.post_command(b,gen_random_uuid(),'owner_contribution',jsonb_build_object('transaction_date','2026-12-05','financial_account_id',second_id,'amount_minor',50));
 perform pg_temp.expect_error(format('select public.post_command(%L,%L,''account_transfer'',%L)',b,gen_random_uuid(),jsonb_build_object('transaction_date','2026-12-05','from_account_id',second_id,'to_account_id',account_id,'amount_minor',20)),'23514');
 perform pg_temp.expect_error(format('select public.update_financial_account(%L,%L,2,''{"archived":false}'')',other_business,account_id),'42501');
 perform public.update_financial_account(b,account_id,2,'{"archived":false}');
 perform public.post_command(b,gen_random_uuid(),'owner_contribution',jsonb_build_object('transaction_date','2026-12-05','financial_account_id',account_id,'amount_minor',100));
 perform pg_temp.expect_error(format('select public.update_financial_account(%L,%L,3,''{"archived":true}'')',b,account_id),'23514');
 perform pg_temp.expect_error(format('select public.update_financial_account(%L,%L,3,''{"account_type":"wallet"}'')',b,account_id),'23514');
 perform pg_temp.assert_true((select version=3 and archived_at is null and account_type='cash' from public.financial_accounts where id=account_id),'failed account edits preserve version/state');
 perform pg_temp.expect_error(format('select public.update_financial_account(%L,%L,3,''{"version":99}'')',b,account_id),'22023');
 perform pg_temp.expect_error(format('select public.update_financial_account(%L,%L,3,''{"archived":"false"}'')',b,account_id),'22023');
 perform pg_temp.expect_error('update public.master_audit set action=''update''','42501');
 perform pg_temp.expect_error('delete from public.master_audit','42501');
 perform pg_temp.expect_error('select * from app_private.master_create_receipts','42501');
 perform pg_temp.expect_error('update public.financial_accounts set name=''Bypass''','42501');
 perform public.set_business_archived(b,true,(select version from public.businesses where id=b),'retry vector');
 perform pg_temp.assert_true(public.create_master_idempotent(b,op,'units',entity,'{"name":"Piece","short_name":"pc"}')=again,'committed receipt readable after business archive');
 perform pg_temp.expect_error(format('select public.create_master_idempotent(%L,%L,''units'',%L,''{"name":"New","short_name":"new"}'')',b,gen_random_uuid(),gen_random_uuid()),'55000');
 perform set_config('request.jwt.claim.sub','a1200000-0000-0000-0000-000000000002',true);
 perform pg_temp.assert_true((select count(*)=0 from public.master_audit),'stranger cannot read master audit');
 perform pg_temp.expect_error(format('select public.create_master_idempotent(%L,%L,''units'',%L,''{"name":"Piece","short_name":"pc"}'')',b,op,entity),'42501');
 perform pg_temp.expect_error(format('select public.update_financial_account(%L,%L,3,''{"name":"Stolen"}'')',b,account_id),'42501');
end $$;
set local role anon;
select pg_temp.expect_error('select * from public.master_audit','42501');
select pg_temp.expect_error('select public.create_master_idempotent(null,null,null,null,null)','42501');
reset role;
select pg_temp.expect_error('update public.master_audit set action=''update''','P0001');
-- Privileged fixture only: role activation is deliberately absent in 010.
set constraints all immediate;
alter table public.business_members drop constraint business_members_role_check;
select set_config('completion.disabled_business',(select id::text from public.businesses where name='Other completion'),true);
insert into public.business_members(business_id,user_id,role)
 values(current_setting('completion.disabled_business')::uuid,'a1200000-0000-0000-0000-000000000002','manager');
set local role authenticated;
select set_config('request.jwt.claim.sub','a1200000-0000-0000-0000-000000000002',true);
do $$ declare b uuid:=current_setting('completion.disabled_business')::uuid; begin
 perform pg_temp.assert_true(app_private.is_member(b),'disabled role remains an identity member');
 perform pg_temp.assert_true((select count(*)=0 from public.master_audit),'disabled role cannot read new audit table');
 perform pg_temp.expect_error(format('select public.create_master_idempotent(%L,%L,''units'',%L,''{"name":"Denied","short_name":"denied"}'')',b,gen_random_uuid(),gen_random_uuid()),'42501');
 perform pg_temp.expect_error(format('select public.update_financial_account(%L,%L,1,''{"name":"Denied"}'')',b,gen_random_uuid()),'42501');
end $$;
reset role;
select pg_temp.assert_true((select relpersistence='p' from pg_class where oid='app_private.master_create_receipts'::regclass),'receipts are durable logged regular storage');
set constraints all immediate;
rollback;
