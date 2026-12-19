-- Enable stock operations already supported by the prepared command executor.
-- Keep its existing session, writer, initial-receipt, and numbering checks.
begin;
set local lock_timeout = '5s';

do $migration$
declare
  gate text;
  anchor constant text := $anchor$if cmd not in ($anchor$;
begin
  gate := pg_get_functiondef('app_private.require_sync_financial_pilot_command(uuid,uuid,bigint,uuid,text)'::regprocedure);
  if cardinality(string_to_array(gate,anchor))<>2 or position('warehouse_create' in gate)>0 then
    raise exception 'Unexpected inventory command gate definition';
  end if;
  execute replace(gate,anchor,anchor||$commands$'warehouse_create','opening_stock','stock_adjust','stock_reconcile','stock_transfer',$commands$);
end
$migration$;

commit;
