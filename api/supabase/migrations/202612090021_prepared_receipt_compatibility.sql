-- Select the line identity protocol before validating the immutable bindings.
-- Previously stored receipts still return from the executor's replay branch.
begin;

create function app_private.sync_collect_prepared(b uuid,op uuid,cmd text,result jsonb,bindings jsonb)
returns jsonb language plpgsql set search_path=pg_catalog as $$
declare collected jsonb; effects jsonb; legacy_lines boolean;
begin
  collected:=app_private.sync_collect_v1(b,op,cmd,result);
  if cmd not in ('invoice','purchase','cash_sale','sales_return','purchase_return') then
    return collected;
  end if;
  legacy_lines:=exists(select 1 from jsonb_array_elements(bindings) binding
    where binding->>'entityType'='document_item' and binding->>'role' like 'item:%');
  if legacy_lines then
    if exists(select 1 from jsonb_array_elements(collected->'records') record
      where record->>'table'='financial_document_items' and record#>>'{row,client_line_id}' is not null)
      or exists(select 1 from jsonb_array_elements(collected->'identities') identity_row
        group by identity_row->>'role' having count(*)>1) then
      raise exception 'Legacy line bindings require unique catalog items without client line IDs';
    end if;
  else
    collected:=app_private.sync_line_identity_v2(collected);
    if collected ? 'identityVersion' then return collected; end if;
  end if;
  -- The v1 collector selects full table rows. Column 019 added a nullable
  -- snapshot field that was absent from v1 expected effects.
  select jsonb_agg(case when effect->>'role' like 'item:%' then effect #- '{values,client_line_id}'
                        else effect end order by ordinal)
    into effects from jsonb_array_elements(collected->'effects') with ordinality as e(effect,ordinal);
  return jsonb_set(collected,'{effects}',coalesce(effects,'[]'::jsonb));
end $$;
revoke all on function app_private.sync_collect_prepared(uuid,uuid,text,jsonb,jsonb) from public,anon,authenticated,service_role;

do $migration$
declare definition text;
  old_call constant text:='collected:=app_private.sync_collect(b,op,cmd,result);';
begin
  definition:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if position(old_call in definition)=0 or
     position(old_call in substring(definition from position(old_call in definition)+length(old_call)))>0 then
    raise exception 'Expected one command receipt collection point';
  end if;
  execute replace(definition,old_call,$new$collected:=app_private.sync_collect_prepared(b,op,cmd,result,env->'bindings');$new$);
end $migration$;
commit;
