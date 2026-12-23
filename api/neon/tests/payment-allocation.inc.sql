declare
  cash uuid;
  operation uuid:=gen_random_uuid();
  pay uuid;
  request jsonb;
  saved jsonb;
begin
  select id into strict cash from public.financial_accounts where business_id=business;
  set local role tradebase_runtime_api;
  saved:=tradebase_api.invoke_worker_rpc(token,'rpc/sync_post_command',jsonb_build_object(
    'business_id',business,'operation_id',operation,'command','receipt',
    'envelope',billing_envelope||jsonb_build_object('operationId',operation,'localCommandType','payment.post'),
    'payload',jsonb_build_object('transaction_date','2026-12-11','party_id',customer,'party_type','customer',
       'financial_account_id',cash,'payment_method','cash','amount_minor',500,'allocations','[]'::jsonb)));
  pay:=(saved#>>'{result,id}')::uuid;
  operation:=gen_random_uuid();
  request:=jsonb_build_object('business_id',business,'operation_id',operation,'command','payment_allocation',
    'envelope',billing_envelope||jsonb_build_object('operationId',operation,'localCommandType','payment.allocate:'||pay),
    'payload',jsonb_build_object('transaction_date','2026-12-11','payment_id',pay,'document_id',invoice_receipt#>>'{result,id}','amount_minor',500));
  begin
    perform tradebase_api.invoke_worker_rpc(token,'rpc/sync_post_command',jsonb_set(request,'{payload,amount_minor}','501'));
    raise exception 'Accepted over-allocation';
  exception when raise_exception then
    if sqlerrm <> 'Payment match unavailable' then raise; end if;
  end;
  saved:=tradebase_api.invoke_worker_rpc(token,'rpc/sync_post_command',request);
  if saved is distinct from tradebase_api.invoke_worker_rpc(token,'rpc/sync_post_command',request)
    or saved#>>'{result,id}' is distinct from operation::text then raise exception 'Allocation replay failed'; end if;
  if jsonb_array_length(saved->'records')<>4 or jsonb_array_length(saved->'effects')<>2 or jsonb_array_length(saved->'identities')<>3
    then raise exception 'Unexpected allocation receipt'; end if;
  reset role;
  if (select count(*) from public.payment_allocations a where a.business_id=business and a.payment_id=pay and a.id=operation)<>1
    or (select count(*) from public.journal_entries j where j.business_id=business and j.operation_id=operation and j.state='posted')<>1
    or exists(select from public.payments a where a.business_id=business and a.operation_id=operation) then raise exception 'Match changed cash'; end if;
end;
