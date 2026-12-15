-- Exercise frozen preference revisions on disposable PostgreSQL.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values ('a4200000-0000-4000-8000-000000000001','revision-fixture@example.invalid');
create table if not exists auth.sessions(id uuid primary key,user_id uuid not null references auth.users);
insert into auth.sessions values ('e4200000-0000-4000-8000-000000000001','a4200000-0000-4000-8000-000000000001');
insert into app_private.firebase_identities(project_id,subject,user_id)
values ('tradebase-5a52c','revision-fixture-owner','a4200000-0000-4000-8000-000000000001');
insert into public.businesses(id,name,owner_user_id)
values ('b4200000-0000-4000-8000-000000000001','Preference revision business','a4200000-0000-4000-8000-000000000001');
insert into public.business_members(business_id,user_id,role)
values ('b4200000-0000-4000-8000-000000000001','a4200000-0000-4000-8000-000000000001','owner');

select set_config('request.jwt.claim.sub','a4200000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims','{"sub":"a4200000-0000-4000-8000-000000000001","role":"authenticated","session_id":"e4200000-0000-4000-8000-000000000001","is_anonymous":false}',true);
set local role authenticated;

create function pg_temp.preference_revision_command(b uuid,d uuid,cmd text,local_type text,op uuid,p jsonb)
returns jsonb language sql as $$
  select public.sync_post_command(b,op,cmd,p,
    jsonb_build_object('schemaVersion',1,'accountId',auth.uid(),'businessId',b,'operationId',op,
      'localCommandType',local_type,'payloadHash',repeat('a',64),'deviceId',d,'deviceGeneration',1,'bindings','[]'::jsonb));
$$;
create function pg_temp.assert_preference_revisions(value boolean,label text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception 'FAILED: %',label; end if; end $$;
create function pg_temp.preference_revision_vector(b uuid) returns jsonb language sql as $$
  select jsonb_build_object('invoice_preferences',null,'purchase_prefix',null,'default_tax_rate_bps',null,'default_payment_method',null)
    ||coalesce(jsonb_object_agg(s.key,jsonb_build_object('id',s.id,'version',s.version)),'{}')
    from public.business_settings s where s.business_id=b and s.key in (
      'invoice_preferences','purchase_prefix','default_tax_rate_bps','default_payment_method')
$$;

do $test$
declare b uuid:='b4200000-0000-4000-8000-000000000001'; d uuid; reg jsonb;
  base jsonb:='{"invoice_prefix":"INV","purchase_prefix":"PUR","default_tax_rate_bps":0,"default_payment_method":"cash"}';
  changed jsonb; final_profile jsonb; versions jsonb; current_versions jsonb; saved_versions jsonb; original_request jsonb; wrong_identity jsonb;
  sealed jsonb; legacy jsonb; legacy_request jsonb; sequential jsonb;
  first_op uuid:=gen_random_uuid(); stale_op uuid:=gen_random_uuid(); legacy_op uuid:=gen_random_uuid();
begin
  reg:=public.register_sync_device(b,gen_random_uuid(),'Preference revision fixture');
  d:=(reg->>'deviceId')::uuid;
  perform public.approve_sync_device_transfer(b,d,0,(reg->>'frontier')::bigint);
  perform pg_temp.preference_revision_command(b,d,'business_init','business.create',gen_random_uuid(),
    '{"name":"Cash","warehouse":{"name":"Main","address":"","city":"","is_default":true},"units":[],"categories":[],
      "profile":{"name":"Preference revision business","currency_code":"PKR"},
      "preferences":{"prefix":"INV","notes":"Old note","terms":"Old terms","tax_inclusive":true},"default_tax_rate_bps":0}');
  versions:=pg_temp.preference_revision_vector(b);
  perform pg_temp.assert_preference_revisions(versions->'purchase_prefix'='null'::jsonb,'Authoritative purchase-prefix absence');
  changed:=base||'{"invoice_prefix":"SALE","purchase_prefix":"BUY"}';
  original_request:=jsonb_build_object('expected',base,'updated',changed,'expected_setting_revisions',versions);
  begin
    perform pg_temp.preference_revision_command(b,d,'document_preferences_update_v2','business_preferences.update',stale_op,
      original_request||jsonb_build_object('expected_setting_revisions',versions-'purchase_prefix'));
    raise exception 'Incomplete revisions accepted';
  exception when invalid_parameter_value then null; end;
  perform pg_temp.assert_preference_revisions(pg_temp.preference_revision_vector(b)=versions
    and public.sync_command_receipt(b,stale_op,d,1) is null,'Malformed revisions cause no mutation or receipt');
  wrong_identity:=jsonb_set(versions,'{invoice_preferences,id}',to_jsonb(gen_random_uuid()));
  begin
    perform pg_temp.preference_revision_command(b,d,'document_preferences_update_v2','business_preferences.update',stale_op,
      original_request||jsonb_build_object('expected_setting_revisions',wrong_identity));
    raise exception 'Unrelated setting identity accepted at matching revision';
  exception when check_violation then
    if sqlerrm<>'Document preference revisions changed since local capture' then raise; end if;
  end;
  perform pg_temp.assert_preference_revisions(pg_temp.preference_revision_vector(b)=versions
    and public.sync_command_receipt(b,stale_op,d,1) is null,'Wrong setting identity causes no mutation or receipt');
  sealed:=pg_temp.preference_revision_command(b,d,'document_preferences_update_v2','business_preferences.update',first_op,original_request);
  select jsonb_object_agg(s->>'key',jsonb_build_object('id',s->'id','version',s->'version'))
    into saved_versions from jsonb_array_elements(sealed#>'{result,settings}') s;
  perform pg_temp.assert_preference_revisions(sealed#>'{effects,0,values}'=changed and jsonb_array_length(sealed->'records')=5
    and saved_versions=pg_temp.preference_revision_vector(b)
    and saved_versions#>'{invoice_preferences,version}'='2' and saved_versions#>'{purchase_prefix,version}'='1'
    and saved_versions->'default_tax_rate_bps'=versions->'default_tax_rate_bps'
    and saved_versions->'default_payment_method'=versions->'default_payment_method',
    'Strict update increments changed and materializes absent settings only');

  final_profile:=changed||'{"default_payment_method":"card"}';
  sequential:=pg_temp.preference_revision_command(b,d,'document_preferences_update_v2','business_preferences.update',gen_random_uuid(),
    jsonb_build_object('expected',changed,'updated',final_profile,'expected_setting_revisions',saved_versions));
  perform pg_temp.assert_preference_revisions(sequential#>'{effects,0,values}'=final_profile,
    'Queued successor may use the receipt-derived authoritative vector');
  versions:=pg_temp.preference_revision_vector(b);
  legacy_request:=jsonb_build_object('expected',final_profile,'updated',final_profile||'{"invoice_prefix":"TEMP"}');
  legacy:=pg_temp.preference_revision_command(b,d,'document_preferences_update','business_preferences.update',legacy_op,legacy_request);
  perform pg_temp.preference_revision_command(b,d,'document_preferences_update','business_preferences.update',gen_random_uuid(),
    jsonb_build_object('expected',final_profile||'{"invoice_prefix":"TEMP"}','updated',final_profile));
  current_versions:=pg_temp.preference_revision_vector(b);
  perform pg_temp.assert_preference_revisions(current_versions#>'{invoice_preferences,version}'='4','A-to-B-to-A changes authoritative revision');
  begin
    perform pg_temp.preference_revision_command(b,d,'document_preferences_update_v2','business_preferences.update',stale_op,
      jsonb_build_object('expected',final_profile,'updated',final_profile||'{"purchase_prefix":"LATE"}','expected_setting_revisions',versions));
    raise exception 'Stale revision accepted after values returned to their original form';
  exception when check_violation then
    if sqlerrm<>'Document preference revisions changed since local capture' then raise; end if;
  end;
  perform pg_temp.assert_preference_revisions(pg_temp.preference_revision_vector(b)=current_versions
    and public.sync_command_receipt(b,stale_op,d,1) is null,'Stale strict command causes no partial setting write or receipt');
  perform pg_temp.assert_preference_revisions(
    pg_temp.preference_revision_command(b,d,'document_preferences_update_v2','business_preferences.update',first_op,original_request)=sealed
    and public.sync_command_receipt(b,first_op,d,1)=sealed
    and pg_temp.preference_revision_command(b,d,'document_preferences_update','business_preferences.update',legacy_op,legacy_request)=legacy,
    'Sealed original and strict receipts replay without reevaluating later revisions');
  perform pg_temp.assert_preference_revisions(
    (select s.value_json='{"prefix":"SALE","notes":"Old note","terms":"Old terms","tax_inclusive":true}'
      from public.business_settings s where s.business_id=b and s.key='invoice_preferences'),
    'Concurrent documents retain unrelated invoice preferences');
end $test$;
rollback;
