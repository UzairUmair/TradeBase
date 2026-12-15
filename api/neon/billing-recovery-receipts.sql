-- Apply after billing-recovery.sql. Snapshot cleanup must not remove or
-- rewrite the only durable response to an already committed handoff.
begin;
create function app_private.guard_billing_recovery_receipt() returns trigger
language plpgsql set search_path = pg_catalog as $$
declare
  kind text;
  block app_private.sync_document_number_reservations%rowtype;
  expected jsonb;
  next_start bigint;
begin
  if tg_op <> 'INSERT' then
    if old.recovery_snapshot_id is not null then
      raise exception 'Recovery transfer is immutable' using errcode='23514';
    end if;
    if tg_op = 'DELETE' then return old; end if;
    if new.recovery_snapshot_id is not null then
      raise exception 'Cannot repurpose a historical transfer' using errcode='23514';
    end if;
  end if;
  if new.recovery_snapshot_id is null then return new; end if;

  expected := jsonb_build_object('schemaVersion',1,'businessId',new.business_id,
    'deviceId',new.target_device_id,'generation',new.generation::text,'frontier',new.frontier::text);
  foreach kind in array array['invoice','purchase'] loop
    select r.* into block from app_private.sync_document_number_reservations r
      where (r.business_id,r.device_id,r.generation,r.document_type) =
        (new.business_id,new.target_device_id,new.generation,kind)
        and r.request_id::text = new.recovery_receipt->(kind || 'Range')->>'reservationId';
    if not found or block.next_unreserved - block.first_number <> 64
      or (next_start is not null and next_start <> block.first_number) then
      raise exception 'Invalid recovery reservation' using errcode='23514';
    end if;
    next_start := block.next_unreserved;
    expected := expected || jsonb_build_object(kind || 'Range',jsonb_build_object(
      'schemaVersion',1,'businessId',block.business_id,'deviceId',block.device_id,
      'generation',block.generation::text,'reservationId',block.request_id,'documentType',kind,
      'prefix',block.prefix,'firstNumber',block.first_number::text,
      'nextUnreserved',block.next_unreserved::text,'width',6));
  end loop;
  if new.recovery_receipt is distinct from expected then
    raise exception 'Recovery receipt differs from reserved ranges' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function app_private.guard_billing_recovery_receipt() from public;
create trigger guard_billing_recovery_receipt before insert or update or delete
  on app_private.sync_device_transfers for each row
  execute function app_private.guard_billing_recovery_receipt();
commit;
