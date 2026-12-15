-- The cloud represents an account transfer by its posted journal.
begin;
do $migration$
declare executor text;
  command_pair constant text:=$old$'owner_withdrawal','account_create','purchase'$old$;
  command_type constant text:=$old$when 'account_create' then 'account.create'$old$;
  collector_call constant text:=$old$if cmd='account_create' then collected:=app_private.sync_collect_account_created(b,result,collected); end if;$old$;
begin
  executor:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if position(command_pair in executor)=0 or position(command_type in executor)=0 or position(collector_call in executor)=0 then
    raise exception 'Expected reviewed synchronization executor with financial account creation';
  end if;
  executor:=replace(executor,command_pair,$new$'owner_withdrawal','account_create','account_transfer','purchase'$new$);
  executor:=replace(executor,command_type,command_type||$new$ when 'account_transfer' then 'account.transfer'$new$);
  executor:=replace(executor,collector_call,collector_call||$new$
    if cmd='account_transfer' then
      collected:=jsonb_set(collected,'{identities}',(collected->'identities')||
        jsonb_build_array(app_private.sync_identity('transfer','account_transfer',(result->>'journal_id')::uuid)));
    end if;$new$);
  execute executor;
end $migration$;
commit;
