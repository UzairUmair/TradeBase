-- Deferred triggers run after the Worker RPC has dropped its definer privileges.
-- Read only the final state of the triggering journal, never the draft NEW.state.
begin;
create or replace function app_private.financial_journal_complete()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
begin
  if tg_relid <> 'public.journal_entries'::regclass or tg_name <> 'journal_complete'
     or tg_when <> 'AFTER' or tg_op not in ('INSERT', 'UPDATE') then
    raise exception 'Invalid journal completion trigger';
  end if;
  if not exists (select 1 from public.journal_entries j
                 where j.business_id = new.business_id and j.id = new.id and j.state = 'posted') then
    raise exception 'Draft journal cannot commit';
  end if;
  return null;
end $$;
revoke all on function app_private.financial_journal_complete()
  from public, anon, authenticated, tradebase_runtime_api, tradebase_session_api;
commit;
