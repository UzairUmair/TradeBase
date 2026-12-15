-- Run after bootstrap, the immutable migrations, session.sql and rpc.sql.
do $$ begin
  if current_database() not like 'tradebase_test_%' then
    raise exception 'This suite requires a disposable TradeBase database';
  end if;
end $$;

begin;
do $$
declare
  token_a bytea := decode(repeat('a1', 32), 'hex');
  token_b bytea := decode(repeat('b2', 32), 'hex');
  token_c bytea := decode(repeat('c3', 32), 'hex');
  second_phone_token bytea := decode(repeat('d4', 32), 'hex');
  actor_a uuid;
  actor_b uuid;
  org_a uuid;
  operation uuid := gen_random_uuid();
  registration uuid := gen_random_uuid();
  device uuid;
  invoice_request uuid := gen_random_uuid();
  envelope jsonb;
  receipt jsonb;
  numbers jsonb;
  enrollment jsonb;
  args jsonb := jsonb_build_object(
    'p_name', 'Synthetic Neon pilot', 'p_currency_code', 'PKR', 'p_operation_id', operation);
begin
  set local role tradebase_session_api;
  begin
    perform tradebase_api.issue_worker_session('synthetic-a', token_a, now() + interval '1 hour');
    raise exception 'Unknown identity was created with provisioning disabled';
  exception when insufficient_privilege then null;
  end;

  select account_id into strict actor_a
    from tradebase_api.issue_worker_session('synthetic-a', token_a, now() + interval '1 hour', true);
  select account_id into strict actor_b
    from tradebase_api.issue_worker_session('synthetic-b', token_b, now() + interval '1 hour', true);
  if actor_a = actor_b or actor_a is distinct from (
    select account_id from tradebase_api.issue_worker_session(
      'synthetic-a', token_c, now() + interval '1 hour', false, actor_a)
  ) then raise exception 'Canonical account reuse failed'; end if;
  perform tradebase_api.issue_worker_session(
    'synthetic-a', second_phone_token, now() + interval '1 hour', false, actor_a);
  reset role;

  if not exists (select 1 from app_private.sync_pilot_firebase_sessions where account_id = actor_a)
    or exists (select 1 from app_private.sync_pilot_firebase_sessions where account_id = actor_b) then
    raise exception 'Pilot attestation scope is incorrect';
  end if;

  set local role tradebase_runtime_api;
  if tradebase_api.invoke_worker_rpc(token_a, 'user', '{}')->>'id' is distinct from actor_a::text then
    raise exception 'Session did not resolve its canonical account';
  end if;
  org_a := (tradebase_api.invoke_worker_rpc(token_a, 'rpc/create_business', args)#>>'{}')::uuid;
  if org_a is null or org_a is distinct from (
      tradebase_api.invoke_worker_rpc(token_a, 'rpc/create_business', args)#>>'{}')::uuid then
    raise exception 'Business creation was not idempotent';
  end if;
  if nullif(current_setting('tradebase.worker_claims', true), '') is not null then
    raise exception 'Request claims leaked to the caller';
  end if;
  if tradebase_api.invoke_worker_rpc(token_a, 'business_members', '{}')->0->'businesses'->>'id'
      is distinct from org_a::text
    or tradebase_api.invoke_worker_rpc(token_b, 'business_members', '{}') <> '[]'::jsonb
    or tradebase_api.invoke_worker_rpc(token_b, 'businesses', jsonb_build_object('business_id', org_a)) <> '[]'::jsonb then
    raise exception 'Membership or cross-account read controls failed';
  end if;
  begin
    perform tradebase_api.invoke_worker_rpc(token_b, 'business_members', jsonb_build_object('user_id', actor_a));
    raise exception 'Cross-account membership request allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform tradebase_api.invoke_worker_rpc(token_a, 'rpc/record_sync_pilot_firebase_session_v1', '{}');
    raise exception 'Server-only operation was routed to an authenticated client';
  exception when feature_not_supported then null;
  end;
  begin
    perform tradebase_api.invoke_worker_rpc(token_a, 'rpc/post_command', '{}');
    raise exception 'Legacy unversioned financial writes bypassed the sync pipeline';
  exception when feature_not_supported then null;
  end;
  begin
    perform tradebase_api.resolve_worker_session(token_a);
    raise exception 'Runtime can directly inject identity claims';
  exception when insufficient_privilege then null;
  end;
  reset role;
  insert into app_private.sync_pilot_initial_intake(
    business_id, account_id, registration_id, initialization_operation_id, expires_at)
  values (org_a, actor_a, registration, operation, clock_timestamp() + interval '1 hour');

  set local role tradebase_runtime_api;
  enrollment := jsonb_build_object('p_business_id', org_a, 'p_registration_id', registration,
    'p_label', 'TradeBase financial pilot');
  begin
    perform tradebase_api.invoke_worker_rpc(token_a, 'rpc/register_sync_device', enrollment);
    raise exception 'Unattested session activated the business';
  exception when insufficient_privilege then null;
  end;
  device := (tradebase_api.invoke_worker_rpc(token_c, 'rpc/register_sync_device', enrollment)->>'deviceId')::uuid;
  if device is null then raise exception 'Approved pilot did not activate'; end if;
  envelope := jsonb_build_object('schemaVersion', 1, 'accountId', actor_a, 'businessId', org_a,
    'operationId', operation, 'localCommandType', 'business.create', 'deviceId', device,
    'deviceGeneration', 1, 'bindings', '[]'::jsonb, 'payloadHash', repeat('a', 64));
  args := jsonb_build_object('business_id', org_a, 'operation_id', operation,
    'command', 'business_init', 'envelope', envelope,
    'payload', '{
      "name":"Cash",
      "warehouse":{"name":"Main","address":"","city":"","is_default":true},
      "units":[],"categories":[],
      "profile":{"name":"Synthetic Neon pilot","currency_code":"PKR"},
      "preferences":{"prefix":"INV","notes":"","terms":"","tax_inclusive":false},
      "default_tax_rate_bps":0
    }'::jsonb);
  receipt := tradebase_api.invoke_worker_rpc(token_c, 'rpc/sync_post_command', args);
  if receipt is null or receipt is distinct from tradebase_api.invoke_worker_rpc(
    token_c, 'rpc/sync_command_receipt', jsonb_build_object(
      'business_id', org_a, 'operation_id', operation, 'device_id', device, 'device_generation', 1)
  ) then raise exception 'Financial initialization receipt replay changed'; end if;
  args := jsonb_build_object('business_id', org_a, 'device_id', device, 'device_generation', 1,
    'request_id', invoice_request, 'document_type', 'invoice', 'batch_size', 64);
  numbers := tradebase_api.invoke_worker_rpc(token_c, 'rpc/reserve_sync_document_numbers_v1', args);
  if numbers is null or numbers is distinct from tradebase_api.invoke_worker_rpc(
    token_c, 'rpc/reserve_sync_document_numbers_v1', args)
  then raise exception 'Number reservation retry changed'; end if;
  begin
    perform tradebase_api.invoke_worker_rpc(second_phone_token, 'rpc/reserve_sync_document_numbers_v1', args);
    raise exception 'A second session reused the billing phone number reservation';
  exception when insufficient_privilege then null;
  end;
  begin
    perform tradebase_api.invoke_worker_rpc(second_phone_token, 'rpc/register_sync_device',
      enrollment || jsonb_build_object('p_registration_id', gen_random_uuid()));
    raise exception 'A second phone took billing authority without a transfer';
  exception when insufficient_privilege then null;
  end;
  begin
    perform tradebase_api.invoke_worker_rpc(token_b, 'rpc/reserve_sync_document_numbers_v1', args);
    raise exception 'Another account accessed the invoice number reservation';
  exception when insufficient_privilege then null;
  end;
  perform tradebase_api.invoke_worker_rpc(token_c, 'rpc/reserve_sync_document_numbers_v1',
    args || jsonb_build_object('request_id', gen_random_uuid(), 'document_type', 'purchase'));

  perform tradebase_api.invoke_worker_rpc(token_a, 'logout', '{}');
  perform tradebase_api.invoke_worker_rpc(token_a, 'logout', '{}');
  begin
    perform tradebase_api.invoke_worker_rpc(token_a, 'user', '{}');
    raise exception 'Revoked session was accepted';
  exception when invalid_authorization_specification then null;
  end;
  reset role;

  update auth.worker_session_tokens set expires_at = now() where token_hash = token_b;
  set local role tradebase_runtime_api;
  begin
    perform tradebase_api.invoke_worker_rpc(token_b, 'user', '{}');
    raise exception 'Expired bearer was accepted';
  exception when invalid_authorization_specification then null;
  end;
  reset role;
end;
$$;
rollback;
