-- Pending registration is not business enrollment. Only owner approval advances
-- the durable generation; release and session revocation never lower it.
begin;

create or replace function app_private.require_device_scoped_write(p_business_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from app_private.business_sync_state s where s.business_id=p_business_id and s.generation>0)
    and not app_private.has_sync_command_context(p_business_id) then
    raise exception 'Versioned sync command with current device generation required' using errcode='42501';
  end if;
end $$;
revoke all on function app_private.require_device_scoped_write(uuid) from public,anon,authenticated,service_role;

create or replace function app_private.sync_device_write_allowed(p_business_id uuid) returns boolean
language plpgsql volatile security definer set search_path='' as $$
begin
  -- Owner approval holds this same business row FOR UPDATE through commit.
  perform 1 from public.businesses b where b.id=p_business_id for key share;
  if not found then return false; end if;
  return not exists(select 1 from app_private.business_sync_state s where s.business_id=p_business_id and s.generation>0)
    or app_private.has_sync_command_context(p_business_id);
end $$;
revoke all on function app_private.sync_device_write_allowed(uuid) from public,anon,authenticated,service_role;
grant execute on function app_private.sync_device_write_allowed(uuid) to authenticated;

-- Use the original client line identity for return costing. The generated cloud
-- row UUID has no relationship to the corresponding local purchase line UUID.
-- Keep the historical engine and all other branches byte-for-byte intact.
do $migration$
declare definition text; old_order text:=$old$order by value->>'purchase_item_id' loop$old$;
  new_order text:=$new$order by coalesce((select i.client_line_id::text from public.financial_document_items i
    where i.business_id=b and i.id=(value->>'purchase_item_id')::uuid),value->>'purchase_item_id') collate "C" loop$new$;
begin
  definition:=pg_get_functiondef('app_private.post_command_financial(uuid,uuid,text,jsonb)'::regprocedure);
  if position(old_order in definition)=0 or position(old_order in substring(definition from position(old_order in definition)+length(old_order)))>0 then
    raise exception 'Expected exactly one purchase-return cost ordering clause';
  end if;
  execute replace(definition,old_order,new_order);
end $migration$;

-- The line-identity wrapper previously re-applied duplicate-purchase catalog
-- prices even when its delegated receipt call was an idempotent replay.
do $migration$
declare definition text;
  old_guard text:=$old$if command='purchase' and ($old$;
  new_guard text:=$new$if command='purchase' and not had_receipt and ($new$;
begin
  definition:=pg_get_functiondef('public.sync_post_command(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if position(old_guard in definition)=0
    or position(old_guard in substring(definition from position(old_guard in definition)+length(old_guard)))>0 then
    raise exception 'Expected unique duplicate-purchase receipt branch'; end if;
  definition:=replace(definition,'actor uuid:=auth.uid(); result jsonb; collected jsonb; item_line jsonb;','actor uuid:=auth.uid(); result jsonb; collected jsonb; item_line jsonb; had_receipt boolean;');
  definition:=replace(definition,'result:=app_private.sync_post_command_before_write_fence(b,op,command,payload,envelope);',
    '  perform 1 from public.businesses z where z.id=b for update;'||chr(10)||
    '  had_receipt:=exists(select 1 from app_private.sync_command_receipts saved where saved.business_id=b and saved.operation_id=op);'||chr(10)||
    '  result:=app_private.sync_post_command_before_write_fence(b,op,command,payload,envelope);');
  if position('had_receipt:=exists' in definition)=0 then raise exception 'Could not add receipt replay guard'; end if;
  execute replace(definition,old_guard,new_guard);
end $migration$;

commit;
