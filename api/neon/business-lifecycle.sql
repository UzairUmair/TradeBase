-- Allow account management to archive and restore enrolled businesses through
-- the existing authenticated lifecycle RPC. Keep ordinary writes device-scoped.
begin;

create or replace function app_private.business_lifecycle_guard() returns trigger
language plpgsql security definer set search_path = pg_catalog as $$
declare
  archived_changed boolean := new.archived_at is distinct from old.archived_at;
  lifecycle_allowed boolean := false;
begin
  if archived_changed then
    select exists (
      select from app_private.lifecycle_permits p where p.transaction_id=txid_current()
        and p.business_id=old.id and p.entity_type='businesses' and p.entity_id=old.id
    ) into lifecycle_allowed;
    if not lifecycle_allowed then
      raise exception 'Use lifecycle RPC to archive or restore' using errcode='42501';
    end if;
  end if;
  if auth.uid() is not null or current_setting('role') in ('authenticated','anon') then
    if lifecycle_allowed and (to_jsonb(new)-'archived_at'-'updated_at') = (to_jsonb(old)-'archived_at'-'updated_at')
      and app_private.can_manage(old.id) then
      perform app_private.require_sync_session();
    else
      perform app_private.require_device_scoped_write(new.id);
    end if;
  end if;
  if new.version<>old.version then raise exception 'Version is server controlled' using errcode='23514'; end if;
  new.version:=old.version+1;
  return new;
end;
$$;

commit;
