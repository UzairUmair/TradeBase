-- Versioned preference updates compare each authoritative row and revision.
-- Legacy prepared commands and existing sealed receipts retain their contract.
begin;

create function app_private.sync_document_preference_revisions(b uuid) returns jsonb
language sql stable set search_path=pg_catalog as $$
  select jsonb_object_agg(k.key,case when s.id is not null then jsonb_build_object('id',s.id,'version',s.version) end)
    from unnest(array['invoice_preferences','purchase_prefix','default_tax_rate_bps','default_payment_method']) k(key)
    left join public.business_settings s on s.business_id=b and s.key=k.key
$$;
revoke all on function app_private.sync_document_preference_revisions(uuid) from public,anon,authenticated,service_role;

create function app_private.sync_change_document_preferences_v2(b uuid,p jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare expected jsonb:=p->'expected_setting_revisions'; setting jsonb; key text;
  keys constant text[]:=array['invoice_preferences','purchase_prefix','default_tax_rate_bps','default_payment_method'];
begin
  perform app_private.financial_keys(p,array['expected','updated','expected_setting_revisions']);
  perform app_private.financial_keys(expected,keys);
  foreach key in array keys loop
    setting:=expected->key;
    if setting is null then raise exception 'Complete document preference revisions required' using errcode='22023'; end if;
    if setting='null'::jsonb then continue; end if;
    perform app_private.financial_keys(setting,array['id','version']);
    if jsonb_typeof(setting->'id') is distinct from 'string'
      or setting->>'id'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Invalid document preference identity' using errcode='22023';
    end if;
    perform app_private.financial_int(setting,'version',1);
  end loop;
  -- The normal executor also locks before reading any existing receipt.
  perform 1 from public.businesses x where x.id=b and x.archived_at is null for update;
  if app_private.sync_document_preference_revisions(b) is distinct from expected then
    raise exception 'Document preference revisions changed since local capture' using errcode='23514';
  end if;
  return app_private.sync_change_document_preferences(b,p-'expected_setting_revisions');
end $$;
revoke all on function app_private.sync_change_document_preferences_v2(uuid,jsonb) from public,anon,authenticated,service_role;

do $migration$
declare definition text;
  allowlist constant text:=$old$'document_preferences_update',$old$;
  command_type constant text:=$old$when 'document_preferences_update' then 'business_preferences.update'$old$;
  dispatch constant text:=$old$if cmd='document_preferences_update' then
    result:=app_private.sync_change_document_preferences(b,p);$old$;
  collector constant text:=$old$if cmd='document_preferences_update' then collected:=app_private.sync_collect_document_preferences(b,result,collected); end if;$old$;
begin
  definition:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if exists(select 1 from unnest(array[allowlist,command_type,dispatch,collector]) anchor
    where position(anchor in definition)=0 or position(anchor in substring(definition from position(anchor in definition)+length(anchor)))>0) then
    raise exception 'Expected reviewed document preferences posting and receipt points';
  end if;
  definition:=replace(definition,allowlist,allowlist||$new$'document_preferences_update_v2',$new$);
  definition:=replace(definition,command_type,command_type||$new$ when 'document_preferences_update_v2' then 'business_preferences.update'$new$);
  definition:=replace(definition,dispatch,$new$if cmd='document_preferences_update_v2' then
    result:=app_private.sync_change_document_preferences_v2(b,p);
  els$new$||dispatch);
  execute replace(definition,collector,$new$if cmd in ('document_preferences_update','document_preferences_update_v2') then
    collected:=app_private.sync_collect_document_preferences(b,result,collected); end if;$new$);
end $migration$;

commit;
