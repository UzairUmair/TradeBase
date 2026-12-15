-- Route the ordinary owner adjustment workflow through the existing ledger commands.
begin;
do $migration$
declare definition text;
  command_pair constant text:=$old$'owner_contribution','purchase'$old$;
  contribution_type constant text:=$old$when 'owner_contribution' then 'capital.contribute'$old$;
begin
  definition:=pg_get_functiondef('app_private.sync_post_command_before_write_fence(uuid,uuid,text,jsonb,jsonb)'::regprocedure);
  if position(command_pair in definition)=0
    or position(command_pair in substring(definition from position(command_pair in definition)+length(command_pair)))>0
    or position(contribution_type in definition)=0
    or position(contribution_type in substring(definition from position(contribution_type in definition)+length(contribution_type)))>0 then
    raise exception 'Expected original owner command allowlist and type mapping';
  end if;
  definition:=replace(definition,command_pair,$new$'owner_contribution','owner_withdrawal','purchase'$new$);
  definition:=replace(definition,contribution_type,$new$
    when 'owner_contribution' then case when env->>'localCommandType'='owner.adjust' then 'owner.adjust' else 'capital.contribute' end
    when 'owner_withdrawal' then 'owner.adjust'$new$);
  execute definition;
end $migration$;
commit;
