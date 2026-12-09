-- Run against a disposable bootstrap-native database through migration 035.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values ('a3500000-0000-4000-8000-000000000001','business-profile-fixture@example.invalid');
create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
insert into auth.sessions values ('e3500000-0000-4000-8000-000000000001','a3500000-0000-4000-8000-000000000001');
insert into app_private.firebase_identities(project_id,subject,user_id)
values ('tradebase-5a52c','business-profile-fixture-owner','a3500000-0000-4000-8000-000000000001');
insert into public.businesses(id,name,owner_user_id)
values ('b3500000-0000-4000-8000-000000000001','Profile business','a3500000-0000-4000-8000-000000000001');
insert into public.business_members(business_id,user_id,role)
values ('b3500000-0000-4000-8000-000000000001','a3500000-0000-4000-8000-000000000001','owner');

set local role authenticated;
select set_config('request.jwt.claim.sub','a3500000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims','{"sub":"a3500000-0000-4000-8000-000000000001","role":"authenticated","session_id":"e3500000-0000-4000-8000-000000000001","is_anonymous":false}',true);

create function pg_temp.business_profile_command(b uuid,d uuid,cmd text,local_type text,op uuid,p jsonb)
returns jsonb language sql as $$
  select public.sync_post_command(b,op,cmd,p,
    jsonb_build_object('schemaVersion',1,'accountId',auth.uid(),'businessId',b,'operationId',op,
      'localCommandType',local_type,'payloadHash',repeat('d',64),'deviceId',d,'deviceGeneration',1,'bindings','[]'::jsonb));
$$;
create function pg_temp.assert_profile(value boolean,label text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception 'FAILED: %',label; end if; end $$;

do $test$
declare b uuid:='b3500000-0000-4000-8000-000000000001'; d uuid; registration jsonb;
  original jsonb; updated jsonb; later jsonb; p jsonb; sealed jsonb; second jsonb;
  op uuid:=gen_random_uuid(); rejected uuid:=gen_random_uuid();
begin
  registration:=public.register_sync_device(b,gen_random_uuid(),'Business profile fixture');
  d:=(registration->>'deviceId')::uuid;
  perform public.approve_sync_device_transfer(b,d,0,(registration->>'frontier')::bigint);
  perform pg_temp.business_profile_command(b,d,'business_init','business.create',gen_random_uuid(),
    '{"name":"Cash","warehouse":{"name":"Main","address":"","city":"","is_default":true},"units":[],"categories":[],
      "profile":{"name":"Profile business","currency_code":"PKR","date_format":"YYYY-MM-DD","registration_no":"FIXTURE-1"},
      "preferences":{"prefix":"INV","notes":"","terms":"","tax_inclusive":true},"default_tax_rate_bps":0}');
  original:='{"business_profile":{"name":"Profile business","currency_code":"PKR","owner_name":"","phone":"","email":"",
     "address":"","city":"","country":"Pakistan","timezone":"Asia/Karachi","fiscal_year_start":"01-01","logo_uri":null},
     "invoice_preferences":{"prefix":"INV","notes":"","terms":""},"default_tax_rate_bps":0}';
  updated:=jsonb_set(original,'{business_profile,name}','"Updated shop"');
  updated:=jsonb_set(updated,'{business_profile,phone}','"1234"');
  updated:=jsonb_set(updated,'{invoice_preferences}','{"prefix":"SALE","notes":"Thanks","terms":"Due on receipt"}');
  updated:=jsonb_set(updated,'{default_tax_rate_bps}','1250');
  p:=jsonb_build_object('expected',original,'updated',updated);
  sealed:=pg_temp.business_profile_command(b,d,'business_update','business.update',op,p);
  perform pg_temp.assert_profile(sealed#>>'{result,business,id}'=b::text and
    sealed#>>'{result,business,name}'='Updated shop' and sealed#>>'{result,business,owner_user_id}'=auth.uid()::text and
    sealed#>>'{result,business,currency_code}'='PKR' and
    sealed#>'{effects,1,values}'=updated and jsonb_array_length(sealed->'records')=4,'canonical profile and settings receipt');
  perform pg_temp.assert_profile((select s.value_json->>'registration_no'='FIXTURE-1' and s.value_json->>'date_format'='YYYY-MM-DD'
    from public.business_settings s where s.business_id=b and s.key='business_profile') and
    (select s.value_json->'tax_inclusive'='true' from public.business_settings s where s.business_id=b and s.key='invoice_preferences'),
    'cloud-only settings survive local edits');

  later:=jsonb_set(updated,'{business_profile,email}','"shop@example.invalid"');
  second:=pg_temp.business_profile_command(b,d,'business_update','business.update',gen_random_uuid(),
    jsonb_build_object('expected',updated,'updated',later));
  perform pg_temp.assert_profile(second#>'{effects,1,values}'=later,'successive edits use original captured profile');
  perform pg_temp.assert_profile(pg_temp.business_profile_command(b,d,'business_update','business.update',op,p)=sealed,
    'older operation replay returns original receipt');
  begin
    perform pg_temp.business_profile_command(b,d,'business_update','business.update',rejected,p);
    raise exception 'Stale profile accepted';
  exception when check_violation then
    if sqlerrm<>'Business profile changed since local capture' then raise; end if;
  end;
  perform pg_temp.assert_profile(public.sync_command_receipt(b,rejected,d,1) is null,'stale edit creates no receipt');
  begin
    perform pg_temp.business_profile_command(b,d,'business_update','business.update',gen_random_uuid(),
      jsonb_build_object('expected',later,'updated',jsonb_set(later,'{business_profile,currency_code}','"USD"')));
    raise exception 'Profile currency edit accepted';
  exception when check_violation then
    if sqlerrm<>'Business profile cannot change currency' then raise; end if;
  end;
  begin
    perform pg_temp.business_profile_command(b,d,'business_update','business.update',gen_random_uuid(),
      jsonb_build_object('expected',later,'updated',jsonb_set(later,'{business_profile,logo_uri}','"file://private-logo"')));
    raise exception 'Profile logo reference accepted';
  exception when check_violation then
    if sqlerrm<>'Business logo requires attachment synchronization' then raise; end if;
  end;
  perform pg_temp.assert_profile((select x.currency_code='PKR' and x.owner_user_id=auth.uid() from public.businesses x where x.id=b)
    and not exists(select 1 from public.journal_entries j where j.business_id=b)
    and not exists(select 1 from public.financial_documents j where j.business_id=b),'profile changes preserve ownership and financial history');
end $test$;
rollback;
