-- Run with psql -v ON_ERROR_STOP=1, as the migration owner, after all migrations.
-- Requires externally bootstrapped Supabase auth/storage schemas and roles.
-- Transactional assertions use real SET ROLE and JWT claims, without extensions.
begin;
create function pg_temp.assert_true(p_value boolean, p_message text) returns void
language plpgsql as $$ begin
  if p_value is distinct from true then raise exception 'ASSERT: %', p_message; end if;
end $$;
create function pg_temp.expect_error(p_sql text, p_state text) returns void
language plpgsql as $$ begin
  begin execute p_sql;
  exception when others then
    if sqlstate = p_state then return; end if;
    raise exception 'Expected %, got %: %', p_state, sqlstate, sqlerrm;
  end;
  raise exception 'Expected error %: %', p_state, p_sql;
end $$;

insert into auth.users(id, email) values
('a1000000-0000-0000-0000-000000000001', 'ownership-a@example.invalid'),
('a1000000-0000-0000-0000-000000000002', 'ownership-b@example.invalid'),
('a1000000-0000-0000-0000-000000000003', 'ownership-c@example.invalid');
create temporary table ownership_fixture (label text primary key, id uuid not null);
grant select, insert on ownership_fixture to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'a1000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000001","role":"authenticated","is_anonymous":false}', true);
insert into ownership_fixture values ('a', public.create_business('Business A', 'PKR', 'b1000000-0000-0000-0000-000000000001'));
select pg_temp.assert_true(public.create_business('Business A', 'PKR', 'b1000000-0000-0000-0000-000000000001') = (select id from ownership_fixture where label = 'a'), 'retry returns original business');
select pg_temp.expect_error($$select public.create_business('Changed', 'PKR', 'b1000000-0000-0000-0000-000000000001')$$, '22023');
select pg_temp.expect_error($$select public.create_business('', 'PKR', 'b1000000-0000-0000-0000-000000000009')$$, '22023');
select pg_temp.assert_true((select count(*) = 1 from public.businesses), 'retry and invalid creation add no business');
select pg_temp.assert_true((select count(*) = 1 from public.business_members where role = 'owner' and active), 'creation adds one owner');
select public.set_business_member((select id from ownership_fixture where label = 'a'), 'a1000000-0000-0000-0000-000000000003', 'member');

-- Prove atomic rollback even when failure occurs after the business INSERT.
reset role;
create function pg_temp.reject_owner_fixture() returns trigger language plpgsql as $$ begin
  if new.user_id = 'a1000000-0000-0000-0000-000000000001' then
    raise exception 'Injected membership failure' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger test_reject_owner before insert on public.business_members
for each row execute function pg_temp.reject_owner_fixture();
set local role authenticated;
select pg_temp.expect_error($$select public.create_business('Rollback', 'PKR', 'b1000000-0000-0000-0000-000000000002')$$, '23514');
select pg_temp.assert_true((select count(*) = 1 from public.businesses), 'membership failure rolls business back');
reset role;
drop trigger test_reject_owner on public.business_members;
select pg_temp.assert_true(not exists (select 1 from app_private.business_creation_operations where operation_id = 'b1000000-0000-0000-0000-000000000002'), 'failed operation leaves no retry record');
set local role authenticated;
insert into ownership_fixture values ('retry-after-rollback', public.create_business('Rollback', 'PKR', 'b1000000-0000-0000-0000-000000000002'));

-- A separate owner has a separate tenant, even with the same operation UUID.
select set_config('request.jwt.claim.sub', 'a1000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
insert into ownership_fixture values ('b', public.create_business('Business B', 'PKR', 'b1000000-0000-0000-0000-000000000001'));
select pg_temp.assert_true((select count(*) = 1 from public.businesses), 'foreign businesses are invisible');
select pg_temp.assert_true((select count(*) = 1 from public.business_members), 'foreign membership list is invisible');
select pg_temp.expect_error($$select public.set_business_member((select id from ownership_fixture where label = 'a'), 'a1000000-0000-0000-0000-000000000002', 'owner')$$, '42501');
select pg_temp.expect_error($$insert into public.business_members values ((select id from ownership_fixture where label = 'a'), 'a1000000-0000-0000-0000-000000000002', 'owner', true)$$, '42501');
select pg_temp.expect_error($$update public.businesses set owner_user_id = 'a1000000-0000-0000-0000-000000000002'$$, '42501');
select pg_temp.expect_error($$insert into public.businesses(name, owner_user_id) values ('Bypass', 'a1000000-0000-0000-0000-000000000002')$$, '42501');

-- Exercise every master table with both a member and a foreign user.
select set_config('request.jwt.claim.sub', 'a1000000-0000-0000-0000-000000000003', true);
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
do $$ declare t text; n integer; a uuid := (select id from ownership_fixture where label = 'a'); b uuid := (select id from ownership_fixture where label = 'b'); begin
  foreach t in array array['customers','suppliers','warehouses','catalog_items'] loop
    execute format('insert into public.%I(id,business_id,name) values ($1,$2,$3)', t)
      using 'c1000000-0000-0000-0000-000000000001'::uuid, a, 'Member record';
    execute format('update public.%I set name = ''Edited'', archived_at = now() where business_id = $1', t) using a;
    get diagnostics n = row_count;
    perform pg_temp.assert_true(n = 1, t || ' member update succeeds');
    perform pg_temp.expect_error(format('insert into public.%I(business_id,name) values (%L,''Cross tenant'')', t, b), '42501');
    perform pg_temp.expect_error(format('update public.%I set business_id = %L where business_id = %L', t, b, a), '23514');
    perform pg_temp.expect_error(format('delete from public.%I where business_id = %L', t, a), '42501');
  end loop;
end $$;
select pg_temp.expect_error($$select public.set_business_member((select id from ownership_fixture where label = 'a'), 'a1000000-0000-0000-0000-000000000003', 'owner')$$, '42501');
select pg_temp.expect_error($$select public.transfer_business_ownership((select id from ownership_fixture where label = 'a'), 'a1000000-0000-0000-0000-000000000003')$$, '42501');

select set_config('request.jwt.claim.sub', 'a1000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
do $$ declare t text; n integer; begin
  foreach t in array array['customers','suppliers','warehouses','catalog_items'] loop
    execute format('select count(*) from public.%I', t) into n;
    perform pg_temp.assert_true(n = 0, t || ' foreign records invisible');
    execute format('update public.%I set name = ''Stolen'' returning 1', t) into n;
    perform pg_temp.assert_true(n is null, t || ' foreign update affects no rows');
  end loop;
end $$;

select set_config('request.jwt.claim.sub', 'a1000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
do $$ declare t text; n integer; begin
  foreach t in array array['customers','suppliers','warehouses','catalog_items'] loop
    execute format('select count(*) from public.%I where name = ''Edited'' and archived_at is not null', t) into n;
    perform pg_temp.assert_true(n = 1, t || ' denied foreign update preserves archived record');
  end loop;
end $$;
select pg_temp.expect_error($$select public.set_business_member((select id from ownership_fixture where label = 'a'), 'a1000000-0000-0000-0000-000000000001', 'member')$$, '23514');
select public.set_business_member((select id from ownership_fixture where label = 'a'), 'a1000000-0000-0000-0000-000000000003', 'admin');
select set_config('request.jwt.claim.sub', 'a1000000-0000-0000-0000-000000000003', true);
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select pg_temp.expect_error($$select public.set_business_member((select id from ownership_fixture where label = 'a'), 'a1000000-0000-0000-0000-000000000003', 'owner')$$, '42501');
select pg_temp.expect_error($$select public.set_business_member((select id from ownership_fixture where label = 'a'), 'a1000000-0000-0000-0000-000000000001', 'member')$$, '42501');

-- A valid transfer preserves an active owner; the former primary cannot transfer again.
select set_config('request.jwt.claim.sub', 'a1000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select public.transfer_business_ownership((select id from ownership_fixture where label = 'a'), 'a1000000-0000-0000-0000-000000000003');
select pg_temp.expect_error($$select public.transfer_business_ownership((select id from ownership_fixture where label = 'a'), 'a1000000-0000-0000-0000-000000000001')$$, '42501');
select pg_temp.assert_true((select owner_user_id = 'a1000000-0000-0000-0000-000000000003' from public.businesses where id = (select id from ownership_fixture where label = 'a')), 'failed transfer leaves ownership intact');

-- Deactivation is observed using the very same JWT, without token refresh.
select set_config('request.jwt.claim.sub', 'a1000000-0000-0000-0000-000000000003', true);
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
select public.set_business_member((select id from ownership_fixture where label = 'a'), 'a1000000-0000-0000-0000-000000000001', 'owner', false);
select set_config('request.jwt.claim.sub', 'a1000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select pg_temp.assert_true(not app_private.is_member((select id from ownership_fixture where label = 'a')), 'inactive membership immediately denies helper');
select pg_temp.assert_true((select count(*) = 0 from public.customers), 'inactive membership hides masters');
select pg_temp.expect_error($$select public.set_business_member((select id from ownership_fixture where label = 'a'), 'a1000000-0000-0000-0000-000000000001', 'owner', true)$$, '42501');
select set_config('request.jwt.claim.sub', 'a1000000-0000-0000-0000-000000000003', true);
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000003","role":"authenticated"}', true);

-- Supabase anonymous Auth users assume authenticated, so test that separately.
select set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000003","role":"authenticated","is_anonymous":true}', true);
select pg_temp.assert_true((select count(*) = 0 from public.businesses), 'anonymous Auth user sees no business');
select pg_temp.expect_error($$select public.create_business('Guest', 'PKR', 'b1000000-0000-0000-0000-000000000099')$$, '42501');
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select pg_temp.assert_true((select count(*) = 0 from public.businesses), 'authenticated role without user ID sees no business');
select pg_temp.expect_error($$select public.create_business('No identity', 'PKR', 'b1000000-0000-0000-0000-000000000099')$$, '42501');
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '{}', true);
select pg_temp.expect_error($$select * from public.businesses$$, '42501');
select pg_temp.expect_error($$select * from public.business_members$$, '42501');
select pg_temp.expect_error($$select public.create_business('Anon', 'PKR', 'b1000000-0000-0000-0000-000000000099')$$, '42501');
do $$ declare t text; begin
  foreach t in array array['customers','suppliers','warehouses','catalog_items'] loop
    perform pg_temp.expect_error(format('select * from public.%I', t), '42501');
    perform pg_temp.expect_error(format('insert into public.%I(name,business_id) values (''Anon'',gen_random_uuid())', t), '42501');
    perform pg_temp.expect_error(format('update public.%I set name = ''Anon''', t), '42501');
    perform pg_temp.expect_error(format('delete from public.%I', t), '42501');
  end loop;
end $$;
reset role;
select pg_temp.expect_error($$delete from public.business_members where business_id = (select id from ownership_fixture where label = 'a') and user_id = 'a1000000-0000-0000-0000-000000000003'; set constraints all immediate$$, '23514');
select pg_temp.expect_error($$update public.businesses set owner_user_id = 'a1000000-0000-0000-0000-000000000002' where id = (select id from ownership_fixture where label = 'a'); set constraints all immediate$$, '23514');
select pg_temp.assert_true((select owner_user_id = 'a1000000-0000-0000-0000-000000000003' from public.businesses where id = (select id from ownership_fixture where label = 'a')), 'constraint failure rolls illegal primary reassignment back');
set constraints all immediate;
rollback;
