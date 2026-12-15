-- Phase 3C: guarded append-only corrections and unposted document lifecycle.
-- 001..008 are historical contracts. The only posted entry point remains post_command.
begin;

create sequence app_private.financial_lifecycle_order;
revoke all on sequence app_private.financial_lifecycle_order from public,anon,authenticated;
alter table public.journal_entries add column lifecycle_order bigint;
alter table public.journal_entries alter column lifecycle_order set default nextval('app_private.financial_lifecycle_order');
alter table public.stock_movements add column lifecycle_order bigint;
alter table public.stock_movements alter column lifecycle_order set default nextval('app_private.financial_lifecycle_order');

create table public.financial_corrections (
 id uuid primary key default gen_random_uuid(), business_id uuid not null,
 operation_id uuid not null, original_type text not null check(original_type in ('invoice','purchase','payment','expense','owner_contribution','owner_withdrawal')),
 original_id uuid not null, original_journal_id uuid not null, reversal_journal_id uuid not null,
 reason text not null check(length(btrim(reason)) between 1 and 1000),
 actor_user_id uuid not null, created_at timestamptz not null default clock_timestamp(),
 unique(business_id,original_type,original_id), unique(business_id,original_journal_id), unique(business_id,operation_id),
 foreign key(business_id,operation_id) references public.operations,
 foreign key(business_id,original_journal_id) references public.journal_entries(business_id,id),
 foreign key(business_id,reversal_journal_id) references public.journal_entries(business_id,id)
);
alter table public.financial_corrections enable row level security;
revoke all on public.financial_corrections from public,anon,authenticated;
grant select on public.financial_corrections to authenticated;
create policy financial_member_read on public.financial_corrections for select to authenticated using(app_private.can_read_financial(business_id));
create policy restricted_role_guard on public.financial_corrections as restrictive for all to authenticated
 using(app_private.role_has_capability(business_id,'trusted_data')) with check(app_private.role_has_capability(business_id,'trusted_data'));
create trigger financial_history_immutable before update or delete on public.financial_corrections for each row execute function app_private.financial_immutable();

-- Never delete old allocations: the effective settlement projection omits reversed payments.
create view app_private.financial_live_payments as
 select p.* from public.payments p where not exists(select 1 from public.financial_corrections c
  where c.business_id=p.business_id and c.original_type='payment' and c.original_id=p.id);
create view app_private.financial_live_allocations as
 select a.* from public.payment_allocations a join app_private.financial_live_payments p on p.business_id=a.business_id and p.id=a.payment_id;
revoke all on app_private.financial_live_payments,app_private.financial_live_allocations from public,anon,authenticated;

-- The effective settlement projection is current-state, not an as-of-date view.
-- Never let newly freed debt/opening capacity be consumed before its reversal.
-- Conservatively serialize dependent settlement dates for the entire scoped party;
-- this also covers unallocated advances, refunds, and direct opening settlements.
create function app_private.financial_require_settlement_date(b uuid,pt text,pid uuid,dt date)
returns void language plpgsql set search_path=pg_catalog as $$
begin
 if exists(select 1 from public.financial_corrections c
  join public.payments p on p.business_id=c.business_id and p.id=c.original_id
  join public.journal_entries reversal on reversal.business_id=c.business_id and reversal.id=c.reversal_journal_id
  where c.business_id=b and c.original_type='payment' and p.party_type=pt and p.party_id=pid
   and reversal.transaction_date>dt) then
  raise exception 'Settlement date cannot precede a prior payment reversal for this party';
 end if;
end $$;

-- Version only settlement reads, preserving the existing calculations and posting branches.
-- These exact functions are private implementations introduced by 002/005.
do $$ declare signature text; definition text; begin
 foreach signature in array array['app_private.post_command_v1(uuid,uuid,text,jsonb)',
  'app_private.post_command_financial(uuid,uuid,text,jsonb)', 'app_private.financial_allocation_credit_guard()'] loop
  definition:=pg_get_functiondef(signature::regprocedure);
  definition:=replace(definition,'from public.payment_allocations','from app_private.financial_live_allocations');
  definition:=replace(definition,'from public.payments','from app_private.financial_live_payments');
  -- Qualified table references survive when the original query has no alias.
  definition:=replace(definition,'payment_allocations.business_id','financial_live_allocations.business_id');
  definition:=replace(definition,'payments.business_id','financial_live_payments.business_id');
  execute definition;
 end loop;
end $$;

create function app_private.financial_cancelled_document_guard() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if exists(select 1 from public.financial_corrections c where c.business_id=new.business_id
  and c.original_type in ('invoice','purchase') and c.original_id=new.document_id) then
  raise exception 'Cancelled document cannot receive allocations';
 end if;
 return new;
end $$;
create trigger financial_cancelled_document_guard before insert on public.payment_allocations for each row execute function app_private.financial_cancelled_document_guard();

create table public.financial_drafts (
 id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses,
 kind text not null check(kind in ('invoice','purchase','quotation')),
 state text not null default 'draft' check(state in ('draft','discarded','converted')),
 version bigint not null default 1 check(version>0), document_number text,
 payload jsonb not null, pricing_snapshot jsonb not null, master_snapshot jsonb not null,
 valid_until date, posted_document_id uuid, created_by uuid not null,
 created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
 unique(business_id,id), unique(business_id,document_number),
 foreign key(business_id,posted_document_id) references public.financial_documents(business_id,id),
 check((state='converted')=(posted_document_id is not null)), check((kind='quotation')=(valid_until is not null))
);
alter table public.financial_drafts enable row level security;
revoke all on public.financial_drafts from public,anon,authenticated;
grant select on public.financial_drafts to authenticated;
-- Reuse document-specific role filtering when enabled by 010; no raw financial expansion.
create policy financial_member_read on public.financial_drafts for select to authenticated using(
 app_private.can_read_financial(business_id) and (kind<>'purchase' or app_private.can_manage(business_id)));
create policy restricted_role_guard on public.financial_drafts as restrictive for all to authenticated
 using(app_private.role_has_capability(business_id,'trusted_data')) with check(app_private.role_has_capability(business_id,'trusted_data'));
create function app_private.financial_draft_guard() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if tg_op='DELETE' then raise exception 'Draft history cannot be deleted'; end if;
 if old.state<>'draft' or new.id<>old.id or new.business_id<>old.business_id or new.kind<>old.kind
  or new.created_by<>old.created_by or new.created_at<>old.created_at or new.document_number is distinct from old.document_number
  or new.version<>old.version+1 then raise exception 'Invalid draft transition'; end if;
 return new;
end $$;
create trigger financial_draft_guard before update or delete on public.financial_drafts for each row execute function app_private.financial_draft_guard();

-- Quotation numbering shares the same transactional, business/type sequence.
alter function app_private.financial_next_number(uuid,text) rename to financial_next_number_005;
create function app_private.financial_next_number(b uuid,kind text) returns text language plpgsql set search_path=pg_catalog as $$
declare n bigint;
begin
 if kind<>'quotation' then return app_private.financial_next_number_005(b,kind); end if;
 perform 1 from public.businesses where id=b for update;
 insert into app_private.financial_document_sequences(business_id,document_type) values(b,kind) on conflict do nothing;
 select next_number into n from app_private.financial_document_sequences where business_id=b and document_type=kind for update;
 if n>=9007199254740991 then raise exception 'Document numbering exhausted'; end if;
 update app_private.financial_document_sequences set next_number=n+1 where business_id=b and document_type=kind;
 return 'QUO-'||lpad(n::text,greatest(6,length(n::text)),'0');
end $$;

alter function public.post_command(uuid,uuid,text,jsonb) rename to post_command_before_011;
alter function public.post_command_before_011(uuid,uuid,text,jsonb) set schema app_private;
revoke all on function app_private.post_command_before_011(uuid,uuid,text,jsonb) from public,anon,authenticated;
create function public.post_command(business_id uuid,operation_id uuid,command text,payload jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
 b uuid:=business_id; op uuid:=operation_id; cmd text:=command; p jsonb:=payload; actor uuid:=auth.uid();
 saved public.operations%rowtype; source public.journal_entries%rowtype; doc public.financial_documents%rowtype;
 payment public.payments%rowtype; draft public.financial_drafts%rowtype; movement record; line record;
 entity uuid:=gen_random_uuid(); j uuid; dt date; original_type text; target_id uuid; amount bigint;
 r jsonb; child_op uuid; posting_payload jsonb; priced jsonb; enriched jsonb:='[]'; item jsonb; rate bigint;
 snapshot jsonb; valid_date date; draft_kind text; access_cmd text; expected bigint;
begin
 if b is null or op is null or cmd is null or p is null then raise exception 'Command arguments required'; end if;
 if actor is null or not coalesce(app_private.is_member(b),false) then raise exception 'Active membership required' using errcode='42501'; end if;
 if not coalesce(app_private.role_has_capability(b,'trusted_data'),false) then raise exception 'Role is not enabled' using errcode='42501'; end if;
 perform 1 from public.businesses where id=b for update;
 perform 1 from public.business_members m where m.business_id=b and m.user_id=actor and m.active for share;
 if not coalesce(app_private.role_has_capability(b,'trusted_data'),false) then raise exception 'Role is not enabled' using errcode='42501'; end if;
 if not coalesce(app_private.can_read_financial(b),false) then raise exception 'Enabled membership required' using errcode='42501'; end if;
 select * into saved from public.operations o where o.business_id=b and o.id=op;
 if found then
  if saved.command<>cmd or saved.payload<>p then raise exception 'Idempotency key collision'; end if;
  if saved.result is null then raise exception 'Incomplete operation'; end if;
  return saved.result;
 end if;
 if cmd not in ('correct','draft_save','draft_discard','draft_finalize','quotation_save','quotation_convert') then
  if cmd in ('receipt','supplier_payment','advance_application','refund','opening_settlement','opening') then
   perform app_private.financial_require_settlement_date(b,case when cmd='receipt' then 'customer'
    when cmd='supplier_payment' then 'supplier' else p->>'party_type' end,(p->>'party_id')::uuid,(p->>'transaction_date')::date);
  elsif cmd in ('sales_return','purchase_return') then
   select * into doc from public.financial_documents d where d.business_id=b
    and d.id=coalesce((p->>'invoice_id')::uuid,(p->>'purchase_id')::uuid);
   perform app_private.financial_require_settlement_date(b,doc.party_type,doc.party_id,(p->>'transaction_date')::date);
  end if;
  if cmd in ('sales_return','purchase_return') and exists(select 1 from public.financial_corrections c where c.business_id=b
   and c.original_id=coalesce((p->>'invoice_id')::uuid,(p->>'purchase_id')::uuid) and c.original_type in ('invoice','purchase')) then
   raise exception 'Cancelled document cannot be returned';
  end if;
  return app_private.post_command_before_011(b,op,cmd,p);
 end if;
 if cmd='correct' then
  perform app_private.require_command_access(b,'correct');
  -- Backward-compatible narrow journal payload plus explicit entity corrections.
  perform app_private.financial_keys(p,array['transaction_date','journal_id','original_type','original_id','reason']);
  if jsonb_typeof(p->'reason') is distinct from 'string' or length(btrim(p->>'reason')) not between 1 and 1000 then raise exception 'Correction reason required'; end if;
  if p ? 'journal_id' then
   if p ? 'original_type' or p ? 'original_id' then raise exception 'Choose journal or document correction'; end if;
   select * into source from public.journal_entries e where e.business_id=b and e.id=(p->>'journal_id')::uuid;
   if source.source_type not in ('expense','owner_contribution','owner_withdrawal') then raise exception 'Explicit document correction required'; end if;
   original_type:=source.source_type; target_id:=source.id;
   if original_type='expense' then select d.id into target_id from public.financial_documents d where d.business_id=b and d.operation_id=source.operation_id and d.kind='expense'; end if;
  else
   original_type:=p->>'original_type'; target_id:=(p->>'original_id')::uuid;
   if original_type in ('invoice','purchase','expense') then
    select * into doc from public.financial_documents d where d.business_id=b and d.id=target_id and d.kind=original_type and d.state='posted';
    select * into source from public.journal_entries e where e.business_id=b and e.operation_id=doc.operation_id;
   elsif original_type='payment' then
    select * into payment from app_private.financial_live_payments x where x.business_id=b and x.id=target_id;
    select * into source from public.journal_entries e where e.business_id=b and e.operation_id=payment.operation_id;
   elsif original_type in ('owner_contribution','owner_withdrawal') then
    select * into source from public.journal_entries e where e.business_id=b and e.id=target_id and e.source_type=original_type;
   else raise exception 'Unsupported correction type'; end if;
  end if;
  if coalesce(p->>'transaction_date','')!~'^\d{4}-\d{2}-\d{2}$' then raise exception 'ISO transaction_date required'; end if;
  dt:=(p->>'transaction_date')::date;
  if source.id is null or source.state<>'posted' or source.reversal_of_id is not null or target_id is null or dt<source.transaction_date then raise exception 'Original posted source unavailable or later dated'; end if;
  if exists(select 1 from public.journal_entries e where e.business_id=b and e.reversal_of_id=source.id) then raise exception 'Already corrected'; end if;
  if exists(select 1 from public.accounting_periods x where x.business_id=b and x.status='closed' and dt between x.start_date and x.end_date) then raise exception 'Accounting period is closed'; end if;
  if original_type in ('invoice','purchase') then
   perform app_private.financial_require_settlement_date(b,doc.party_type,doc.party_id,dt);
   if exists(select 1 from app_private.financial_live_allocations a where a.business_id=b and a.document_id=target_id) then raise exception 'Only unpaid documents can be cancelled; reverse payments first'; end if;
   if exists(select 1 from public.financial_documents d where d.business_id=b and d.original_id=target_id) then raise exception 'Documents with returns cannot be cancelled'; end if;
   for movement in select * from public.stock_movements m where m.business_id=b and m.operation_id=source.operation_id order by m.catalog_item_id,m.warehouse_id loop
    if exists(select 1 from public.stock_movements m where m.business_id=b and m.catalog_item_id=movement.catalog_item_id and m.warehouse_id=movement.warehouse_id
     and m.operation_id<>source.operation_id and (movement.lifecycle_order is null or m.lifecycle_order>movement.lifecycle_order or m.lifecycle_order is null)) then raise exception 'Later or historically unordered stock activity prevents cancellation'; end if;
   end loop;
  elsif original_type='payment' then
   if payment.id is null then select * into payment from public.payments x where x.business_id=b and x.operation_id=source.operation_id; end if;
   if payment.kind not in ('receipt','supplier_payment','advance_application','refund','opening_settlement') or exists(select 1 from public.customers c where c.business_id=b and c.id=payment.party_id and c.is_walk_in) then raise exception 'Unsupported payment reversal source'; end if;
   if exists(select 1 from public.journal_entries e join public.journal_lines l on l.business_id=e.business_id and l.journal_entry_id=e.id
    where e.business_id=b and e.id<>source.id and l.party_type=payment.party_type and l.party_id=payment.party_id
    and (source.lifecycle_order is null or e.lifecycle_order>source.lifecycle_order or e.lifecycle_order is null)) then raise exception 'Later or historically unordered party activity prevents payment reversal'; end if;
   if exists(select 1 from public.payment_allocations a join public.financial_documents d on d.business_id=a.business_id and d.original_id=a.document_id
    where a.business_id=b and a.payment_id=payment.id) then raise exception 'Return on allocated document prevents reversal'; end if;
  end if;
  -- Check the complete original cash/advance reduction, preserving every later daily balance.
  for line in select l.financial_account_id,sum(l.debit_minor::numeric-l.credit_minor) amount from public.journal_lines l
   where l.business_id=b and l.journal_entry_id=source.id and l.account_key='cash' group by l.financial_account_id loop
   if line.amount>0 then perform app_private.financial_account_available(b,line.financial_account_id,dt,app_private.financial_safe(line.amount)); end if;
  end loop;
  for line in select l.account_key,l.party_id,sum((l.debit_minor::numeric-l.credit_minor)*case when l.account_key='customer_advances' then -1 else 1 end) amount
   from public.journal_lines l where l.business_id=b and l.journal_entry_id=source.id and l.account_key in ('customer_advances','supplier_advances') group by l.account_key,l.party_id loop
   if line.amount>0 then perform app_private.financial_available_v1(b,line.account_key,line.party_id,dt,app_private.financial_safe(line.amount),line.account_key='customer_advances'); end if;
  end loop;
  insert into public.operations(business_id,id,command,payload,actor_user_id) values(b,op,cmd,p,actor);
  insert into public.journal_entries(business_id,operation_id,transaction_date,source_type,actor_user_id,reversal_of_id)
   values(b,op,dt,'correct',actor,source.id) returning id into j;
  insert into public.journal_lines(business_id,journal_entry_id,account_key,debit_minor,credit_minor,party_type,party_id,financial_account_id)
   select b,j,l.account_key,l.credit_minor,l.debit_minor,l.party_type,l.party_id,l.financial_account_id from public.journal_lines l where l.business_id=b and l.journal_entry_id=source.id;
  if original_type in ('invoice','purchase') then
   for movement in select * from public.stock_movements m where m.business_id=b and m.operation_id=source.operation_id order by m.catalog_item_id,m.warehouse_id loop
    perform app_private.financial_stock(b,op,movement.catalog_item_id,movement.warehouse_id,dt,-movement.quantity_delta_milli,-movement.value_delta_minor);
   end loop;
  end if;
  update public.journal_entries set state='posted' where id=j;
  insert into public.financial_corrections(id,business_id,operation_id,original_type,original_id,original_journal_id,reversal_journal_id,reason,actor_user_id)
   values(entity,b,op,original_type,target_id,source.id,j,btrim(p->>'reason'),actor);
  r:=jsonb_build_object('id',entity,'operation_id',op,'command',cmd,'journal_id',j,'original_type',original_type,'original_id',target_id,'original_journal_id',source.id);
 else
  perform app_private.financial_keys(p,case when cmd in ('draft_save','quotation_save') then array['draft_id','expected_version','kind','document','valid_until'] else array['draft_id','expected_version','transaction_date'] end);
  if p ? 'draft_id' then
   select * into draft from public.financial_drafts d where d.business_id=b and d.id=(p->>'draft_id')::uuid;
   if draft.id is null then raise exception 'Draft unavailable'; end if;
   expected:=app_private.financial_int(p,'expected_version',1);
   if draft.version<>expected then raise exception 'Stale draft version' using errcode='40001'; end if;
   if draft.state<>'draft' then raise exception 'Draft already completed'; end if;
   draft_kind:=draft.kind; entity:=draft.id;
  else
   if cmd not in ('draft_save','quotation_save') or p ? 'expected_version' then raise exception 'Draft ID required for transition'; end if;
   draft_kind:=case when cmd='quotation_save' then 'quotation' else p->>'kind' end;
  end if;
  if draft_kind is null or draft_kind not in ('invoice','purchase','quotation') then raise exception 'Valid draft kind required'; end if;
  if cmd<>'draft_discard' and (cmd in ('quotation_save','quotation_convert'))<>(draft_kind='quotation') then raise exception 'Draft command/kind mismatch'; end if;
  if p ? 'kind' and p->>'kind' is distinct from draft_kind then raise exception 'Draft kind is immutable'; end if;
  access_cmd:=case when draft_kind='purchase' then 'purchase' else 'invoice' end;
  perform app_private.require_command_access(b,access_cmd);
  insert into public.operations(business_id,id,command,payload,actor_user_id) values(b,op,cmd,p,actor);
  if cmd in ('draft_save','quotation_save') then
   posting_payload:=p->'document';
   perform app_private.financial_keys(posting_payload,array['transaction_date','party_id','warehouse_id','items','document_discount_minor','invoice_discount_minor','shipping_minor','charges_minor','shipping','additional_charges']);
   if coalesce(posting_payload->>'transaction_date','')!~'^\d{4}-\d{2}-\d{2}$' then raise exception 'ISO transaction_date required'; end if;
   dt:=(posting_payload->>'transaction_date')::date;
   perform app_private.require_active_command_masters(b,access_cmd,posting_payload);
   if exists(select 1 from public.customers c where c.business_id=b and c.id=(posting_payload->>'party_id')::uuid and c.is_walk_in) then raise exception 'Walk-in drafts unsupported'; end if;
   for item in select value from jsonb_array_elements(posting_payload->'items') loop
    if access_cmd='invoice' and not(item ? 'tax_rate_bps') then
     select c.tax_rate_bps into rate from public.catalog_items c where c.business_id=b and c.id=(item->>'catalog_item_id')::uuid;
     item:=item||jsonb_build_object('tax_rate_bps',rate);
    end if;
    if draft_kind='quotation' and coalesce((item->>'tax_inclusive')::boolean,false) then raise exception 'Quotation entry supports tax-exclusive prices'; end if;
    if access_cmd='purchase' and not exists(select 1 from public.catalog_items c where c.business_id=b and c.id=(item->>'catalog_item_id')::uuid and c.kind='product') then raise exception 'Purchase requires products'; end if;
    enriched:=enriched||jsonb_build_array(item);
   end loop;
   posting_payload:=posting_payload||jsonb_build_object('items',enriched);
   priced:=app_private.financial_price_document(posting_payload);
   if draft_kind='quotation' then
    if coalesce(p->>'valid_until','')!~'^\d{4}-\d{2}-\d{2}$' then raise exception 'ISO valid_until required'; end if;
    valid_date:=(p->>'valid_until')::date;
    if valid_date<dt then raise exception 'Quotation expiry precedes date'; end if;
   elsif p ? 'valid_until' then raise exception 'Only quotations have expiry'; end if;
   snapshot:=jsonb_build_object('business',app_private.financial_master_snapshot('businesses',b,b),
    'party',app_private.financial_master_snapshot(case when access_cmd='invoice' then 'customers' else 'suppliers' end,b,(posting_payload->>'party_id')::uuid),
    'warehouse',app_private.financial_master_snapshot('warehouses',b,(posting_payload->>'warehouse_id')::uuid),
    'items',(select jsonb_agg(app_private.financial_master_snapshot('catalog_items',b,(x->>'catalog_item_id')::uuid)) from jsonb_array_elements(enriched) x));
   if draft.id is null then
    insert into public.financial_drafts(id,business_id,kind,payload,pricing_snapshot,master_snapshot,valid_until,created_by,document_number)
     values(entity,b,draft_kind,posting_payload,priced,snapshot,valid_date,actor,case when draft_kind='quotation' then app_private.financial_next_number(b,'quotation') end) returning * into draft;
   else
    update public.financial_drafts set payload=posting_payload,pricing_snapshot=priced,master_snapshot=snapshot,valid_until=valid_date,version=version+1,updated_at=clock_timestamp() where id=entity returning * into draft;
   end if;
   r:=jsonb_build_object('id',entity,'operation_id',op,'command',cmd,'version',draft.version,'number',draft.document_number,'total_minor',priced->'total_minor','journal_id',null);
  elsif cmd='draft_discard' then
   if p ? 'transaction_date' then raise exception 'Discard has no posting date'; end if;
   update public.financial_drafts set state='discarded',version=version+1,updated_at=clock_timestamp() where id=entity returning * into draft;
   r:=jsonb_build_object('id',entity,'operation_id',op,'command',cmd,'version',draft.version,'journal_id',null);
  else
   if coalesce(p->>'transaction_date','')!~'^\d{4}-\d{2}-\d{2}$' then raise exception 'ISO transaction_date required'; end if;
   dt:=(p->>'transaction_date')::date;
   if dt<(draft.payload->>'transaction_date')::date or (draft.kind='quotation' and dt>draft.valid_until) then raise exception 'Conversion date outside document validity'; end if;
   if (draft.master_snapshot#>>'{business,currency_code}') is distinct from
    (select x.currency_code from public.businesses x where x.id=b) then
    raise exception 'Draft currency differs from current business currency; revise the draft before posting';
   end if;
   child_op:=app_private.financial_derived_uuid(b,op,'draft.post');
   if child_op=op or exists(select 1 from public.operations o where o.business_id=b and o.id=child_op) then raise exception 'Draft child operation identifier collision'; end if;
   -- The existing child relation links the completion audit; broaden only its discriminator.
   insert into app_private.financial_command_children(business_id,parent_operation_id,child_operation_id,command) values(b,op,child_op,access_cmd);
   r:=public.post_command(b,child_op,access_cmd,draft.payload||jsonb_build_object('transaction_date',dt));
   if r->'total_minor' is distinct from draft.pricing_snapshot->'total_minor' then raise exception 'Draft snapshot no longer matches posted total'; end if;
   update public.financial_drafts set state='converted',posted_document_id=(r->>'id')::uuid,version=version+1,updated_at=clock_timestamp() where id=entity returning * into draft;
   r:=r||jsonb_build_object('operation_id',op,'command',cmd,'draft_id',entity,'version',draft.version,'child_operation_id',child_op);
  end if;
 end if;
 update public.operations o set result=r where o.business_id=b and o.id=op;
 select o.result into r from public.operations o where o.business_id=b and o.id=op;
 return r;
end $$;
alter table app_private.financial_command_children drop constraint financial_command_children_command_check;
alter table app_private.financial_command_children add constraint financial_command_children_command_check check(command in ('invoice','receipt','purchase'));

-- Reconstruct effective sources; original/reversal journals still both enter actual controls.
do $$ declare definition text; begin
 definition:=pg_get_functiondef('public.reconcile_business(uuid)'::regprocedure);
 definition:=replace(definition,'and l.party_id is not null)) into complex_parties;',
  'and l.party_id is not null) and not exists(select 1 from public.financial_corrections c where c.business_id=b and c.reversal_journal_id=e.id and c.original_journal_id=e.reversal_of_id)) into complex_parties;');
 definition:=replace(definition,'where d.business_id=b and d.state=''posted''',
  'where d.business_id=b and d.state=''posted'' and not exists(select 1 from public.financial_corrections c where c.business_id=b and c.original_id=d.id and c.original_type in (''invoice'',''purchase'',''expense''))');
 definition:=replace(definition,'select p.* from public.payments p join posted', 'select p.* from app_private.financial_live_payments p join posted');
 -- Historical allocation rows are checked only for effective payments, while their raw immutability remains.
 definition:=replace(definition,'from public.payment_allocations a', 'from app_private.financial_live_allocations a');
 execute definition;
end $$;

-- Add independent lifecycle relationship checks; do not convert unsupported base checks to success.
alter function public.reconcile_business(uuid) rename to reconcile_business_before_011;
alter function public.reconcile_business_before_011(uuid) set schema app_private;
revoke all on function app_private.reconcile_business_before_011(uuid) from public,anon,authenticated;
create function public.reconcile_business(p_business_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare b uuid:=p_business_id; result jsonb; failures jsonb; checks jsonb;
begin
 result:=app_private.reconcile_business_before_011(b);
 with corrections as materialized (select * from public.financial_corrections where business_id=b), issues as (
  select 'lifecycle_correction_reference' code,jsonb_build_object('correction_id',c.id) detail
  from corrections c
  left join public.journal_entries original on original.business_id=b and original.id=c.original_journal_id
  left join public.journal_entries reversal on reversal.business_id=b and reversal.id=c.reversal_journal_id
  left join public.operations op on op.business_id=b and op.id=c.operation_id
  where original.state is distinct from 'posted' or reversal.state is distinct from 'posted'
   or reversal.reversal_of_id is distinct from original.id or reversal.operation_id is distinct from c.operation_id
   or op.command is distinct from 'correct' or op.result->>'id' is distinct from c.id::text
   or op.result->>'original_id' is distinct from c.original_id::text or op.result->>'original_type' is distinct from c.original_type
   or c.actor_user_id is distinct from op.actor_user_id
   or (c.original_type in ('invoice','purchase','expense') and not exists(select 1 from public.financial_documents d
    where d.business_id=b and d.id=c.original_id and d.kind=c.original_type and d.operation_id=original.operation_id))
   or (c.original_type='payment' and not exists(select 1 from public.payments p where p.business_id=b and p.id=c.original_id and p.operation_id=original.operation_id))
   or (c.original_type in ('owner_contribution','owner_withdrawal') and (original.id<>c.original_id or original.source_type<>c.original_type))
  union all
  select 'lifecycle_correction_stock',jsonb_build_object('correction_id',c.id)
  from corrections c join public.journal_entries original on original.business_id=b and original.id=c.original_journal_id
  where c.original_type in ('invoice','purchase') and exists(
   select 1 from public.stock_movements m where m.business_id=b and m.operation_id in (original.operation_id,c.operation_id)
    group by m.catalog_item_id,m.warehouse_id having sum(m.quantity_delta_milli::numeric)<>0 or sum(m.value_delta_minor::numeric)<>0)
  union all
  select 'lifecycle_cancelled_allocations',jsonb_build_object('correction_id',c.id,'allocation_id',a.id)
  from corrections c join app_private.financial_live_allocations a on a.business_id=b and a.document_id=c.original_id
  where c.original_type in ('invoice','purchase')
  union all
  select 'lifecycle_draft_link',jsonb_build_object('draft_id',d.id)
  from public.financial_drafts d where d.business_id=b and d.state='converted' and not exists(
   select 1 from public.financial_documents posted join public.journal_entries j on j.business_id=b and j.operation_id=posted.operation_id and j.state='posted'
   where posted.business_id=b and posted.id=d.posted_document_id
    and posted.kind=case when d.kind='purchase' then 'purchase' else 'invoice' end
    and to_jsonb(posted.total_minor)=d.pricing_snapshot->'total_minor')
 ), codes as (select unnest(array['lifecycle_correction_reference','lifecycle_correction_stock','lifecycle_cancelled_allocations','lifecycle_draft_link']) code)
 select coalesce((select jsonb_agg(jsonb_build_object('check',code,'detail',detail) order by code,detail::text) from issues),'[]'::jsonb),
  (select jsonb_agg(jsonb_build_object('check',c.code,'status',case when exists(select 1 from issues i where i.code=c.code) then 'failed' else 'passed' end,
   'issue_count',(select count(*)::text from issues i where i.code=c.code)) order by c.code) from codes c)
 into failures,checks;
 return result||jsonb_build_object('checks',(result->'checks')||checks,'issues',(result->'issues')||failures,
  'status',case when jsonb_array_length(failures)>0 then 'failed' else result->>'status' end,
  'ok',(result->>'ok')::boolean and jsonb_array_length(failures)=0);
end $$;
revoke all on function public.reconcile_business(uuid) from public,anon,authenticated;
grant execute on function public.reconcile_business(uuid) to authenticated;

revoke all on function public.post_command(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.post_command(uuid,uuid,text,jsonb) to authenticated;
do $$ declare f record; begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app_private' and p.proname like 'financial_%' loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);
 end loop;
end $$;
commit;
