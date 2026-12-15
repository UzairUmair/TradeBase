-- Phase 3B: account-scoped money, transfers, stock commands and supplier credits.
-- Requires 004's lifecycle boundary. No historical engine migration is rewritten.
begin;

alter table public.financial_accounts drop constraint financial_accounts_business_id_ledger_key_key;
alter table public.financial_accounts add column account_type text not null default 'cash'
 check(account_type in ('cash','bank','wallet'));
alter table public.journal_lines add column financial_account_id uuid,
 add constraint journal_financial_account_scope foreign key(business_id,financial_account_id)
 references public.financial_accounts(business_id,id);
-- 002 permitted exactly one cash account per business. Attribute those historical
-- lines once, under the migration lock; runtime immutability remains in force.
lock table public.journal_lines in access exclusive mode;
alter table public.journal_lines disable trigger journal_line_guard;
update public.journal_lines l set financial_account_id=a.id
 from public.financial_accounts a where a.business_id=l.business_id and l.account_key='cash';
alter table public.journal_lines enable trigger journal_line_guard;
alter table public.journal_lines add constraint journal_financial_account_required
 check((account_key='cash')=(financial_account_id is not null));
create index financial_account_history on public.journal_lines(business_id,financial_account_id,journal_entry_id)
 where financial_account_id is not null;
alter table public.ledger_accounts drop constraint ledger_accounts_key_check;
alter table public.ledger_accounts add constraint ledger_accounts_key_check check(key in
 ('cash','inventory','accounts_receivable','accounts_payable','customer_advances','supplier_advances','owner_equity','sales_revenue','service_revenue','sales_returns','sales_tax_payable','cost_of_goods_sold','expense','inventory_losses','other_income'));
alter table public.financial_documents drop constraint financial_documents_kind_check;
alter table public.financial_documents add constraint financial_documents_kind_check
 check(kind in ('invoice','purchase','opening','sales_return','expense','purchase_return'));

-- Nullable pricing snapshots distinguish pre-expansion history from newly priced
-- documents. Existing totals are never recomputed during upgrade.
alter table public.financial_documents add column gross_minor bigint,
 add column item_discount_minor bigint, add column document_discount_minor bigint,
 add column subtotal_minor bigint, add column tax_minor bigint,
 add column shipping_minor bigint, add column charges_minor bigint, add column charge_tax_minor bigint;
alter table public.financial_document_items add column gross_minor bigint,
 add column item_discount_minor bigint, add column document_discount_minor bigint,
 add column tax_rate_bps bigint, add column tax_inclusive boolean,
 add column landed_charges_minor bigint;
-- Historical rows deliberately keep unknown snapshots and null numbers. Current
-- master values cannot establish what an old printed document originally said.
alter table public.financial_documents add column document_number text,
 add column business_snapshot jsonb, add column party_snapshot jsonb, add column warehouse_snapshot jsonb,
 add column snapshot_status text not null default 'unknown' check(snapshot_status in ('unknown','captured','inherited')),
 add column captured_at timestamptz, add unique(business_id,document_number);
alter table public.financial_document_items add column catalog_snapshot jsonb,
 add column snapshot_status text not null default 'unknown' check(snapshot_status in ('unknown','captured','inherited'));
alter table public.payments add column document_number text,
 add column business_snapshot jsonb, add column party_snapshot jsonb, add column financial_account_snapshot jsonb,
 add column snapshot_status text not null default 'unknown' check(snapshot_status in ('unknown','captured')),
 add unique(business_id,document_number);
alter table public.journal_entries add column entry_number text, add column business_snapshot jsonb,
 add column snapshot_status text not null default 'unknown' check(snapshot_status in ('unknown','captured')),
 add unique(business_id,entry_number);
create table app_private.financial_document_sequences (
 business_id uuid not null references public.businesses(id), document_type text not null,
 next_number bigint not null default 1 check(next_number between 1 and 9007199254740991),
 primary key(business_id,document_type)
);
revoke all on app_private.financial_document_sequences from public,anon,authenticated;
create table public.financial_audit (
 id uuid primary key default gen_random_uuid(), business_id uuid not null, operation_id uuid not null,
 parent_operation_id uuid, actor_user_id uuid not null, command text not null,
 entity_id uuid, document_number text, result_snapshot jsonb not null,
 created_at timestamptz not null default clock_timestamp(), unique(business_id,operation_id),
 foreign key(business_id,operation_id) references public.operations(business_id,id),
 foreign key(business_id,parent_operation_id) references public.operations(business_id,id)
);
alter table public.financial_audit enable row level security;
revoke all on public.financial_audit from public,anon,authenticated;
grant select on public.financial_audit to authenticated;
create policy financial_member_read on public.financial_audit for select to authenticated
 using(app_private.can_read_financial(business_id));
create trigger financial_history_immutable before update or delete on public.financial_audit
 for each row execute function app_private.financial_immutable();

create function app_private.financial_next_number(b uuid,kind text) returns text
 language plpgsql set search_path=pg_catalog as $$
declare prefix text; preference text; n bigint;
begin
 perform 1 from public.businesses where id=b for update;
 prefix:=case kind when 'invoice' then 'INV' when 'purchase' then 'PUR' when 'sales_return' then 'SRN'
  when 'purchase_return' then 'PRN' when 'opening' then 'OPN' when 'expense' then 'EXP'
  when 'receipt' then 'REC' when 'supplier_payment' then 'PAY' when 'refund' then 'REF'
  when 'advance_application' then 'ADV' when 'opening_settlement' then 'SET' when 'journal' then 'JRN'
  when 'stock' then 'STK' when 'transfer' then 'TRF' when 'transfer_reverse' then 'TRV' end;
 if prefix is null then raise exception 'Unsupported document numbering type'; end if;
 -- 006 is optional at 005 installation time. Read its validated preference only
 -- at runtime; changing a prefix never resets this business/type counter.
 if kind='invoice' and to_regclass('public.business_settings') is not null then
  execute 'select value_json->>''prefix'' from public.business_settings where business_id=$1 and key=''invoice_preferences'''
   into preference using b;
  if preference is not null then
   if preference!~'^[A-Z0-9-]{1,12}$' then raise exception 'Invalid invoice prefix'; end if;
   prefix:=preference;
  end if;
 end if;
 insert into app_private.financial_document_sequences(business_id,document_type) values(b,kind) on conflict do nothing;
 select next_number into n from app_private.financial_document_sequences where business_id=b and document_type=kind for update;
 if n>=9007199254740991 then raise exception 'Document numbering exhausted'; end if;
 update app_private.financial_document_sequences set next_number=n+1 where business_id=b and document_type=kind;
 return prefix||'-'||lpad(n::text,greatest(6,length(n::text)),'0');
end $$;

create function app_private.financial_master_snapshot(kind text,b uuid,entity uuid) returns jsonb
 language plpgsql set search_path=pg_catalog as $$
declare r jsonb; unit_snapshot jsonb; profile jsonb; preferences jsonb;
begin
 if entity is null then return null; end if;
 if kind not in ('businesses','customers','suppliers','warehouses','catalog_items','financial_accounts','units') then raise exception 'Unsupported snapshot master'; end if;
 if to_regclass('public.'||kind) is null then return null; end if;
 if kind='businesses' then select to_jsonb(x) into r from public.businesses x where x.id=b and x.id=entity;
 else execute format('select to_jsonb(x) from public.%I x where x.business_id=$1 and x.id=$2',kind) into r using b,entity; end if;
 if r is null then return null; end if;
 if kind='businesses' and to_regclass('public.business_settings') is not null then
  execute 'select value_json from public.business_settings where business_id=$1 and key=''business_profile''' into profile using b;
  execute 'select value_json from public.business_settings where business_id=$1 and key=''invoice_preferences''' into preferences using b;
 end if;
 if kind='catalog_items' then
  unit_snapshot:=app_private.financial_master_snapshot('units',b,(r->>'unit_id')::uuid);
  return jsonb_build_object('id',r->'id','name',r->'name','sku',r->'sku','kind',r->'kind',
   'tax_rate_bps',r->'tax_rate_bps','tracks_inventory',r->'tracks_inventory','unit_id',r->'unit_id','unit',unit_snapshot);
 end if;
 return jsonb_build_object('id',r->'id','name',r->'name','code',r->'code','currency_code',r->'currency_code',
  'address',r->'address','city',r->'city','contact_person',r->'contact_person','phone',r->'phone','email',r->'email',
  'tax_id',r->'tax_id','account_type',r->'account_type','short_name',r->'short_name')
  ||case when kind='businesses' then jsonb_build_object('profile',profile,'invoice_preferences',preferences) else '{}'::jsonb end;
end $$;

create function app_private.financial_capture_history() returns trigger
 language plpgsql set search_path=pg_catalog as $$
declare original_doc public.financial_documents%rowtype; original_item public.financial_document_items%rowtype;
begin
 if tg_table_name='financial_documents' then
  new.document_number:=app_private.financial_next_number(new.business_id,new.kind);
  new.captured_at:=clock_timestamp();
  if new.original_id is not null then
   select * into original_doc from public.financial_documents where business_id=new.business_id and id=new.original_id;
   new.business_snapshot:=original_doc.business_snapshot; new.party_snapshot:=original_doc.party_snapshot; new.warehouse_snapshot:=original_doc.warehouse_snapshot;
   new.snapshot_status:=case when original_doc.snapshot_status='unknown' then 'unknown' else 'inherited' end;
  else
   new.business_snapshot:=app_private.financial_master_snapshot('businesses',new.business_id,new.business_id);
   new.party_snapshot:=app_private.financial_master_snapshot(case new.party_type when 'customer' then 'customers' else 'suppliers' end,new.business_id,new.party_id);
   new.warehouse_snapshot:=app_private.financial_master_snapshot('warehouses',new.business_id,new.warehouse_id);
   new.snapshot_status:='captured';
  end if;
 elsif tg_table_name='financial_document_items' then
  if new.original_item_id is not null then
   select * into original_item from public.financial_document_items where business_id=new.business_id and id=new.original_item_id;
   new.catalog_snapshot:=original_item.catalog_snapshot;
   new.tax_rate_bps:=original_item.tax_rate_bps; new.tax_inclusive:=original_item.tax_inclusive;
   new.snapshot_status:=case when original_item.snapshot_status='unknown' then 'unknown' else 'inherited' end;
  else
   new.catalog_snapshot:=app_private.financial_master_snapshot('catalog_items',new.business_id,new.catalog_item_id);
   new.snapshot_status:='captured';
  end if;
 elsif tg_table_name='payments' then
  new.document_number:=app_private.financial_next_number(new.business_id,new.kind);
  new.business_snapshot:=app_private.financial_master_snapshot('businesses',new.business_id,new.business_id);
  new.party_snapshot:=app_private.financial_master_snapshot(case new.party_type when 'customer' then 'customers' else 'suppliers' end,new.business_id,new.party_id);
  new.financial_account_snapshot:=app_private.financial_master_snapshot('financial_accounts',new.business_id,new.financial_account_id);
  new.snapshot_status:='captured';
 else
  new.entry_number:=app_private.financial_next_number(new.business_id,'journal');
  new.business_snapshot:=app_private.financial_master_snapshot('businesses',new.business_id,new.business_id);
  new.snapshot_status:='captured';
 end if;
 return new;
end $$;
create trigger financial_capture_history before insert on public.financial_documents for each row execute function app_private.financial_capture_history();
create trigger financial_capture_history before insert on public.financial_document_items for each row execute function app_private.financial_capture_history();
create trigger financial_capture_history before insert on public.payments for each row execute function app_private.financial_capture_history();
create trigger financial_capture_history before insert on public.journal_entries for each row execute function app_private.financial_capture_history();
create function app_private.financial_document_history_guard() returns trigger
 language plpgsql set search_path=pg_catalog as $$
begin
 if tg_op='DELETE' then raise exception 'Financial document history is immutable'; end if;
 if (to_jsonb(new)-'total_minor'-'state') is distinct from (to_jsonb(old)-'total_minor'-'state') then raise exception 'Document number and snapshots are immutable'; end if;
 if exists(select 1 from public.operations where business_id=old.business_id and id=old.operation_id and result is not null) then raise exception 'Completed financial document is immutable'; end if;
 return new;
end $$;
create trigger financial_document_history_guard before update or delete on public.financial_documents
 for each row execute function app_private.financial_document_history_guard();
alter table public.customers add column is_walk_in boolean not null default false;
create table app_private.financial_walk_in_customers (
 business_id uuid primary key references public.businesses(id), customer_id uuid not null unique,
 foreign key(business_id,customer_id) references public.customers(business_id,id) deferrable initially deferred
);
create table app_private.financial_command_children (
 business_id uuid not null, parent_operation_id uuid not null, child_operation_id uuid not null,
 command text not null check(command in ('invoice','receipt')),
 primary key(business_id,child_operation_id), unique(business_id,parent_operation_id,command),
 foreign key(business_id,parent_operation_id) references public.operations(business_id,id)
);
revoke all on app_private.financial_walk_in_customers,app_private.financial_command_children from public,anon,authenticated;

create function app_private.financial_derived_uuid(b uuid,op uuid,label text) returns uuid
 language sql immutable set search_path=pg_catalog as $$
 select md5('tradebase.financial.v1:'||b::text||':'||op::text||':'||label)::uuid
$$;
create function app_private.financial_walk_in_guard() returns trigger
 language plpgsql security definer set search_path=pg_catalog as $$
begin
 if tg_op='DELETE' then
  if old.is_walk_in then raise exception 'Walk-in customer is server controlled'; end if;
  return old;
 end if;
 if (tg_op='UPDATE' and old.is_walk_in) or
  (new.is_walk_in and not exists(select 1 from app_private.financial_walk_in_customers w where w.business_id=new.business_id and w.customer_id=new.id)) then
  raise exception 'Walk-in customer is server controlled';
 end if;
 return new;
end $$;
create trigger financial_walk_in_guard before insert or update or delete on public.customers
 for each row execute function app_private.financial_walk_in_guard();

create function app_private.financial_safe(n numeric) returns bigint
 language plpgsql immutable set search_path=pg_catalog as $$
begin
 if n is null or n<>trunc(n) or abs(n)>9007199254740991 then raise exception 'Amount exceeds safe integer range'; end if;
 return n::bigint;
end $$;

-- Exact largest-remainder allocation. UUID text is the stable tie breaker, as
-- catalog item IDs are in the local calculator. Charges may exceed line value;
-- the caller separately caps document discounts to their eligible value.
create function app_private.financial_allocate(n bigint,parts jsonb) returns jsonb
 language plpgsql immutable set search_path=pg_catalog as $$
declare denominator numeric; allocated numeric; result jsonb;
begin
 if n<0 or n>9007199254740991 or jsonb_typeof(parts) is distinct from 'array' then raise exception 'Invalid allocation'; end if;
 if exists(select 1 from jsonb_array_elements(parts) p where p->>'id' is null or jsonb_typeof(p->'weight') is distinct from 'number'
  or (p->>'weight')::numeric<0 or (p->>'weight')::numeric<>trunc((p->>'weight')::numeric) or (p->>'weight')::numeric>9007199254740991)
  or (select count(*)<>count(distinct p->>'id') from jsonb_array_elements(parts) p) then raise exception 'Invalid allocation weights'; end if;
 select coalesce(sum((p->>'weight')::numeric),0) into denominator from jsonb_array_elements(parts) p;
 if denominator=0 then
  if n<>0 then raise exception 'No eligible value for allocation'; end if;
  select coalesce(jsonb_object_agg(p->>'id',0),'{}') into result from jsonb_array_elements(parts) p;
  return result;
 end if;
 select coalesce(sum(div(n::numeric*(p->>'weight')::numeric,denominator)),0) into allocated from jsonb_array_elements(parts) p;
 with rows as (
  select p->>'id' id,div(n::numeric*(p->>'weight')::numeric,denominator) amount,
   row_number() over(order by mod(n::numeric*(p->>'weight')::numeric,denominator) desc,(p->>'id') collate "C") rank
  from jsonb_array_elements(parts) p
 ) select coalesce(jsonb_object_agg(id,amount+case when rank<=n-allocated then 1 else 0 end),'{}') into result from rows;
 return result;
end $$;

create function app_private.financial_charge(p jsonb) returns jsonb
 language plpgsql immutable set search_path=pg_catalog as $$
declare amount bigint; rate bigint; tax bigint; inclusive boolean:=false;
begin
 perform app_private.financial_keys(p,array['amount_minor','tax_rate_bps','tax_inclusive']);
 amount:=app_private.financial_int(p,'amount_minor');
 rate:=app_private.financial_int(jsonb_build_object('n',coalesce(p->'tax_rate_bps','0')),'n');
 if rate>10000 then raise exception 'Invalid charge tax rate'; end if;
 if p ? 'tax_inclusive' then
  if jsonb_typeof(p->'tax_inclusive') is distinct from 'boolean' then raise exception 'Boolean tax_inclusive required'; end if;
  inclusive:=(p->>'tax_inclusive')::boolean;
 end if;
 tax:=app_private.financial_safe(round(amount::numeric*rate/case when inclusive then 10000+rate else 10000 end));
 return jsonb_build_object('total_minor',app_private.financial_safe(amount::numeric+case when inclusive then 0 else tax end),'tax_minor',tax);
end $$;

-- Shared invoice/purchase calculation follows domain/money.calculateInvoice:
-- round gross, apply fixed/percentage item discount, allocate document discount
-- by largest remainder, then calculate each inclusive/exclusive tax exactly once.
create function app_private.financial_price_document(p jsonb) returns jsonb
 language plpgsql immutable set search_path=pg_catalog as $$
declare
 line jsonb; d jsonb; charge jsonb; priced jsonb:='[]'; final_lines jsonb:='[]'; weights jsonb:='[]'; allocation jsonb;
 q bigint; price bigint; gross bigint; discount bigint; rate bigint; eligible bigint; part bigint; taxable bigint; tax bigint; line_total bigint;
 document_discount bigint; eligible_total bigint:=0; gross_total bigint:=0; item_discount_total bigint:=0;
 subtotal bigint:=0; tax_total bigint:=0; total bigint:=0; shipping bigint:=0; charges bigint:=0; charge_tax bigint:=0;
 inclusive boolean;
begin
 if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items')=0 then raise exception 'Items required'; end if;
 if (select count(*)<>count(distinct (x->>'catalog_item_id')::uuid) from jsonb_array_elements(p->'items') x) then raise exception 'Combine duplicate catalog items'; end if;
 for line in select value from jsonb_array_elements(p->'items') order by (value->>'catalog_item_id')::uuid loop
  perform app_private.financial_keys(line,array['catalog_item_id','quantity_milli','unit_price_minor','discount_minor','discount_bps','discount','tax_rate_bps','tax_inclusive']);
  if line->>'catalog_item_id' is null then raise exception 'Catalog item required'; end if;
  q:=app_private.financial_int(line,'quantity_milli',1); price:=app_private.financial_int(line,'unit_price_minor');
  gross:=app_private.financial_safe(round(price::numeric*q/1000));
  if (line ? 'discount_minor')::integer+(line ? 'discount_bps')::integer+(line ? 'discount')::integer>1 then raise exception 'Choose one line discount representation'; end if;
  discount:=0;
  if line ? 'discount_minor' then discount:=app_private.financial_int(line,'discount_minor');
  elsif line ? 'discount_bps' then
   rate:=app_private.financial_int(line,'discount_bps');
   if rate>10000 then raise exception 'Invalid discount percentage'; end if;
   discount:=app_private.financial_safe(round(gross::numeric*rate/10000));
  elsif line ? 'discount' then
   d:=line->'discount'; perform app_private.financial_keys(d,array['kind','value']);
   rate:=app_private.financial_int(d,'value');
   if d->>'kind'='fixed' then discount:=rate;
   elsif d->>'kind'='percentage' and rate<=10000 then discount:=app_private.financial_safe(round(gross::numeric*rate/10000));
   else raise exception 'Invalid line discount'; end if;
  end if;
  if discount>gross then raise exception 'Discount exceeds line value'; end if;
  rate:=app_private.financial_int(jsonb_build_object('n',coalesce(line->'tax_rate_bps','0')),'n');
  if rate>10000 then raise exception 'Invalid tax rate'; end if;
  inclusive:=false;
  if line ? 'tax_inclusive' then
   if jsonb_typeof(line->'tax_inclusive') is distinct from 'boolean' then raise exception 'Boolean tax_inclusive required'; end if;
   inclusive:=(line->>'tax_inclusive')::boolean;
  end if;
  eligible:=gross-discount;
  weights:=weights||jsonb_build_array(jsonb_build_object('id',((line->>'catalog_item_id')::uuid)::text,'weight',eligible));
  priced:=priced||jsonb_build_array(jsonb_build_object('catalog_item_id',((line->>'catalog_item_id')::uuid)::text,'quantity_milli',q,'unit_price_minor',price,'gross_minor',gross,'item_discount_minor',discount,'tax_rate_bps',rate,'tax_inclusive',inclusive));
  eligible_total:=app_private.financial_safe(eligible_total::numeric+eligible);
  gross_total:=app_private.financial_safe(gross_total::numeric+gross);
  item_discount_total:=app_private.financial_safe(item_discount_total::numeric+discount);
 end loop;
 if p ? 'document_discount_minor' and p ? 'invoice_discount_minor' then raise exception 'Choose one document discount field'; end if;
 document_discount:=app_private.financial_int(jsonb_build_object('n',coalesce(p->'document_discount_minor',p->'invoice_discount_minor','0')),'n');
 if document_discount>eligible_total then raise exception 'Document discount exceeds eligible value'; end if;
 allocation:=app_private.financial_allocate(document_discount,weights);
 for line in select value from jsonb_array_elements(priced) loop
  part:=(allocation->>(line->>'catalog_item_id'))::bigint;
  eligible:=(line->>'gross_minor')::bigint-(line->>'item_discount_minor')::bigint-part;
  rate:=(line->>'tax_rate_bps')::bigint; inclusive:=(line->>'tax_inclusive')::boolean;
  tax:=app_private.financial_safe(round(eligible::numeric*rate/case when inclusive then 10000+rate else 10000 end));
  taxable:=eligible-case when inclusive then tax else 0 end;
  line_total:=app_private.financial_safe(taxable::numeric+tax);
  final_lines:=final_lines||jsonb_build_array(line||jsonb_build_object('document_discount_minor',part,'subtotal_minor',taxable,'tax_minor',tax,'total_minor',line_total));
  subtotal:=app_private.financial_safe(subtotal::numeric+taxable); tax_total:=app_private.financial_safe(tax_total::numeric+tax);
  total:=app_private.financial_safe(total::numeric+line_total);
 end loop;
 if p ? 'shipping' and p ? 'shipping_minor' then raise exception 'Choose one shipping representation'; end if;
 charge:=app_private.financial_charge(coalesce(p->'shipping',jsonb_build_object('amount_minor',coalesce(p->'shipping_minor','0'))));
 shipping:=(charge->>'total_minor')::bigint; charge_tax:=(charge->>'tax_minor')::bigint;
 if p ? 'additional_charges' and p ? 'charges_minor' then raise exception 'Choose one charges representation'; end if;
 if p ? 'additional_charges' and jsonb_typeof(p->'additional_charges') is distinct from 'array' then raise exception 'Additional charges must be an array'; end if;
 for d in select value from jsonb_array_elements(coalesce(p->'additional_charges',jsonb_build_array(jsonb_build_object('amount_minor',coalesce(p->'charges_minor','0'))))) loop
  charge:=app_private.financial_charge(d);
  charges:=app_private.financial_safe(charges::numeric+(charge->>'total_minor')::bigint);
  charge_tax:=app_private.financial_safe(charge_tax::numeric+(charge->>'tax_minor')::bigint);
 end loop;
 total:=app_private.financial_safe(total::numeric+shipping+charges);
 if total<=0 then raise exception 'Invalid document total'; end if;
 return jsonb_build_object('items',final_lines,'gross_minor',gross_total,'item_discount_minor',item_discount_total,'document_discount_minor',document_discount,
  'subtotal_minor',subtotal,'tax_minor',app_private.financial_safe(tax_total::numeric+charge_tax),'shipping_minor',shipping,'charges_minor',charges,'charge_tax_minor',charge_tax,'total_minor',total);
end $$;

create function app_private.financial_account_available(b uuid,a uuid,dt date,amount bigint)
 returns void language plpgsql set search_path=pg_catalog as $$
declare available numeric; lowest numeric;
begin
 if a is null or not exists(select 1 from public.financial_accounts where business_id=b and id=a) then raise exception 'Financial account unavailable'; end if;
 with daily as (
  select e.transaction_date,sum(l.debit_minor::numeric-l.credit_minor) delta
  from public.journal_lines l join public.journal_entries e on e.business_id=l.business_id and e.id=l.journal_entry_id
  where l.business_id=b and l.financial_account_id=a and e.state='posted' group by e.transaction_date
 ), running as (select transaction_date,sum(delta) over(order by transaction_date) balance from daily)
 select coalesce((select balance from running where transaction_date<=dt order by transaction_date desc limit 1),0),
 (select min(balance) from running where transaction_date>dt) into available,lowest;
 if available<amount or lowest<amount then raise exception 'Insufficient dated funds in financial account'; end if;
end $$;

-- Preserve the original movement ordering rule while applying the local engine's
-- safe-integer boundary to accumulated positions as well as individual inputs.
create or replace function app_private.financial_stock(b uuid,op uuid,item uuid,wh uuid,dt date,q bigint,v bigint)
 returns void language plpgsql set search_path=pg_catalog as $$
declare next_quantity bigint; next_value bigint;
begin
 if exists(select 1 from public.stock_movements where business_id=b and catalog_item_id=item and warehouse_id=wh and transaction_date>dt) then raise exception 'Stock cannot predate later movement'; end if;
 insert into public.stock_balances(business_id,catalog_item_id,warehouse_id) values(b,item,wh) on conflict do nothing;
 select app_private.financial_safe(quantity_milli::numeric+q),app_private.financial_safe(inventory_value_minor::numeric+v)
  into next_quantity,next_value from public.stock_balances where business_id=b and catalog_item_id=item and warehouse_id=wh for update;
 update public.stock_balances set quantity_milli=next_quantity,inventory_value_minor=next_value where business_id=b and catalog_item_id=item and warehouse_id=wh;
 insert into public.stock_movements(business_id,operation_id,catalog_item_id,warehouse_id,transaction_date,quantity_delta_milli,value_delta_minor)
  values(b,op,item,wh,dt,q,v);
end $$;

-- Resolve from the immutable operation, never a caller-controlled session setting.
create function app_private.financial_resolve_account() returns trigger language plpgsql set search_path=pg_catalog as $$
declare p jsonb; original uuid;
begin
 if new.account_key<>'cash' then return new; end if;
 select o.payload,e.reversal_of_id into p,original from public.journal_entries e
 join public.operations o on o.business_id=e.business_id and o.id=e.operation_id
 where e.business_id=new.business_id and e.id=new.journal_entry_id;
 if new.financial_account_id is null then
  if original is not null then
   select l.financial_account_id into new.financial_account_id from public.journal_lines l
    where l.business_id=new.business_id and l.journal_entry_id=original and l.account_key='cash' limit 1;
  else new.financial_account_id:=(p->>'financial_account_id')::uuid; end if;
 end if;
 if new.financial_account_id is null then raise exception 'Financial account attribution required'; end if;
 return new;
end $$;
create trigger journal_account_resolve before insert on public.journal_lines
 for each row execute function app_private.financial_resolve_account();

-- Keep the existing dated advance logic intact, specialize only cash availability.
alter function app_private.financial_available(uuid,text,uuid,date,bigint,boolean) rename to financial_available_v1;
create function app_private.financial_available(b uuid,k text,pid uuid,dt date,amount bigint,credit_normal boolean default false)
 returns void language plpgsql set search_path=pg_catalog as $$
declare a uuid; p jsonb;
begin
 if k<>'cash' then perform app_private.financial_available_v1(b,k,pid,dt,amount,credit_normal); return; end if;
 select o.payload into p from public.journal_entries e join public.operations o on o.business_id=e.business_id and o.id=e.operation_id
 where e.business_id=b and e.state='draft';
 if p ? 'financial_account_id' then a:=(p->>'financial_account_id')::uuid;
 elsif p ? 'journal_id' then
  select l.financial_account_id into a from public.journal_lines l where l.business_id=b and l.journal_entry_id=(p->>'journal_id')::uuid and l.account_key='cash' limit 1;
 end if;
 perform app_private.financial_account_available(b,a,dt,amount);
end $$;

-- Existing payment commands must count supplier credits in their allocation cap.
create function app_private.financial_allocation_credit_guard() returns trigger language plpgsql set search_path=pg_catalog as $$
declare doc public.financial_documents%rowtype; remaining numeric;
begin
 select * into doc from public.financial_documents where business_id=new.business_id and id=new.document_id;
 if doc.kind='purchase' then
  select doc.total_minor-coalesce((select sum(a.amount_minor) from public.payment_allocations a where a.business_id=new.business_id and a.document_id=doc.id),0)
   -coalesce((select sum(d.total_minor) from public.financial_documents d where d.business_id=new.business_id and d.kind='purchase_return' and d.original_id=doc.id),0) into remaining;
  if new.amount_minor>remaining then raise exception 'Allocation exceeds purchase balance after supplier credits'; end if;
 end if;
 return new;
end $$;
create trigger financial_allocation_credit_guard before insert on public.payment_allocations
 for each row execute function app_private.financial_allocation_credit_guard();

-- A versioned replacement only for the old purchase/invoice document branch;
-- payments, advances, returns, periods and corrections keep the existing engine.
create function app_private.financial_post_priced_document(b uuid,op uuid,cmd text,p jsonb) returns jsonb
 language plpgsql set search_path=pg_catalog as $$
declare
 priced jsonb; line jsonb; parts jsonb:='[]'; landed jsonb; ids jsonb:='[]'; pricing_payload jsonb:=p; enriched_items jsonb:='[]';
 entity uuid:=gen_random_uuid(); j uuid; item uuid; item_row uuid; party uuid; wh uuid; dt date; pt text; item_kind text;
 q bigint; amount bigint; total bigint; cost bigint:=0; line_cost bigint; landed_cost bigint; line_total bigint; default_rate bigint;
 pos public.stock_balances%rowtype;
begin
 perform app_private.financial_keys(p,array['transaction_date','party_id','warehouse_id','items','document_discount_minor','invoice_discount_minor','shipping_minor','charges_minor','shipping','additional_charges']);
 perform app_private.require_active_command_masters(b,cmd,p);
 party:=(p->>'party_id')::uuid; wh:=(p->>'warehouse_id')::uuid; dt:=(p->>'transaction_date')::date;
 pt:=case when cmd='invoice' then 'customer' else 'supplier' end;
 if party is null or (pt='customer' and not exists(select 1 from public.customers where business_id=b and id=party))
  or (pt='supplier' and not exists(select 1 from public.suppliers where business_id=b and id=party)) then raise exception 'Valid document party required'; end if;
 if cmd='invoice' and exists(select 1 from public.customers where business_id=b and id=party and is_walk_in)
  and not exists(select 1 from app_private.financial_command_children c join public.operations parent on parent.business_id=c.business_id and parent.id=c.parent_operation_id
   where c.business_id=b and c.child_operation_id=op and c.command='invoice' and parent.command='cash_sale' and parent.result is null) then
  raise exception 'Walk-in invoices require atomic cash_sale';
 end if;
 if cmd='invoice' then
  for line in select value from jsonb_array_elements(p->'items') loop
   if not(line ? 'tax_rate_bps') then
    select coalesce((to_jsonb(c)->>'tax_rate_bps')::bigint,0) into default_rate from public.catalog_items c where c.business_id=b and c.id=(line->>'catalog_item_id')::uuid;
    line:=line||jsonb_build_object('tax_rate_bps',default_rate);
   end if;
   enriched_items:=enriched_items||jsonb_build_array(line);
  end loop;
  pricing_payload:=p||jsonb_build_object('items',enriched_items);
 end if;
 priced:=app_private.financial_price_document(pricing_payload); total:=(priced->>'total_minor')::bigint;
 if cmd='purchase' then
  for line in select value from jsonb_array_elements(priced->'items') loop
   parts:=parts||jsonb_build_array(jsonb_build_object('id',line->>'catalog_item_id','weight',(line->>'total_minor')::bigint));
  end loop;
  landed:=app_private.financial_allocate(app_private.financial_safe((priced->>'shipping_minor')::numeric+(priced->>'charges_minor')::numeric),parts);
 end if;
 insert into public.financial_documents(id,business_id,operation_id,kind,party_type,party_id,warehouse_id,transaction_date,total_minor,
  gross_minor,item_discount_minor,document_discount_minor,subtotal_minor,tax_minor,shipping_minor,charges_minor,charge_tax_minor)
 values(entity,b,op,cmd,pt,party,wh,dt,total,(priced->>'gross_minor')::bigint,(priced->>'item_discount_minor')::bigint,
  (priced->>'document_discount_minor')::bigint,(priced->>'subtotal_minor')::bigint,(priced->>'tax_minor')::bigint,(priced->>'shipping_minor')::bigint,(priced->>'charges_minor')::bigint,(priced->>'charge_tax_minor')::bigint);
 insert into public.journal_entries(business_id,operation_id,transaction_date,source_type,actor_user_id)
  values(b,op,dt,cmd,auth.uid()) returning id into j;
 for line in select value from jsonb_array_elements(priced->'items') loop
  item:=(line->>'catalog_item_id')::uuid; q:=(line->>'quantity_milli')::bigint;
  select kind into item_kind from public.catalog_items where business_id=b and id=item;
  if item_kind is null or (cmd='purchase' and item_kind<>'product') then raise exception 'Catalog item unavailable for document'; end if;
  landed_cost:=case when cmd='purchase' then (landed->>(item::text))::bigint else 0 end;
  line_total:=app_private.financial_safe((line->>'total_minor')::numeric+landed_cost); line_cost:=0;
  if item_kind='product' then
   if cmd='purchase' then
    line_cost:=line_total;
    perform app_private.financial_stock(b,op,item,wh,dt,q,line_cost);
   else
    select * into pos from public.stock_balances where business_id=b and catalog_item_id=item and warehouse_id=wh for update;
    if coalesce(pos.quantity_milli,0)<q then raise exception 'Insufficient stock'; end if;
    line_cost:=case when q=pos.quantity_milli then pos.inventory_value_minor else app_private.financial_safe(round(pos.inventory_value_minor::numeric*q/pos.quantity_milli)) end;
    perform app_private.financial_stock(b,op,item,wh,dt,-q,-line_cost);
   end if;
  end if;
  cost:=app_private.financial_safe(cost::numeric+line_cost);
  insert into public.financial_document_items(business_id,document_id,catalog_item_id,quantity_milli,unit_price_minor,subtotal_minor,tax_minor,total_minor,cost_minor,
   gross_minor,item_discount_minor,document_discount_minor,tax_rate_bps,tax_inclusive,landed_charges_minor)
  values(b,entity,item,q,(line->>'unit_price_minor')::bigint,(line->>'subtotal_minor')::bigint,(line->>'tax_minor')::bigint,line_total,line_cost,
   (line->>'gross_minor')::bigint,(line->>'item_discount_minor')::bigint,(line->>'document_discount_minor')::bigint,(line->>'tax_rate_bps')::bigint,(line->>'tax_inclusive')::boolean,landed_cost)
  returning id into item_row;
  ids:=ids||jsonb_build_array(item_row);
  if cmd='invoice' then
   perform app_private.financial_line(b,j,case when item_kind='service' then 'service_revenue' else 'sales_revenue' end,-(line->>'subtotal_minor')::bigint);
  end if;
 end loop;
 if cmd='purchase' then
  perform app_private.financial_line(b,j,'inventory',total);
  perform app_private.financial_line(b,j,'accounts_payable',-total,pt,party);
 else
  amount:=app_private.financial_safe((priced->>'shipping_minor')::numeric+(priced->>'charges_minor')::numeric-(priced->>'charge_tax_minor')::numeric);
  perform app_private.financial_line(b,j,'sales_revenue',-amount);
  perform app_private.financial_line(b,j,'sales_tax_payable',-(priced->>'tax_minor')::bigint);
  perform app_private.financial_line(b,j,'accounts_receivable',total,pt,party);
  perform app_private.financial_line(b,j,'inventory',-cost);
  perform app_private.financial_line(b,j,'cost_of_goods_sold',cost);
 end if;
 update public.journal_entries set state='posted' where id=j;
 return jsonb_build_object('id',entity,'operation_id',op,'command',cmd,'journal_id',j,'total_minor',total,'cost_minor',cost,'allocated_minor',0,'item_ids',ids);
end $$;

alter function public.post_command(uuid,uuid,text,jsonb) rename to post_command_lifecycle;
alter function public.post_command_lifecycle(uuid,uuid,text,jsonb) set schema app_private;
revoke all on function app_private.post_command_lifecycle(uuid,uuid,text,jsonb) from public,anon,authenticated;

create function public.post_command(business_id uuid,operation_id uuid,command text,payload jsonb)
 returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
 b uuid:=business_id; op uuid:=operation_id; cmd text:=command; p jsonb:=payload; actor uuid:=auth.uid();
 saved public.operations%rowtype; doc public.financial_documents%rowtype; original public.financial_document_items%rowtype;
 pos public.stock_balances%rowtype; source public.journal_entries%rowtype; l record;
 entity uuid:=gen_random_uuid(); j uuid; a uuid; destination uuid; item uuid; wh uuid; target uuid; dt date;
 q bigint; v bigint; amount bigint; total bigint:=0; cost bigint:=0; previous bigint; credit bigint; payable bigint;
 line jsonb; command_result jsonb; access_cmd text; invoice_result jsonb; payment_result jsonb; invoice_payload jsonb;
 invoice_op uuid; receipt_op uuid; party uuid; walk_in boolean:=false;
begin
 if b is null or op is null or cmd is null or p is null then raise exception 'Command arguments are required'; end if;
 if actor is null or not coalesce(app_private.is_member(b),false) then raise exception 'Active membership required' using errcode='42501'; end if;
 perform 1 from public.businesses where id=b for update;
 perform 1 from public.business_members where business_members.business_id=b and user_id=actor and active for share;
 if not coalesce(app_private.can_read_financial(b),false) then raise exception 'Active enabled membership required' using errcode='42501'; end if;
 select * into saved from public.operations where operations.business_id=b and id=op;
 if found then
  if saved.command<>cmd or saved.payload<>p then raise exception 'Idempotency key collision'; end if;
  if saved.result is null then raise exception 'Incomplete operation'; end if;
  return saved.result;
 end if;
 if cmd not in ('account_create','account_transfer','account_transfer_reverse','stock_adjust','stock_reconcile','stock_transfer','purchase_return','opening_stock','cash_sale','invoice','purchase') then
  if cmd='setup' and exists(select 1 from public.financial_accounts where financial_accounts.business_id=b) then
   perform app_private.require_command_access(b,cmd);
   raise exception 'Financial setup already exists';
  end if;
  return app_private.post_command_lifecycle(b,op,cmd,p);
 end if;
 -- Reuse 004's access policy through corresponding existing permissions. Account
 -- creation and reversal remain managerial; transfers/stock/returns need posting.
 access_cmd:=case when cmd='account_create' then 'account_create'
  when cmd='account_transfer' then 'account_transfer'
  when cmd='account_transfer_reverse' then 'account_transfer_reversal'
  when cmd in ('stock_adjust','stock_reconcile') then 'stock_adjustment'
  when cmd='stock_transfer' then 'stock_transfer' when cmd='purchase_return' then 'purchase_return'
  when cmd='opening_stock' then 'opening' when cmd in ('cash_sale','invoice') then 'invoice' when cmd='purchase' then 'purchase' else 'expense' end;
 perform app_private.require_command_access(b,access_cmd);
 insert into public.operations(business_id,id,command,payload,actor_user_id) values(b,op,cmd,p,actor);
 if cmd='account_create' then
  perform app_private.financial_keys(p,array['name','account_type']);
  if jsonb_typeof(p->'name') is distinct from 'string' or coalesce(btrim(p->>'name'),'')='' or p->>'account_type' is null or p->>'account_type' not in ('cash','bank','wallet') then raise exception 'Account name and valid account_type required'; end if;
  if not exists(select 1 from public.ledger_accounts where ledger_accounts.business_id=b and key='cash') then raise exception 'Run setup first'; end if;
  insert into public.financial_accounts(id,business_id,name,account_type) values(entity,b,btrim(p->>'name'),p->>'account_type');
 else
  if coalesce(p->>'transaction_date','')!~'^\d{4}-\d{2}-\d{2}$' then raise exception 'ISO transaction_date required'; end if;
  dt:=(p->>'transaction_date')::date;
  if exists(select 1 from public.accounting_periods where accounting_periods.business_id=b and status='closed' and dt between start_date and end_date) then raise exception 'Accounting period is closed'; end if;
  insert into public.ledger_accounts(business_id,key) values(b,'inventory_losses'),(b,'other_income') on conflict do nothing;
  if cmd in ('invoice','purchase') then
   command_result:=app_private.financial_post_priced_document(b,op,cmd,p);
   update public.operations set result=command_result where operations.business_id=b and id=op;
   return command_result;
  elsif cmd='cash_sale' then
   perform app_private.financial_keys(p,array['transaction_date','party_id','warehouse_id','financial_account_id','items','document_discount_minor','invoice_discount_minor','shipping_minor','charges_minor','shipping','additional_charges']);
   a:=(p->>'financial_account_id')::uuid;
   if not exists(select 1 from public.financial_accounts where financial_accounts.business_id=b and id=a) then raise exception 'Financial account unavailable'; end if;
   party:=(p->>'party_id')::uuid;
   if party is null then
    walk_in:=true;
    select customer_id into party from app_private.financial_walk_in_customers where financial_walk_in_customers.business_id=b;
    if party is null then
     party:=app_private.financial_derived_uuid(b,b,'walk-in-customer');
     if exists(select 1 from public.customers where id=party) then raise exception 'Walk-in customer identifier collision'; end if;
     insert into app_private.financial_walk_in_customers(business_id,customer_id) values(b,party);
     insert into public.customers(id,business_id,name,is_walk_in) values(party,b,'Walk-in sales',true);
    end if;
   else
    select is_walk_in into walk_in from public.customers where customers.business_id=b and id=party;
   end if;
   invoice_op:=app_private.financial_derived_uuid(b,op,'cash-sale.invoice');
   receipt_op:=app_private.financial_derived_uuid(b,op,'cash-sale.receipt');
   if invoice_op in (op,receipt_op) or receipt_op=op or exists(select 1 from public.operations where operations.business_id=b and id in (invoice_op,receipt_op)) then raise exception 'Cash-sale child operation identifier collision'; end if;
   insert into app_private.financial_command_children(business_id,parent_operation_id,child_operation_id,command)
    values(b,op,invoice_op,'invoice'),(b,op,receipt_op,'receipt');
   invoice_payload:=(p-'financial_account_id')||jsonb_build_object('party_id',party);
   invoice_result:=public.post_command(b,invoice_op,'invoice',invoice_payload);
   total:=(invoice_result->>'total_minor')::bigint;
   payment_result:=public.post_command(b,receipt_op,'receipt',jsonb_build_object('transaction_date',dt,'party_id',party,'financial_account_id',a,'amount_minor',total,
    'allocations',jsonb_build_array(jsonb_build_object('document_id',invoice_result->>'id','amount_minor',total))));
   command_result:=invoice_result||jsonb_build_object('operation_id',op,'command',cmd,'payment_id',payment_result->>'id','payment_journal_id',payment_result->>'journal_id',
    'invoice_operation_id',invoice_op,'receipt_operation_id',receipt_op,'walk_in',coalesce(walk_in,false),'party_id',party);
   update public.operations set result=command_result where operations.business_id=b and id=op;
   return command_result;
  elsif cmd in ('account_transfer','account_transfer_reverse') then
   if cmd='account_transfer' then
    perform app_private.financial_keys(p,array['transaction_date','from_account_id','to_account_id','amount_minor','reason']);
    a:=(p->>'from_account_id')::uuid; destination:=(p->>'to_account_id')::uuid;
    total:=app_private.financial_int(p,'amount_minor',1);
   else
    perform app_private.financial_keys(p,array['transaction_date','journal_id','reason']);
    if jsonb_typeof(p->'reason') is distinct from 'string' or coalesce(btrim(p->>'reason'),'')='' then raise exception 'Reversal reason required'; end if;
    select * into source from public.journal_entries where journal_entries.business_id=b and id=(p->>'journal_id')::uuid and state='posted' and source_type='account_transfer' and reversal_of_id is null;
    if source.id is null or dt<source.transaction_date or exists(select 1 from public.journal_entries where journal_entries.business_id=b and reversal_of_id=source.id) then raise exception 'Transfer unavailable or already reversed'; end if;
    select financial_account_id,debit_minor into a,total from public.journal_lines where journal_lines.business_id=b and journal_entry_id=source.id and debit_minor>0;
    select financial_account_id into destination from public.journal_lines where journal_lines.business_id=b and journal_entry_id=source.id and credit_minor>0;
   end if;
   if a is null or destination is null or a=destination or not exists(select 1 from public.financial_accounts where financial_accounts.business_id=b and id=destination) then raise exception 'Two distinct business accounts required'; end if;
   perform app_private.financial_account_available(b,a,dt,total);
   insert into public.journal_entries(business_id,operation_id,transaction_date,source_type,actor_user_id,reversal_of_id)
    values(b,op,dt,cmd,actor,source.id) returning id into j;
   insert into public.journal_lines(business_id,journal_entry_id,account_key,financial_account_id,debit_minor,credit_minor)
    values(b,j,'cash',a,0,total),(b,j,'cash',destination,total,0);
   entity:=j;
  elsif cmd in ('stock_adjust','stock_reconcile','stock_transfer','opening_stock') then
   perform app_private.financial_keys(p,array['transaction_date','catalog_item_id','warehouse_id','quantity_milli','unit_cost_minor','destination_warehouse_id','reason']);
   if jsonb_typeof(p->'reason') is distinct from 'string' or coalesce(btrim(p->>'reason'),'')='' then raise exception 'Stock reason required'; end if;
   item:=(p->>'catalog_item_id')::uuid; wh:=(p->>'warehouse_id')::uuid;
   if not exists(select 1 from public.catalog_items c where c.business_id=b and c.id=item and c.kind='product' and to_jsonb(c)->>'archived_at' is null)
    or not exists(select 1 from public.warehouses w where w.business_id=b and w.id=wh and to_jsonb(w)->>'archived_at' is null) then raise exception 'Active product and warehouse required'; end if;
   q:=app_private.financial_int(p,'quantity_milli',case when cmd='stock_adjust' then -9007199254740991 else 0 end);
   if cmd='opening_stock' and (q<=0 or exists(select 1 from public.stock_movements where stock_movements.business_id=b and catalog_item_id=item and warehouse_id=wh)) then raise exception 'Opening stock must be positive and precede all item warehouse movements'; end if;
   select * into pos from public.stock_balances where stock_balances.business_id=b and catalog_item_id=item and warehouse_id=wh;
   if cmd='stock_reconcile' then q:=q-coalesce(pos.quantity_milli,0); end if;
   if q=0 then raise exception 'Nonzero stock change required'; end if;
   if cmd='stock_transfer' or q<0 then
    amount:=abs(q);
    if coalesce(pos.quantity_milli,0)<amount then raise exception 'Insufficient stock'; end if;
    v:=case when amount=pos.quantity_milli then pos.inventory_value_minor else app_private.financial_round(pos.inventory_value_minor::numeric*amount,pos.quantity_milli) end;
   else v:=app_private.financial_round(app_private.financial_int(p,'unit_cost_minor')::numeric*q,1000); end if;
   if v>9007199254740991 or abs(q::numeric)>9007199254740991 then raise exception 'Stock change exceeds safe integer range'; end if;
   total:=v;
   if cmd='stock_transfer' then
    if q<0 or p ? 'unit_cost_minor' then raise exception 'Transfer requires positive quantity and no client cost'; end if;
    target:=(p->>'destination_warehouse_id')::uuid;
    if target=wh or target is null or not exists(select 1 from public.warehouses w where w.business_id=b and w.id=target and to_jsonb(w)->>'archived_at' is null) then raise exception 'Distinct active destination required'; end if;
    perform app_private.financial_stock(b,op,item,wh,dt,-q,-v);
    perform app_private.financial_stock(b,op,item,target,dt,q,v);
   else
    if p ? 'destination_warehouse_id' or (q<0 and p ? 'unit_cost_minor') then raise exception 'Unsupported stock field for this change'; end if;
    if q<0 then v:=-v; end if;
    perform app_private.financial_stock(b,op,item,wh,dt,q,v);
    if v<>0 then
     insert into public.journal_entries(business_id,operation_id,transaction_date,source_type,actor_user_id) values(b,op,dt,cmd,actor) returning id into j;
     perform app_private.financial_line(b,j,'inventory',v);
     perform app_private.financial_line(b,j,case when cmd='opening_stock' then 'owner_equity' when v>0 then 'other_income' else 'inventory_losses' end,-v);
    end if;
   end if;
  else
   perform app_private.financial_keys(p,array['transaction_date','purchase_id','items']);
   select * into doc from public.financial_documents where financial_documents.business_id=b and id=(p->>'purchase_id')::uuid and kind='purchase' and state='posted';
   if doc.id is null or dt<doc.transaction_date then raise exception 'Posted purchase required before return date'; end if;
   if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items')=0 then raise exception 'Return items required'; end if;
   insert into public.financial_documents(id,business_id,operation_id,kind,party_type,party_id,warehouse_id,original_id,transaction_date,total_minor)
    values(entity,b,op,'purchase_return','supplier',doc.party_id,doc.warehouse_id,doc.id,dt,0);
   for line in select value from jsonb_array_elements(p->'items') order by value->>'purchase_item_id' loop
    perform app_private.financial_keys(line,array['purchase_item_id','quantity_milli']);
    select * into original from public.financial_document_items where financial_document_items.business_id=b and document_id=doc.id and id=(line->>'purchase_item_id')::uuid;
    if original.id is null then raise exception 'Original purchase line unavailable'; end if;
    q:=app_private.financial_int(line,'quantity_milli',1);
    select coalesce(sum(quantity_milli),0) into previous from public.financial_document_items where financial_document_items.business_id=b and original_item_id=original.id;
    if previous+q>original.quantity_milli then raise exception 'Return exceeds purchased quantity'; end if;
    credit:=app_private.financial_round(original.total_minor::numeric*(previous+q),original.quantity_milli)-app_private.financial_round(original.total_minor::numeric*previous,original.quantity_milli);
    select * into pos from public.stock_balances where stock_balances.business_id=b and catalog_item_id=original.catalog_item_id and warehouse_id=doc.warehouse_id;
    if coalesce(pos.quantity_milli,0)<q then raise exception 'Insufficient return stock'; end if;
    v:=case when q=pos.quantity_milli then pos.inventory_value_minor else app_private.financial_round(pos.inventory_value_minor::numeric*q,pos.quantity_milli) end;
    perform app_private.financial_stock(b,op,original.catalog_item_id,doc.warehouse_id,dt,-q,-v);
    insert into public.financial_document_items(business_id,document_id,catalog_item_id,original_item_id,quantity_milli,unit_price_minor,subtotal_minor,total_minor,cost_minor)
     values(b,entity,original.catalog_item_id,original.id,q,original.unit_price_minor,credit,credit,v);
    total:=total+credit; cost:=cost+v;
   end loop;
   if total<=0 or total>9007199254740991 or cost>9007199254740991 then raise exception 'Invalid supplier credit total'; end if;
   select least(total,greatest(0,doc.total_minor-coalesce((select sum(amount_minor) from public.payment_allocations where payment_allocations.business_id=b and document_id=doc.id),0)
    -coalesce((select sum(total_minor) from public.financial_documents where financial_documents.business_id=b and original_id=doc.id and kind='purchase_return' and id<>entity),0))) into payable;
   update public.financial_documents set total_minor=total where id=entity;
   insert into public.journal_entries(business_id,operation_id,transaction_date,source_type,actor_user_id) values(b,op,dt,cmd,actor) returning id into j;
   perform app_private.financial_line(b,j,'accounts_payable',payable,'supplier',doc.party_id);
   perform app_private.financial_line(b,j,'supplier_advances',total-payable,'supplier',doc.party_id);
   perform app_private.financial_line(b,j,'inventory',-cost);
   if cost>total then perform app_private.financial_line(b,j,'inventory_losses',cost-total);
   else perform app_private.financial_line(b,j,'other_income',cost-total); end if;
  end if;
  if j is not null then update public.journal_entries set state='posted' where id=j; end if;
 end if;
 command_result:=jsonb_build_object('id',entity,'operation_id',op,'command',cmd,'journal_id',j,'total_minor',total,'cost_minor',cost);
 update public.operations set result=command_result where operations.business_id=b and id=op;
 return command_result;
end $$;
-- Completion seals operation identity/result, attaches the already allocated
-- source numbers, and writes exactly one audit row (including nested children).
create function app_private.financial_operation_guard() returns trigger
 language plpgsql set search_path=pg_catalog as $$
declare target_entity uuid; number_text text; journal_number text; payment_number text;
begin
 if tg_op='DELETE' then raise exception 'Operation history is immutable'; end if;
 if (to_jsonb(new)-'result') is distinct from (to_jsonb(old)-'result') then raise exception 'Operation identity and payload are immutable'; end if;
 if old.result is not null then
  if new.result is distinct from old.result then raise exception 'Completed operation result is immutable'; end if;
  return new;
 end if;
 if new.result is null then return new; end if;
 if jsonb_typeof(new.result) is distinct from 'object' then raise exception 'Operation result object required'; end if;
 target_entity:=(new.result->>'id')::uuid;
 select d.document_number into number_text from public.financial_documents d where d.business_id=new.business_id and d.id=target_entity;
 if number_text is null then
  select p.document_number into number_text from public.payments p where p.business_id=new.business_id and p.id=target_entity;
 end if;
 select j.entry_number into journal_number from public.journal_entries j where j.business_id=new.business_id and j.id=(new.result->>'journal_id')::uuid;
 if number_text is null then number_text:=journal_number; end if;
 if new.command in ('stock_adjust','stock_reconcile','stock_transfer','opening_stock') then
  number_text:=app_private.financial_next_number(new.business_id,'stock');
 elsif new.command in ('account_transfer','account_transfer_reverse') then
  number_text:=app_private.financial_next_number(new.business_id,case when new.command='account_transfer' then 'transfer' else 'transfer_reverse' end);
 end if;
 if number_text is not null then new.result:=new.result||jsonb_build_object('number',number_text); end if;
 if journal_number is not null then new.result:=new.result||jsonb_build_object('journal_number',journal_number); end if;
 if new.command='cash_sale' then
  select p.document_number into payment_number from public.payments p where p.business_id=new.business_id and p.id=(new.result->>'payment_id')::uuid;
  new.result:=new.result||jsonb_build_object('payment_number',payment_number);
 end if;
 return new;
end $$;
create trigger financial_operation_guard before update or delete on public.operations
 for each row execute function app_private.financial_operation_guard();
create function app_private.financial_record_audit() returns trigger
 language plpgsql set search_path=pg_catalog as $$
declare parent_op uuid;
begin
 select c.parent_operation_id into parent_op from app_private.financial_command_children c
  where c.business_id=new.business_id and c.child_operation_id=new.id;
 insert into public.financial_audit(business_id,operation_id,parent_operation_id,actor_user_id,command,entity_id,document_number,result_snapshot)
  values(new.business_id,new.id,parent_op,new.actor_user_id,new.command,(new.result->>'id')::uuid,new.result->>'number',new.result);
 return new;
end $$;
create trigger financial_record_audit after update of result on public.operations
 for each row when(old.result is null and new.result is not null) execute function app_private.financial_record_audit();

-- Both the original engine and expansion branches return local JSON variables.
-- Read back the sealed result so the very first response equals every retry,
-- including server numbers injected by the completion trigger.
alter function public.post_command(uuid,uuid,text,jsonb) rename to post_command_financial;
alter function public.post_command_financial(uuid,uuid,text,jsonb) set schema app_private;
revoke all on function app_private.post_command_financial(uuid,uuid,text,jsonb) from public,anon,authenticated;
create function public.post_command(business_id uuid,operation_id uuid,command text,payload jsonb) returns jsonb
 language plpgsql security definer set search_path=pg_catalog as $$
declare sealed jsonb; b uuid:=business_id; op uuid:=operation_id;
begin
 perform app_private.post_command_financial(b,op,command,payload);
 select o.result into sealed from public.operations o where o.business_id=b and o.id=op;
 if sealed is null then raise exception 'Incomplete operation'; end if;
 return sealed;
end $$;
revoke all on function public.post_command(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.post_command(uuid,uuid,text,jsonb) to authenticated;
do $$ declare f record; begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app_private' and p.proname like 'financial_%' loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);
 end loop;
end $$;
commit;
