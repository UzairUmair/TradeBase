-- Verify canonical period rows, current feed, and legacy receipt effect shape.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values ('a4100000-0000-4000-8000-000000000001','period-fixture@example.invalid');
create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
insert into auth.sessions values ('e4100000-0000-4000-8000-000000000001','a4100000-0000-4000-8000-000000000001');
insert into app_private.firebase_identities(project_id,subject,user_id)
values ('tradebase-5a52c','period-fixture-owner','a4100000-0000-4000-8000-000000000001');
insert into public.businesses(id,name,owner_user_id)
values ('b4100000-0000-4000-8000-000000000001','Period business','a4100000-0000-4000-8000-000000000001');
insert into public.business_members(business_id,user_id,role)
values ('b4100000-0000-4000-8000-000000000001','a4100000-0000-4000-8000-000000000001','owner');

-- Model a pre-041 row without generating fictional history.
alter table public.accounting_periods disable trigger accounting_period_history;
insert into public.accounting_periods(id,business_id,start_date,end_date,status,reason,actor_user_id)
values ('c4100000-0000-4000-8000-000000000001','b4100000-0000-4000-8000-000000000001',
  '2025-12-01','2025-12-31','closed','Historical close','a4100000-0000-4000-8000-000000000001');
alter table public.accounting_periods enable trigger accounting_period_history;

select set_config('request.jwt.claim.sub','a4100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims','{"sub":"a4100000-0000-4000-8000-000000000001","role":"authenticated","session_id":"e4100000-0000-4000-8000-000000000001","is_anonymous":false}',true);

create function pg_temp.period_history_command(b uuid,d uuid,cmd text,local_type text,op uuid,p jsonb)
returns jsonb language sql as $$
  select public.sync_post_command(b,op,cmd,p,
    jsonb_build_object('schemaVersion',1,'accountId',auth.uid(),'businessId',b,'operationId',op,
      'localCommandType',local_type,'payloadHash',repeat('b',64),'deviceId',d,'deviceGeneration',1,'bindings','[]'::jsonb));
$$;
create function pg_temp.assert_period_history(value boolean,label text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception 'FAILED: %',label; end if; end $$;

set local role authenticated;
do $test$
declare b uuid:='b4100000-0000-4000-8000-000000000001'; d uuid; reg jsonb;
  first_close uuid:=gen_random_uuid(); closed jsonb; reopened jsonb; reclosed jsonb; historical jsonb;
  p jsonb; open_p jsonb; receipt jsonb; period_id uuid;
  legacy_id uuid:='c4100000-0000-4000-8000-000000000001';
begin
  reg:=public.register_sync_device(b,gen_random_uuid(),'Period history fixture');
  d:=(reg->>'deviceId')::uuid;
  perform public.approve_sync_device_transfer(b,d,0,(reg->>'frontier')::bigint);
  p:=jsonb_build_object('start_date','2026-01-01','end_date','2026-01-31','reason','Fixture close',
    'confirmation','CLOSE 2026-01-01 2026-01-31','authority_name','Local label','expected_period_id',null);
  receipt:=pg_temp.period_history_command(b,d,'period_close','period.close',first_close,p);
  closed:=receipt#>'{records,0,row}';
  period_id:=(closed->>'id')::uuid;
  perform pg_temp.assert_period_history(closed->>'created_at' is not null and closed->'closed_at'=closed->'created_at'
    and closed->'updated_at'=closed->'created_at' and closed->'reopened_at'='null'::jsonb
    and closed->>'actor_user_id'=auth.uid()::text and not(closed ? 'authority_name'),
    'Close uses server timestamp and canonical actor');
  perform pg_temp.assert_period_history(receipt->'effects'=
    '[{"role":"period","values":{"start_date":"2026-01-01","end_date":"2026-01-31","status":"closed","reason":"Fixture close"}}]',
    'Historical v1 period effect exact match');

  open_p:=p||jsonb_build_object('reason','Fixture reopen','confirmation','REOPEN 2026-01-01 2026-01-31','expected_period_id',period_id);
  reopened:=pg_temp.period_history_command(b,d,'period_reopen','period.reopen:'||period_id::text,gen_random_uuid(),open_p)#>'{records,0,row}';
  perform pg_temp.assert_period_history(reopened->'created_at'=closed->'created_at' and reopened->'closed_at'=closed->'closed_at'
    and (reopened->>'reopened_at')::timestamptz>=(closed->>'closed_at')::timestamptz and reopened->'updated_at'=reopened->'reopened_at',
    'Reopen preserves close and adds reopen timestamp');

  reclosed:=pg_temp.period_history_command(b,d,'period_close','period.close',gen_random_uuid(),
    p||jsonb_build_object('reason','Fixture reclose','expected_period_id',period_id))#>'{records,0,row}';
  perform pg_temp.assert_period_history(reclosed->'created_at'=closed->'created_at' and
    (reclosed->>'closed_at')::timestamptz>=(reopened->>'reopened_at')::timestamptz and reclosed->'reopened_at'='null'::jsonb
    and reclosed->'updated_at'=reclosed->'closed_at','Reclose preserves original creation and resets reopen timestamp');
  perform pg_temp.assert_period_history(receipt=pg_temp.period_history_command(b,d,'period_close','period.close',first_close,p)
    and receipt=public.sync_command_receipt(b,first_close,d,1),'Original sealed close receipt is unchanged after reclose');

  historical:=pg_temp.period_history_command(b,d,'period_reopen','period.reopen:'||legacy_id::text,gen_random_uuid(),
    open_p||jsonb_build_object('start_date','2025-12-01','end_date','2025-12-31','confirmation','REOPEN 2025-12-01 2025-12-31',
      'expected_period_id',legacy_id))#>'{records,0,row}';
  perform pg_temp.assert_period_history(historical->'created_at'='null'::jsonb and historical->'closed_at'='null'::jsonb
    and historical->>'reopened_at' is not null,'Reopening a historical row retains its unknown earlier timestamps');
end $test$;
reset role;
select pg_temp.assert_period_history(exists(select 1 from app_private.sync_current_rows r
  where r.business_id='b4100000-0000-4000-8000-000000000001' and r.table_name='accounting_periods'
    and r.row_data->>'start_date'='2026-01-01' and r.row_data->>'created_at' is not null
    and r.row_data->>'closed_at' is not null),'Current feed retains canonical server history');
rollback;
