-- Synchronize billing preferences without mutating issued numbers or ranges.
begin;

alter table public.business_settings drop constraint business_settings_key_check;
alter table public.business_settings add constraint business_settings_key_check check(key in (
  'default_warehouse_id','default_financial_account_id','default_tax_rate_bps','negative_stock_allowed',
  'default_payment_method','invoice_preferences','business_profile','purchase_prefix'
));

do $migration$
declare definition text;
  anchor constant text:=$old$  elsif new.key='invoice_preferences' then$old$;
begin
  definition:=pg_get_functiondef('app_private.master_guard()'::regprocedure);
  if position(anchor in definition)=0 or position(anchor in substring(definition from position(anchor in definition)+length(anchor)))>0 then
    raise exception 'Expected reviewed document preferences guard';
  end if;
  execute replace(definition,anchor,$new$
  elsif new.key='purchase_prefix' then
   if jsonb_typeof(new.value_json) is distinct from 'string' or new.value_json#>>'{}'!~'^[A-Z0-9-]{1,12}$' then
    raise exception 'Invalid purchase prefix' using errcode='23514';
   end if;
$new$||anchor);
end $migration$;

create function app_private.financial_purchase_prefix(b uuid) returns text
language sql stable set search_path=pg_catalog as $$
  select coalesce((select s.value_json#>>'{}' from public.business_settings s where s.business_id=b and s.key='purchase_prefix'),'PUR')
$$;
revoke all on function app_private.financial_purchase_prefix(uuid) from public,anon,authenticated,service_role;

create function app_private.sync_document_preferences_snapshot(b uuid) returns jsonb
language sql stable set search_path=pg_catalog as $$
  select jsonb_build_object(
    'invoice_prefix',coalesce(settings#>'{invoice_preferences,prefix}','"INV"'::jsonb),
    'purchase_prefix',coalesce(settings->'purchase_prefix','"PUR"'::jsonb),
    'default_tax_rate_bps',coalesce(settings->'default_tax_rate_bps','0'::jsonb),
    'default_payment_method',coalesce(settings->'default_payment_method','"cash"'::jsonb))
  from (
    select jsonb_object_agg(s.key,s.value_json) as settings from public.business_settings s
    where s.business_id=b and s.key in ('invoice_preferences','purchase_prefix','default_tax_rate_bps','default_payment_method')
  ) s
$$;
revoke all on function app_private.sync_document_preferences_snapshot(uuid) from public,anon,authenticated,service_role;

create function app_private.sync_change_document_preferences(b uuid,p jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare business public.businesses%rowtype; prior jsonb; intended jsonb:=p->'updated';
  keys constant text[]:=array['invoice_prefix','purchase_prefix','default_tax_rate_bps','default_payment_method'];
  settings_keys constant text[]:=array['invoice_preferences','purchase_prefix','default_tax_rate_bps','default_payment_method'];
  setting public.business_settings%rowtype; setting_key text; value jsonb; records jsonb;
begin
  perform app_private.financial_keys(p,array['expected','updated']);
  perform app_private.financial_keys(p->'expected',keys);
  perform app_private.financial_keys(intended,keys);
  if jsonb_typeof(intended->'invoice_prefix') is distinct from 'string' or intended->>'invoice_prefix'!~'^[A-Z0-9-]{1,12}$'
    or jsonb_typeof(intended->'purchase_prefix') is distinct from 'string' or intended->>'purchase_prefix'!~'^[A-Z0-9-]{1,12}$'
    or jsonb_typeof(intended->'default_tax_rate_bps') is distinct from 'number' or intended->>'default_tax_rate_bps'!~'^[0-9]+$'
    or jsonb_typeof(intended->'default_payment_method') is distinct from 'string'
    or intended->>'default_payment_method' not in ('cash','bank','card','cheque','easypaisa','jazzcash','other') then
    raise exception 'Invalid document preferences' using errcode='23514';
  end if;
  if (intended->>'default_tax_rate_bps')::numeric>10000 then raise exception 'Invalid default document tax' using errcode='23514'; end if;
  select * into strict business from public.businesses x where x.id=b and x.archived_at is null for update;
  prior:=app_private.sync_document_preferences_snapshot(b);
  if prior is distinct from p->'expected' then
    raise exception 'Document preferences changed since local capture' using errcode='23514';
  end if;
  foreach setting_key in array settings_keys loop
    select * into setting from public.business_settings s where s.business_id=b and s.key=setting_key for update;
    value:=case setting_key when 'invoice_preferences' then
      coalesce(setting.value_json,'{"notes":"","terms":"","tax_inclusive":false}'::jsonb)
        ||jsonb_build_object('prefix',intended->'invoice_prefix')
      else intended->setting_key end;
    if setting.id is null then
      perform public.create_master(b,'business_settings',gen_random_uuid(),jsonb_build_object('key',setting_key,'value_json',value));
    elsif setting.value_json is distinct from value then
      perform public.update_master(b,'business_settings',setting.id,setting.version,jsonb_build_object('value_json',value));
    end if;
  end loop;
  if app_private.sync_document_preferences_snapshot(b) is distinct from intended then
    raise exception 'Document preferences did not produce the expected state' using errcode='23514';
  end if;
  select jsonb_agg(to_jsonb(s) order by s.key) into records from public.business_settings s
    where s.business_id=b and s.key=any(settings_keys);
  return jsonb_build_object('business',to_jsonb(business),'settings',records);
end $$;
revoke all on function app_private.sync_change_document_preferences(uuid,jsonb) from public,anon,authenticated,service_role;

create function app_private.sync_collect_document_preferences(b uuid,result jsonb,collected jsonb) returns jsonb
language sql stable set search_path=pg_catalog as $$
  select jsonb_build_object(
    'identities',(collected->'identities')||jsonb_build_array(app_private.sync_identity('business','business',b)),
    'effects',jsonb_build_array(app_private.sync_effect('settings',app_private.sync_document_preferences_snapshot(b))),
    'records',jsonb_build_array(jsonb_build_object('table','businesses','row',result->'business'))
      ||(select jsonb_agg(jsonb_build_object('table','business_settings','row',setting) order by setting->>'key')
         from jsonb_array_elements(result->'settings') setting))
$$;
revoke all on function app_private.sync_collect_document_preferences(uuid,jsonb,jsonb) from public,anon,authenticated,service_role;

do $migration$
declare definition text;
  allowlist constant text:=$old$if cmd not in ('business_init',$old$;
  command_type constant text:=$old$when 'business_init' then 'business.create'$old$;
  dispatch constant text:=$old$if cmd='business_update' then
    result:=app_private.sync_change_business_profile(b,p);$old$;
  collector constant text:=$old$if cmd='business_update' then collected:=app_private.sync_collect_business_profile(b,result,collected); end if;$old$;
  range_prefix constant text:=$old$current_prefix:='PUR';$old$;
  sequence_kind constant text:=$old$ if kind='invoice' and to_regclass('public.business_settings') is not null then$old$;
  sequence_limit constant text:=$old$ if n>=9007199254740991 then raise exception 'Document numbering exhausted'; end if;$old$;
begin
  definition:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if exists(select 1 from unnest(array[allowlist,command_type,dispatch,collector]) anchor
    where position(anchor in definition)=0 or position(anchor in substring(definition from position(anchor in definition)+length(anchor)))>0) then
    raise exception 'Expected reviewed synchronization posting and receipt points';
  end if;
  definition:=replace(definition,allowlist,allowlist||$new$'document_preferences_update',$new$);
  definition:=replace(definition,command_type,command_type||$new$ when 'document_preferences_update' then 'business_preferences.update'$new$);
  definition:=replace(definition,dispatch,$new$if cmd='document_preferences_update' then
    result:=app_private.sync_change_document_preferences(b,p);
  els$new$||dispatch);
  execute replace(definition,collector,collector||$new$
  if cmd='document_preferences_update' then collected:=app_private.sync_collect_document_preferences(b,result,collected); end if;$new$);

  definition:=pg_get_functiondef('app_private.reserve_sync_document_numbers(uuid,uuid,bigint,uuid,text,integer,bigint)'::regprocedure);
  if position(range_prefix in definition)=0 or position(range_prefix in substring(definition from position(range_prefix in definition)+length(range_prefix)))>0 then
    raise exception 'Expected reviewed purchase reservation prefix';
  end if;
  execute replace(definition,range_prefix,$new$current_prefix:=app_private.financial_purchase_prefix(b);$new$);

  definition:=pg_get_functiondef('app_private.financial_next_number_005(uuid,text)'::regprocedure);
  if exists(select 1 from unnest(array[sequence_kind,sequence_limit]) anchor
    where position(anchor in definition)=0 or position(anchor in substring(definition from position(anchor in definition)+length(anchor)))>0) then
    raise exception 'Expected reviewed legacy document allocator';
  end if;
  definition:=replace(definition,sequence_kind,$new$
 if kind='purchase' then prefix:=app_private.financial_purchase_prefix(b); end if;
$new$||sequence_kind);
  -- Legacy invoice and purchase counters can overlap when their configured
  -- prefixes match. Advance only past occupied numbers in the same business.
  execute replace(definition,sequence_limit,$new$
 if kind in ('invoice','purchase','sales_return','purchase_return','opening','expense') then
  while n<9007199254740991 and exists(select 1 from public.financial_documents d where d.business_id=b
    and d.document_number=prefix||'-'||lpad(n::text,greatest(6,length(n::text)),'0')) loop
   n:=n+1;
  end loop;
 end if;
$new$||sequence_limit);
end $migration$;

commit;
