-- Extend the existing device-scoped command and receipt envelope for an
-- unpaid posted invoice. The financial executor remains the sole writer.
begin;

create function app_private.sync_collect_invoice_cancellation(b uuid, op uuid, collected jsonb)
returns jsonb language plpgsql set search_path=pg_catalog as $$
declare correction public.financial_corrections%rowtype;
  effects jsonb;
begin
  select * into strict correction from public.financial_corrections c where c.business_id=b and c.operation_id=op;
  select coalesce(jsonb_agg(value),'[]'::jsonb) into effects from jsonb_array_elements(collected->'effects')
    where value->>'role' not like 'stock:%';
  return collected || jsonb_build_object(
    'identities', (collected->'identities') || jsonb_build_array(app_private.sync_identity('correction','transaction_correction',correction.id)),
    'effects', effects || jsonb_build_array(app_private.sync_effect('correction',jsonb_build_object(
      'original_type',correction.original_type,'original_id',correction.original_id,
      'original_journal_id',correction.original_journal_id,'reason',correction.reason))) ||
      (select coalesce(jsonb_agg(app_private.sync_effect('stock:'||s.catalog_item_id||':'||s.warehouse_id,to_jsonb(s))),'[]'::jsonb)
        from (select catalog_item_id,warehouse_id,transaction_date,sum(quantity_delta_milli)::bigint quantity_delta_milli,
          sum(value_delta_minor)::bigint value_delta_minor from public.stock_movements m where m.business_id=b and m.operation_id=op
          group by catalog_item_id,warehouse_id,transaction_date) s),
    'records', (collected->'records') || jsonb_build_array(jsonb_build_object('table','financial_corrections','row',to_jsonb(correction))));
end;
$$;
revoke all on function app_private.sync_collect_invoice_cancellation(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

do $migration$
declare executor text;
  gate text;
  allowlist constant text:=$old$if cmd not in ('business_init',$old$;
  local_type constant text:=$old$when 'invoice' then 'invoice.post'$old$;
  collector constant text:=$old$collected:=app_private.sync_collect_prepared(b,op,cmd,result,env->'bindings');$old$;
  gate_commands constant text:=$old$if cmd not in ('customer_create',$old$;
begin
  executor:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  gate:=pg_get_functiondef('app_private.require_sync_financial_pilot_command(uuid,uuid,bigint,uuid,text)'::regprocedure);
  if exists(select 1 from unnest(array[allowlist,local_type,collector]) anchor
    where position(anchor in executor)=0 or position(anchor in substring(executor from position(anchor in executor)+length(anchor)))>0)
    or position(gate_commands in gate)=0 then raise exception 'Expected synchronization executor and financial gate'; end if;
  executor:=replace(executor,allowlist,allowlist||$new$'correct',$new$);
  executor:=replace(executor,local_type,local_type||$new$
    when 'correct' then case when p->>'original_type'='invoice' and p->>'original_id' ~ '^[a-f0-9-]{36}$'
      and (env->>'localCommandType') ~ '^correction:invoice:[a-f0-9-]{36}$' and not (p ? 'journal_id') then env->>'localCommandType' end$new$);
  executor:=replace(executor,collector,collector||$new$
  if cmd='correct' then collected:=app_private.sync_collect_invoice_cancellation(b,op,collected); end if;$new$);
  execute executor;
  execute replace(gate,gate_commands,gate_commands||$new$'correct',$new$);
end;
$migration$;

commit;
