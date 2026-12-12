-- Apply to the Worker database after rpc.sql. Presentation settings use
-- membership, independent of financial device authority.
begin;
create table if not exists app_private.invoice_template_defaults (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  template_id text not null check (template_id in (
    'corporate_blue','modern_minimal','emerald_sidebar','editorial_serif','graphite_ledger',
    'swiss_coral','copper_boutique','soft_indigo','urdu_english','olive_compact'
  )),
  revision integer not null check (revision > 0),
  operation_id uuid not null
);
alter table app_private.invoice_template_defaults enable row level security;
revoke all on app_private.invoice_template_defaults from public,anon,authenticated,service_role;

create or replace function tradebase_api.invoice_template_default(
  p_token_hash bytea, p_business_id uuid, p_template_id text, p_revision integer, p_operation_id uuid
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  actor uuid;
  membership text;
  owner_id uuid;
  saved app_private.invoice_template_defaults%rowtype;
  outcome text := 'read';
begin
  if p_business_id is null or
    ((p_template_id is not null or p_revision is not null or p_operation_id is not null) and
      (p_revision is null or p_revision < 0 or p_operation_id is null or p_template_id is null or p_template_id not in (
        'corporate_blue','modern_minimal','emerald_sidebar','editorial_serif','graphite_ledger',
        'swiss_coral','copper_boutique','soft_indigo','urdu_english','olive_compact'
      ))) then raise exception 'Invalid template preference request' using errcode='22023'; end if;
  select s.account_id into strict actor from tradebase_api.resolve_worker_session(p_token_hash) s;
  perform set_config('tradebase.worker_claims','',true);
  -- Serialize relative to settings edits and archive changes, including the first insert.
  if p_operation_id is not null then
    select b.owner_user_id into owner_id from public.businesses b where b.id=p_business_id and b.archived_at is null for update;
  else
    select b.owner_user_id into owner_id from public.businesses b where b.id=p_business_id and b.archived_at is null for share;
  end if;
  select m.role::text into membership from public.business_members m
    where m.business_id=p_business_id and m.user_id=actor and m.active for share;
  if owner_id is null or membership is null or
    (p_operation_id is not null and (membership <> 'owner' or owner_id <> actor)) then
    raise exception 'Template preference unavailable' using errcode='42501';
  end if;
  select * into saved from app_private.invoice_template_defaults d where d.business_id=p_business_id;
  if p_operation_id is not null then
    if saved.operation_id = p_operation_id then
      if saved.template_id is distinct from p_template_id or saved.revision::bigint <> p_revision::bigint+1 then
        raise exception 'Inconsistent preference retry' using errcode='22023';
      end if;
      outcome := 'saved';
    elsif coalesce(saved.revision, 0) <> p_revision then
      outcome := 'conflict';
    else
      insert into app_private.invoice_template_defaults as d (business_id,template_id,revision,operation_id)
        values (p_business_id,p_template_id,p_revision+1,p_operation_id)
        on conflict (business_id) do update set template_id=excluded.template_id,revision=excluded.revision,operation_id=excluded.operation_id
        returning d.* into saved;
      outcome := 'saved';
    end if;
  end if;
  return jsonb_build_object('businessId',p_business_id,'templateId',saved.template_id,
    'revision',coalesce(saved.revision,0),'outcome',outcome);
end;
$$;
revoke all on function tradebase_api.invoice_template_default(bytea,uuid,text,integer,uuid) from public,anon,authenticated,service_role;
grant execute on function tradebase_api.invoice_template_default(bytea,uuid,text,integer,uuid) to tradebase_runtime_api;
commit;
