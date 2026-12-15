-- Capture server event times for period projection. Older rows with unknown
-- event times stay nullable and continue to enforce their existing locks.
begin;

alter table public.accounting_periods
  add column created_at timestamptz,
  add column updated_at timestamptz,
  add column closed_at timestamptz,
  add column reopened_at timestamptz;

create function app_private.capture_accounting_period_history() returns trigger
language plpgsql set search_path=pg_catalog as $$
declare server_time timestamptz:=clock_timestamp();
begin
  if tg_op='INSERT' then
    new.created_at:=server_time;
    new.updated_at:=server_time;
    new.closed_at:=case when new.status='closed' then server_time end;
    new.reopened_at:=case when new.status='reopened' then server_time end;
  else
    new.created_at:=old.created_at;
    new.updated_at:=server_time;
    new.closed_at:=old.closed_at;
    new.reopened_at:=old.reopened_at;
    if new.status is distinct from old.status then
      if new.status='closed' then
        new.closed_at:=server_time;
        new.reopened_at:=null;
      else
        new.reopened_at:=server_time;
      end if;
    end if;
  end if;
  return new;
end $$;
revoke all on function app_private.capture_accounting_period_history() from public,anon,authenticated,service_role;
create trigger accounting_period_history before insert or update on public.accounting_periods
  for each row execute function app_private.capture_accounting_period_history();

-- Preserve the v1 effect fields for newly delivered historical commands.
-- Full server rows still include actor_user_id and the new event times.
do $migration$
declare definition text;
  effect_row constant text:=$old$app_private.sync_values(to_jsonb(period))$old$;
begin
  definition:=pg_get_functiondef('app_private.sync_collect_period(uuid,jsonb,jsonb)'::regprocedure);
  if position(effect_row in definition)=0 or position(effect_row in substring(definition from position(effect_row in definition)+length(effect_row)))>0 then
    raise exception 'Expected reviewed accounting period effect fields';
  end if;
  execute replace(definition,effect_row,$new$app_private.sync_values(to_jsonb(period))-array['closed_at','reopened_at']$new$);
end $migration$;

commit;
