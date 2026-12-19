-- Add immutable operation evidence to already-authorized recovery pages.
-- Deployment follows recovery-reader-lifetime.sql.
begin;
set local lock_timeout = '5s';

do $migration$
declare
  definition text;
  anchor constant text := '  if octet_length(result::text)>2097152 then';
begin
  definition := pg_get_functiondef('tradebase_api.read_recovery_snapshot(bytea,uuid,uuid,uuid,uuid,text,integer)'::regprocedure);
  if position(anchor in definition)=0 or position('stock_recovery_v1' in definition)>0 then
    raise exception 'Unexpected recovery snapshot function definition';
  end if;
  execute replace(definition,anchor,$addition$
  -- A stock movement's operation is immutable. Only enrich rows already
  -- returned by the authorized, business-scoped snapshot reader.
  select jsonb_set(result,'{changes}',coalesce(jsonb_agg(
    case when o.id is null then entry.data else
      jsonb_set(entry.data,'{row,stock_recovery_v1}',jsonb_build_object(
        'command',o.command,'created_at',o.created_at,
        'item_id',o.payload->'catalog_item_id',
        'warehouse_id',o.payload->'warehouse_id',
        'destination_id',o.payload->'destination_warehouse_id',
        'reason',o.payload->'reason')) end order by entry.ordinal),'[]'::jsonb))
    into result
    from jsonb_array_elements(result->'changes') with ordinality as entry(data,ordinal)
    left join lateral (
      select op.id,op.command,op.created_at,op.payload
      from public.operations op
      where entry.data->>'table'='stock_movements'
        and op.business_id=p_business_id and op.id=(entry.data#>>'{row,operation_id}')::uuid
        and op.command in ('opening_stock','stock_adjust','stock_reconcile','stock_transfer')
        and op.result is not null
    ) o on true;
$addition$||anchor);
end;
$migration$;

commit;
