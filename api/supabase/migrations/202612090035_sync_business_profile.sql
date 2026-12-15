begin;

create function app_private.sync_business_settings_snapshot(b uuid) returns jsonb
language sql stable set search_path=pg_catalog as $$
  select jsonb_build_object(
    'business_profile',jsonb_build_object(
      'name',profile.value_json->'name','currency_code',profile.value_json->'currency_code',
      'owner_name',profile.value_json->'owner_name','phone',profile.value_json->'phone','email',profile.value_json->'email',
      'address',profile.value_json->'address','city',profile.value_json->'city','country',profile.value_json->'country',
      'timezone',profile.value_json->'timezone','fiscal_year_start',profile.value_json->'fiscal_year_start','logo_uri',profile.value_json->'logo_uri'),
    'invoice_preferences',jsonb_build_object('prefix',preferences.value_json->'prefix',
      'notes',preferences.value_json->'notes','terms',preferences.value_json->'terms'),
    'default_tax_rate_bps',tax.value_json)
  from public.business_settings profile
  join public.business_settings preferences on preferences.business_id=profile.business_id and preferences.key='invoice_preferences'
  join public.business_settings tax on tax.business_id=profile.business_id and tax.key='default_tax_rate_bps'
  where profile.business_id=b and profile.key='business_profile'
$$;
revoke all on function app_private.sync_business_settings_snapshot(uuid) from public,anon,authenticated,service_role;

create function app_private.sync_change_business_profile(b uuid,p jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare business public.businesses%rowtype; original_owner uuid; original_currency text;
  previous jsonb; intended jsonb; setting public.business_settings%rowtype; value jsonb; records jsonb;
begin
  perform app_private.financial_keys(p,array['expected','updated']);
  intended:=p->'updated';
  perform app_private.financial_keys(intended,array['business_profile','invoice_preferences','default_tax_rate_bps']);
  perform app_private.financial_keys(intended->'business_profile',array[
    'name','currency_code','owner_name','phone','email','address','city','country','timezone','fiscal_year_start','logo_uri']);
  perform app_private.financial_keys(intended->'invoice_preferences',array['prefix','notes','terms']);
  if intended#>'{business_profile,logo_uri}' is distinct from 'null'::jsonb then
    raise exception 'Business logo requires attachment synchronization' using errcode='23514';
  end if;
  select * into strict business from public.businesses x where x.id=b and x.archived_at is null for update;
  original_owner:=business.owner_user_id;
  original_currency:=business.currency_code;
  previous:=app_private.sync_business_settings_snapshot(b);
  if previous is null or previous is distinct from p->'expected' or
    previous#>>'{business_profile,name}' is distinct from business.name or
    previous#>>'{business_profile,currency_code}' is distinct from original_currency or
    previous#>'{business_profile,logo_uri}' is distinct from 'null'::jsonb then
    raise exception 'Business profile changed since local capture' using errcode='23514';
  end if;
  if intended#>>'{business_profile,currency_code}' is distinct from original_currency then
    raise exception 'Business profile cannot change currency' using errcode='23514';
  end if;
  if intended#>>'{business_profile,email}'<>'' and
    intended#>>'{business_profile,email}' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Invalid business email' using errcode='23514';
  end if;
  for setting in select * from public.business_settings s
      where s.business_id=b and s.key in ('business_profile','invoice_preferences','default_tax_rate_bps')
      order by s.key for update loop
    -- Preserve cloud-only settings that have no local editable equivalent.
    value:=case when setting.key='default_tax_rate_bps' then intended->setting.key else setting.value_json||(intended->setting.key) end;
    if setting.value_json is distinct from value then
      perform public.update_master(b,'business_settings',setting.id,setting.version,jsonb_build_object('value_json',value));
    end if;
  end loop;
  select * into strict business from public.businesses x where x.id=b;
  if business.owner_user_id is distinct from original_owner or business.currency_code is distinct from original_currency or
    business.name is distinct from intended#>>'{business_profile,name}' or
    app_private.sync_business_settings_snapshot(b) is distinct from intended then
    raise exception 'Business profile did not produce the expected state' using errcode='23514';
  end if;
  select jsonb_agg(to_jsonb(s) order by s.key) into records from public.business_settings s
    where s.business_id=b and s.key in ('business_profile','invoice_preferences','default_tax_rate_bps');
  return jsonb_build_object('business',to_jsonb(business),'settings',records);
end $$;
revoke all on function app_private.sync_change_business_profile(uuid,jsonb) from public,anon,authenticated,service_role;

create function app_private.sync_collect_business_profile(b uuid,result jsonb,collected jsonb) returns jsonb
language sql stable set search_path=pg_catalog as $$
  select jsonb_build_object(
    'identities',(collected->'identities')||jsonb_build_array(app_private.sync_identity('business','business',b)),
    'effects',jsonb_build_array(
      app_private.sync_effect('business',jsonb_build_object('name',result#>'{business,name}','currency_code',result#>'{business,currency_code}')),
      app_private.sync_effect('settings',app_private.sync_business_settings_snapshot(b))),
    'records',jsonb_build_array(jsonb_build_object('table','businesses','row',result->'business'))
      ||(select jsonb_agg(jsonb_build_object('table','business_settings','row',setting) order by setting->>'key')
         from jsonb_array_elements(result->'settings') setting))
$$;
revoke all on function app_private.sync_collect_business_profile(uuid,jsonb,jsonb) from public,anon,authenticated,service_role;

do $migration$
declare executor text;
  allowlist constant text:=$old$if cmd not in ('business_init',$old$;
  types constant text:=$old$when 'business_init' then 'business.create'$old$;
  entry constant text:=$old$if cmd='business_init' then
  perform app_private.financial_keys(p,$old$;
  collector constant text:=$old$collected:=app_private.sync_collect_prepared(b,op,cmd,result,env->'bindings');$old$;
begin
  executor:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if exists(select 1 from unnest(array[allowlist,types,entry,collector]) anchor
    where position(anchor in executor)=0 or position(anchor in substring(executor from position(anchor in executor)+length(anchor)))>0) then
    raise exception 'Expected reviewed business initialization synchronization executor';
  end if;
  executor:=replace(executor,allowlist,allowlist||$new$'business_update',$new$);
  executor:=replace(executor,types,types||$new$ when 'business_update' then 'business.update'$new$);
  executor:=replace(executor,entry,$new$if cmd='business_update' then
    result:=app_private.sync_change_business_profile(b,p);
  els$new$||entry);
  executor:=replace(executor,collector,collector||$new$
  if cmd='business_update' then collected:=app_private.sync_collect_business_profile(b,result,collected); end if;$new$);
  execute executor;
end $migration$;
commit;
