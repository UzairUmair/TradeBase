-- Run against a disposable database prepared with the Neon session and RPC schemas.
begin;
do $$
declare
  first_token bytea := extensions.gen_random_bytes(32);
  second_token bytea := extensions.gen_random_bytes(32);
  stranger_token bytea := extensions.gen_random_bytes(32);
  subject text := 'invoice-template-owner-' || gen_random_uuid()::text;
  acting_owner uuid;
  business uuid;
  other_business uuid;
  operation uuid := gen_random_uuid();
  receipt jsonb;
begin
  set local role tradebase_session_api;
  select account_id into strict acting_owner
    from tradebase_api.issue_worker_session(subject, first_token, now() + interval '1 hour', true);
  perform tradebase_api.issue_worker_session(subject, second_token, now() + interval '1 hour', false, acting_owner);
  perform tradebase_api.issue_worker_session('invoice-template-stranger-' || gen_random_uuid()::text, stranger_token, now() + interval '1 hour', true);
  reset role;

  set local role tradebase_runtime_api;
  business := (tradebase_api.invoke_worker_rpc(first_token,'rpc/create_business',
    jsonb_build_object('p_name','Synthetic Invoice Template A','p_currency_code','PKR','p_operation_id',gen_random_uuid()))#>>'{}')::uuid;
  other_business := (tradebase_api.invoke_worker_rpc(first_token,'rpc/create_business',
    jsonb_build_object('p_name','Synthetic Invoice Template B','p_currency_code','PKR','p_operation_id',gen_random_uuid()))#>>'{}')::uuid;

  if tradebase_api.invoice_template_default(second_token,business,null,null,null)->>'revision' <> '0' then
    raise exception 'New business has a template override';
  end if;
  receipt := tradebase_api.invoice_template_default(first_token,business,'urdu_english',0,operation);
  if receipt->>'outcome' <> 'saved' or receipt->>'revision' <> '1'
    or tradebase_api.invoice_template_default(second_token,business,null,null,null)->>'templateId' <> 'urdu_english'
    or tradebase_api.invoice_template_default(second_token,other_business,null,null,null)->>'revision' <> '0' then
    raise exception 'Template default failed business isolation or fresh-session restore';
  end if;
  if tradebase_api.invoice_template_default(first_token,business,'urdu_english',0,operation) <> receipt
    or tradebase_api.invoice_template_default(second_token,business,'olive_compact',0,gen_random_uuid())->>'outcome' <> 'conflict'
    or tradebase_api.invoice_template_default(second_token,business,null,null,null)->>'templateId' <> 'urdu_english' then
    raise exception 'Lost-response retry or stale write handling was incorrect';
  end if;
  begin
    perform tradebase_api.invoice_template_default(stranger_token,business,null,null,null);
    raise exception 'Non-member read succeeded';
  exception when insufficient_privilege then null; end;
  begin
    perform tradebase_api.invoice_template_default(stranger_token,business,'olive_compact',1,gen_random_uuid());
    raise exception 'Non-member write succeeded';
  exception when insufficient_privilege then null; end;
  begin
    perform tradebase_api.invoice_template_default(first_token,business,'arbitrary',1,gen_random_uuid());
    raise exception 'Unrecognized template write succeeded';
  exception when invalid_parameter_value then null; end;
end $$;
rollback;
