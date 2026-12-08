begin;
create function pg_temp.assert_true(value boolean) returns void language plpgsql as $$
begin if value is distinct from true then raise exception 'Identity bridge assertion failed'; end if; end $$;
create function pg_temp.expect_error(statement text, expected text) returns void language plpgsql as $$
begin
  begin execute statement;
  exception when others then
    if sqlstate = expected then return; end if;
    raise exception 'Expected %, got %', expected, sqlstate;
  end;
  raise exception 'Expected failure %', expected;
end $$;
insert into auth.users(id,email) values
  ('a1300000-0000-4000-8000-000000000001','bridge-one@example.invalid'),
  ('a1300000-0000-4000-8000-000000000002','bridge-two@example.invalid');
-- Test-owned Auth stand-in, never created or altered by an app migration.
create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users(id));
insert into auth.sessions(id,user_id) values
  ('e1300000-0000-4000-8000-000000000001','a1300000-0000-4000-8000-000000000001'),
  ('e1300000-0000-4000-8000-000000000002','a1300000-0000-4000-8000-000000000001'),
  ('e1300000-0000-4000-8000-000000000003','a1300000-0000-4000-8000-000000000002');
set local role authenticated;
select pg_temp.expect_error($q$select public.reserve_firebase_identity('tradebase-5a52c','synthetic')$q$, '42501');
select pg_temp.expect_error($q$select public.resolve_firebase_identity('tradebase-5a52c','synthetic')$q$, '42501');
select pg_temp.expect_error($q$select public.register_firebase_identity('tradebase-5a52c','synthetic','a1300000-0000-4000-8000-000000000001')$q$, '42501');
select pg_temp.expect_error($q$select public.revoke_firebase_identity('tradebase-5a52c','synthetic')$q$, '42501');
select pg_temp.expect_error($q$select * from app_private.firebase_identities$q$, '42501');
set local role anon;
select pg_temp.expect_error($q$select public.resolve_firebase_identity('tradebase-5a52c','synthetic')$q$, '42501');
reset role;
set local role service_role;
select pg_temp.assert_true(public.reserve_firebase_identity('tradebase-5a52c','reserved-only') = public.reserve_firebase_identity('tradebase-5a52c','reserved-only'));
select pg_temp.expect_error($q$select public.reserve_firebase_identity('other-project','synthetic')$q$, '22023');
select pg_temp.assert_true(public.resolve_firebase_identity('tradebase-5a52c','synthetic') is null);
select pg_temp.assert_true(public.register_firebase_identity('tradebase-5a52c','synthetic','a1300000-0000-4000-8000-000000000001') = 'a1300000-0000-4000-8000-000000000001');
select pg_temp.assert_true(public.register_firebase_identity('tradebase-5a52c','synthetic','a1300000-0000-4000-8000-000000000001') = 'a1300000-0000-4000-8000-000000000001');
select pg_temp.expect_error($q$select public.register_firebase_identity('tradebase-5a52c','synthetic','a1300000-0000-4000-8000-000000000002')$q$, '42501');
select pg_temp.expect_error($q$select public.register_firebase_identity('other-project','synthetic','a1300000-0000-4000-8000-000000000001')$q$, '22023');
select pg_temp.expect_error($q$select public.register_firebase_identity('tradebase-5a52c','other-subject','a1300000-0000-4000-8000-000000000001')$q$, '23505');
select public.revoke_firebase_identity('tradebase-5a52c','synthetic');
select pg_temp.expect_error($q$select public.reserve_firebase_identity('tradebase-5a52c','synthetic')$q$, '42501');
select pg_temp.assert_true(public.resolve_firebase_identity('tradebase-5a52c','synthetic') is null);
select pg_temp.expect_error($q$select public.register_firebase_identity('tradebase-5a52c','synthetic','a1300000-0000-4000-8000-000000000001')$q$, '42501');
select pg_temp.expect_error($q$select * from app_private.firebase_identities$q$, '42501');
reset role;
select pg_temp.assert_true(not exists(select 1 from auth.sessions where user_id='a1300000-0000-4000-8000-000000000001'));
select pg_temp.assert_true(exists(select 1 from auth.sessions where user_id='a1300000-0000-4000-8000-000000000002'));
select pg_temp.assert_true(exists(select 1 from auth.users where id='a1300000-0000-4000-8000-000000000001'));
rollback;
