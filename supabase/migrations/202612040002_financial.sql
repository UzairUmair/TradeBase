-- Phase 3A: server-authoritative financial command boundary (PostgreSQL 15+).
begin;

create table public.ledger_accounts (
 business_id uuid not null references public.businesses(id), key text not null,
 primary key(business_id,key),
 check(key in ('cash','inventory','accounts_receivable','accounts_payable','customer_advances','supplier_advances','owner_equity','sales_revenue','service_revenue','sales_returns','sales_tax_payable','cost_of_goods_sold','expense'))
);
create table public.financial_accounts (
 id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id),
 name text not null check(length(btrim(name))>0), ledger_key text not null default 'cash' check(ledger_key='cash'),
 unique(business_id,id), unique(business_id,ledger_key), foreign key(business_id,ledger_key) references public.ledger_accounts
);
create table public.operations (
 business_id uuid not null references public.businesses(id), id uuid not null, command text not null,
 payload jsonb not null, actor_user_id uuid not null, result jsonb, created_at timestamptz not null default now(),
 primary key(business_id,id)
);
create table public.accounting_periods (
 id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id),
 start_date date not null, end_date date not null, status text not null check(status in ('closed','reopened')),
 reason text not null check(length(btrim(reason))>0), actor_user_id uuid not null,
 check(start_date<=end_date), unique(business_id,start_date,end_date), unique(business_id,id)
);
create table public.journal_entries (
 id uuid primary key default gen_random_uuid(), business_id uuid not null, operation_id uuid not null,
 transaction_date date not null, source_type text not null, actor_user_id uuid not null,
 state text not null default 'draft' check(state in ('draft','posted')),
 reversal_of_id uuid, created_at timestamptz not null default now(), unique(business_id,id), unique(business_id,operation_id),
 unique(business_id,reversal_of_id), foreign key(business_id,operation_id) references public.operations,
 foreign key(business_id,reversal_of_id) references public.journal_entries(business_id,id)
);
create table public.journal_lines (
 id uuid primary key default gen_random_uuid(), business_id uuid not null, journal_entry_id uuid not null,
 account_key text not null, debit_minor bigint not null default 0, credit_minor bigint not null default 0,
 party_type text check(party_type in ('customer','supplier')), party_id uuid,
 check(debit_minor>=0 and credit_minor>=0 and ((debit_minor>0 and credit_minor=0) or (credit_minor>0 and debit_minor=0))),
 check((party_type is null)=(party_id is null)),
 foreign key(business_id,journal_entry_id) references public.journal_entries(business_id,id),
 foreign key(business_id,account_key) references public.ledger_accounts
);
-- Shared document storage: kind is part of the server-controlled discriminator.
create table public.financial_documents (
 id uuid primary key default gen_random_uuid(), business_id uuid not null, operation_id uuid not null,
 kind text not null check(kind in ('invoice','purchase','opening','sales_return','expense')),
 party_type text check(party_type in ('customer','supplier')), party_id uuid, warehouse_id uuid,
 original_id uuid, transaction_date date not null, total_minor bigint not null,
 state text not null default 'posted' check(state in ('posted','corrected')),
 unique(business_id,id), foreign key(business_id,operation_id) references public.operations,
 foreign key(business_id,warehouse_id) references public.warehouses(business_id,id),
 foreign key(business_id,original_id) references public.financial_documents(business_id,id),
 check((party_type is null)=(party_id is null))
);
create table public.financial_document_items (
 id uuid primary key default gen_random_uuid(), business_id uuid not null, document_id uuid not null,
 catalog_item_id uuid not null, original_item_id uuid, quantity_milli bigint not null check(quantity_milli>0),
 unit_price_minor bigint not null check(unit_price_minor>=0), subtotal_minor bigint not null check(subtotal_minor>=0),
 tax_minor bigint not null default 0 check(tax_minor>=0), total_minor bigint not null check(total_minor>=0),
 cost_minor bigint not null default 0 check(cost_minor>=0), restock boolean not null default false,
 unique(business_id,id), unique(document_id,catalog_item_id),
 foreign key(business_id,document_id) references public.financial_documents(business_id,id),
 foreign key(business_id,catalog_item_id) references public.catalog_items(business_id,id),
 foreign key(business_id,original_item_id) references public.financial_document_items(business_id,id)
);
create table public.payments (
 id uuid primary key default gen_random_uuid(), business_id uuid not null, operation_id uuid not null,
 kind text not null check(kind in ('receipt','supplier_payment','advance_application','refund','opening_settlement')),
 party_type text not null check(party_type in ('customer','supplier')), party_id uuid not null,
 financial_account_id uuid, opening_id uuid, transaction_date date not null, amount_minor bigint not null check(amount_minor>0),
 unique(business_id,id), foreign key(business_id,operation_id) references public.operations,
 foreign key(business_id,financial_account_id) references public.financial_accounts(business_id,id),
 foreign key(business_id,opening_id) references public.financial_documents(business_id,id)
);
create table public.payment_allocations (
 id uuid primary key default gen_random_uuid(), business_id uuid not null, payment_id uuid not null,
 document_id uuid not null, amount_minor bigint not null check(amount_minor>0), unique(payment_id,document_id),
 foreign key(business_id,payment_id) references public.payments(business_id,id),
 foreign key(business_id,document_id) references public.financial_documents(business_id,id)
);
create table public.stock_balances (
 business_id uuid not null, catalog_item_id uuid not null, warehouse_id uuid not null,
 quantity_milli bigint not null default 0 check(quantity_milli>=0), inventory_value_minor bigint not null default 0 check(inventory_value_minor>=0),
 check(quantity_milli<>0 or inventory_value_minor=0), primary key(business_id,catalog_item_id,warehouse_id),
 foreign key(business_id,catalog_item_id) references public.catalog_items(business_id,id),
 foreign key(business_id,warehouse_id) references public.warehouses(business_id,id)
);
create table public.stock_movements (
 id uuid primary key default gen_random_uuid(), business_id uuid not null, operation_id uuid not null,
 catalog_item_id uuid not null, warehouse_id uuid not null, transaction_date date not null,
 quantity_delta_milli bigint not null check(quantity_delta_milli<>0), value_delta_minor bigint not null,
 foreign key(business_id,operation_id) references public.operations,
 foreign key(business_id,catalog_item_id,warehouse_id) references public.stock_balances
);
create index financial_party_history on public.journal_lines(business_id,account_key,party_id,journal_entry_id);
create index financial_stock_history on public.stock_movements(business_id,catalog_item_id,warehouse_id,transaction_date);

create function app_private.financial_immutable() returns trigger language plpgsql set search_path=pg_catalog as $$
begin raise exception 'Financial history is append-only'; end $$;
create function app_private.financial_journal_guard() returns trigger language plpgsql set search_path=pg_catalog as $$
declare b uuid; j uuid; s text; d numeric; c numeric;
begin
 if tg_table_name='journal_entries' then
  if tg_op='DELETE' or (tg_op='UPDATE' and old.state='posted') then raise exception 'Posted journal is immutable'; end if;
  if tg_op='UPDATE' and (to_jsonb(new)-'state'-'reversal_of_id')<>(to_jsonb(old)-'state'-'reversal_of_id') then raise exception 'Only draft posting metadata can change'; end if;
  if new.state='posted' then
   select sum(debit_minor),sum(credit_minor) into d,c from public.journal_lines where business_id=new.business_id and journal_entry_id=new.id;
   if d is null or d<=0 or d<>c then raise exception 'Journal must have balanced positive lines'; end if;
  end if;
  return new;
 end if;
 if tg_op<>'INSERT' then raise exception 'Journal lines are immutable'; end if;
 select state into s from public.journal_entries where business_id=new.business_id and id=new.journal_entry_id for update;
 if s is distinct from 'draft' then raise exception 'Cannot append to posted journal'; end if;
 return new;
end $$;
create trigger journal_guard before insert or update or delete on public.journal_entries for each row execute function app_private.financial_journal_guard();
create trigger journal_line_guard before insert or update or delete on public.journal_lines for each row execute function app_private.financial_journal_guard();
-- A privileged writer cannot commit a dangling draft either.
create function app_private.financial_journal_complete() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if exists(select 1 from public.journal_entries where id=new.id and state<>'posted') then raise exception 'Draft journal cannot commit'; end if;
 return null;
end $$;
create constraint trigger journal_complete after insert or update on public.journal_entries deferrable initially deferred for each row execute function app_private.financial_journal_complete();

create function app_private.financial_keys(p jsonb, allowed text[]) returns void language plpgsql set search_path=pg_catalog as $$
begin
 if jsonb_typeof(p) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p) k where not(k=any(allowed))) then raise exception 'Unsupported payload fields'; end if;
end $$;
create function app_private.financial_int(p jsonb,k text,minimum bigint default 0) returns bigint language plpgsql set search_path=pg_catalog as $$
declare n bigint;
begin
 if jsonb_typeof(p->k) is distinct from 'number' or (p->>k)!~'^-?[0-9]+$' then raise exception 'Integer required: %',k; end if;
 n:=(p->>k)::bigint;
 if n<minimum or n>9007199254740991 or n< -9007199254740991 then raise exception 'Integer out of supported range: %',k; end if;
 return n;
end $$;
create function app_private.financial_round(n numeric,d numeric) returns bigint language sql immutable set search_path=pg_catalog as $$ select round(n/d)::bigint $$;
create function app_private.financial_line(b uuid,j uuid,k text,n bigint,pt text default null,pid uuid default null) returns void language plpgsql set search_path=pg_catalog as $$
begin
 if n<>0 then insert into public.journal_lines(business_id,journal_entry_id,account_key,debit_minor,credit_minor,party_type,party_id)
 values(b,j,k,greatest(n,0),greatest(-n,0),pt,pid); end if;
end $$;
-- Verify dated cash / advance availability, including every later daily balance.
create function app_private.financial_available(b uuid,k text,pid uuid,dt date,amount bigint,credit_normal boolean default false) returns void language plpgsql set search_path=pg_catalog as $$
declare available numeric; lowest numeric;
begin
 with daily as (
 select e.transaction_date, sum((l.debit_minor-l.credit_minor)::numeric * case when credit_normal then -1 else 1 end) delta
 from public.journal_lines l join public.journal_entries e on e.business_id=l.business_id and e.id=l.journal_entry_id
 where l.business_id=b and l.account_key=k and l.party_id is not distinct from pid and e.state='posted' group by e.transaction_date
 ), running as (select transaction_date,sum(delta) over(order by transaction_date) balance from daily)
 select coalesce((select balance from running where transaction_date<=dt order by transaction_date desc limit 1),0),
 (select min(balance) from running where transaction_date>dt) into available,lowest;
 if available<amount or lowest<amount then raise exception 'Insufficient dated funds or advance credit'; end if;
end $$;
create function app_private.financial_stock(b uuid,op uuid,item uuid,wh uuid,dt date,q bigint,v bigint) returns void language plpgsql set search_path=pg_catalog as $$
begin
 if exists(select 1 from public.stock_movements where business_id=b and catalog_item_id=item and warehouse_id=wh and transaction_date>dt) then raise exception 'Stock cannot predate later movement'; end if;
 insert into public.stock_balances(business_id,catalog_item_id,warehouse_id) values(b,item,wh) on conflict do nothing;
 update public.stock_balances set quantity_milli=quantity_milli+q,inventory_value_minor=inventory_value_minor+v where business_id=b and catalog_item_id=item and warehouse_id=wh;
 insert into public.stock_movements(business_id,operation_id,catalog_item_id,warehouse_id,transaction_date,quantity_delta_milli,value_delta_minor) values(b,op,item,wh,dt,q,v);
end $$;

create function public.post_command(business_id uuid,operation_id uuid,command text,payload jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
 b uuid:=business_id; op uuid:=operation_id; cmd text:=command; p jsonb:=payload; actor uuid:=auth.uid();
 saved public.operations%rowtype; doc public.financial_documents%rowtype; original public.financial_document_items%rowtype;
 period public.accounting_periods%rowtype; pos public.stock_balances%rowtype;
 dt date; j uuid; entity uuid:=gen_random_uuid(); party uuid; pt text; wh uuid; item uuid; account uuid;
 line jsonb; allocation jsonb; ids jsonb:='[]'; item_kind text;
 q bigint; price bigint; subtotal bigint; tax bigint; rate bigint; discount bigint; total bigint:=0; cost bigint:=0;
 line_total bigint; line_cost bigint; previous bigint; amount bigint; allocated bigint:=0; outstanding bigint; ar bigint; signed_amount bigint;
 command_result jsonb; opening uuid; opening_used bigint; start_dt date; end_dt date; journal_original public.journal_entries%rowtype;
begin
 if actor is null or not coalesce(app_private.is_member(b),false) then raise exception 'Active membership required' using errcode='42501'; end if;
 if b is null or op is null or cmd is null or p is null then raise exception 'Command arguments are required'; end if;
 -- One lock per business, before all documents/stock/periods: deterministic order,
 -- also makes read-check-write balances safe against concurrent financial commands.
 perform 1 from public.businesses where id=b for update;
 perform 1 from public.business_members m where m.business_id=b and m.user_id=actor and m.active for share;
 if not coalesce(app_private.is_member(b),false) then raise exception 'Active membership required' using errcode='42501'; end if;
 select * into saved from public.operations where operations.business_id=b and id=op;
 if found then
  if saved.command<>cmd or saved.payload<>p then raise exception 'Idempotency key collision'; end if;
  if saved.result is null then raise exception 'Incomplete operation'; end if;
  return saved.result;
 end if;
 if cmd not in ('setup','owner_contribution','owner_withdrawal','purchase','invoice','receipt','supplier_payment','advance_application','refund','expense','sales_return','opening','opening_settlement','period_close','period_reopen','correct') then raise exception 'Unsupported command: %',cmd; end if;
 if cmd in ('setup','opening','period_close','period_reopen','correct','owner_contribution','owner_withdrawal') and not coalesce(app_private.can_manage(b),false) then raise exception 'Owner or admin required' using errcode='42501'; end if;
 insert into public.operations(business_id,id,command,payload,actor_user_id) values(b,op,cmd,p,actor);
 if cmd='setup' then
  perform app_private.financial_keys(p,array['name']);
  insert into public.ledger_accounts(business_id,key) select b,k from unnest(array['cash','inventory','accounts_receivable','accounts_payable','customer_advances','supplier_advances','owner_equity','sales_revenue','service_revenue','sales_returns','sales_tax_payable','cost_of_goods_sold','expense']) k on conflict do nothing;
  insert into public.financial_accounts(id,business_id,name) values(entity,b,coalesce(nullif(btrim(p->>'name'),''),'Cash'));
 elsif cmd in ('period_close','period_reopen') then
  perform app_private.financial_keys(p,array['start_date','end_date','reason','confirmation']);
  start_dt:=(p->>'start_date')::date; end_dt:=(p->>'end_date')::date;
  if start_dt is null or end_dt is null or start_dt>end_dt or coalesce(btrim(p->>'reason'),'')='' or p->>'confirmation' is distinct from (case when cmd='period_close' then 'CLOSE ' else 'REOPEN ' end || start_dt::text || ' ' || end_dt::text) then raise exception 'Invalid period confirmation'; end if;
  select * into period from public.accounting_periods where accounting_periods.business_id=b and start_date=start_dt and end_date=end_dt;
  if cmd='period_close' then
   if period.status='closed' or exists(select 1 from public.accounting_periods where accounting_periods.business_id=b and start_date<=end_dt and end_date>=start_dt and id is distinct from period.id) then raise exception 'Already closed or overlapping period'; end if;
   if period.id is null then insert into public.accounting_periods(id,business_id,start_date,end_date,status,reason,actor_user_id) values(entity,b,start_dt,end_dt,'closed',p->>'reason',actor);
   else entity:=period.id; update public.accounting_periods set status='closed',reason=p->>'reason',actor_user_id=actor where id=entity; end if;
  else
   if period.status is distinct from 'closed' then raise exception 'Closed period required'; end if;
   entity:=period.id; update public.accounting_periods set status='reopened',reason=p->>'reason',actor_user_id=actor where id=entity;
  end if;
 else
  if coalesce(p->>'transaction_date','')!~'^\d{4}-\d{2}-\d{2}$' then raise exception 'ISO transaction_date required'; end if;
  dt:=(p->>'transaction_date')::date;
  if exists(select 1 from public.accounting_periods where accounting_periods.business_id=b and status='closed' and dt between start_date and end_date) then raise exception 'Accounting period is closed'; end if;
  insert into public.journal_entries(business_id,operation_id,transaction_date,source_type,actor_user_id) values(b,op,dt,cmd,actor) returning id into j;
  if cmd in ('purchase','invoice') then
   perform app_private.financial_keys(p,array['transaction_date','party_id','warehouse_id','items']);
   party:=(p->>'party_id')::uuid; wh:=(p->>'warehouse_id')::uuid; pt:=case when cmd='invoice' then 'customer' else 'supplier' end;
   if not exists(select 1 from public.warehouses where warehouses.business_id=b and id=wh) then raise exception 'Warehouse unavailable'; end if;
   if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items')=0 then raise exception 'Items required'; end if;
   insert into public.financial_documents(id,business_id,operation_id,kind,party_type,party_id,warehouse_id,transaction_date,total_minor) values(entity,b,op,cmd,pt,party,wh,dt,0);
   for line in select value from jsonb_array_elements(p->'items') order by value->>'catalog_item_id' loop
    perform app_private.financial_keys(line,array['catalog_item_id','quantity_milli','unit_price_minor','discount_minor','tax_rate_bps','tax_inclusive']);
    item:=(line->>'catalog_item_id')::uuid;
    select c.kind into item_kind from public.catalog_items c where c.business_id=b and c.id=item;
    if item_kind is null or (cmd='purchase' and item_kind<>'product') then raise exception 'Catalog item unavailable'; end if;
    q:=app_private.financial_int(line,'quantity_milli',1); price:=app_private.financial_int(line,'unit_price_minor');
    subtotal:=app_private.financial_round(price::numeric*q,1000); discount:=app_private.financial_int(jsonb_build_object('n',coalesce(line->'discount_minor','0'::jsonb)),'n');
    rate:=app_private.financial_int(jsonb_build_object('n',coalesce(line->'tax_rate_bps','0'::jsonb)),'n');
    if discount>subtotal or rate>10000 then raise exception 'Invalid discount or tax rate'; end if;
    subtotal:=subtotal-discount;
    if line ? 'tax_inclusive' and jsonb_typeof(line->'tax_inclusive')<>'boolean' then raise exception 'Boolean tax_inclusive required'; end if;
    if cmd='purchase' and coalesce((line->>'tax_inclusive')::boolean,false) then raise exception 'Inclusive purchase tax unsupported'; end if;
    tax:=app_private.financial_round(subtotal::numeric*rate,case when coalesce((line->>'tax_inclusive')::boolean,false) then 10000+rate else 10000 end);
    if coalesce((line->>'tax_inclusive')::boolean,false) then subtotal:=subtotal-tax; end if;
    line_total:=subtotal+tax; line_cost:=0;
    if item_kind='product' then
     if cmd='purchase' then line_cost:=line_total; perform app_private.financial_stock(b,op,item,wh,dt,q,line_cost);
     else
      select * into pos from public.stock_balances where stock_balances.business_id=b and catalog_item_id=item and warehouse_id=wh for update;
      if pos.quantity_milli is null or pos.quantity_milli<q then raise exception 'Insufficient stock'; end if;
      line_cost:=case when pos.quantity_milli=q then pos.inventory_value_minor else app_private.financial_round(pos.inventory_value_minor::numeric*q,pos.quantity_milli) end;
      perform app_private.financial_stock(b,op,item,wh,dt,-q,-line_cost);
     end if;
    end if;
    insert into public.financial_document_items(business_id,document_id,catalog_item_id,quantity_milli,unit_price_minor,subtotal_minor,tax_minor,total_minor,cost_minor) values(b,entity,item,q,price,subtotal,tax,line_total,line_cost) returning id into item;
    ids:=ids||jsonb_build_array(item); total:=total+line_total; cost:=cost+line_cost;
    if cmd='invoice' then
     perform app_private.financial_line(b,j,case when item_kind='service' then 'service_revenue' else 'sales_revenue' end,-subtotal);
     perform app_private.financial_line(b,j,'sales_tax_payable',-tax);
    end if;
   end loop;
   if total<=0 or total>9007199254740991 then raise exception 'Invalid document total'; end if;
   update public.financial_documents set total_minor=total where id=entity;
   perform app_private.financial_line(b,j,case when cmd='purchase' then 'accounts_payable' else 'accounts_receivable' end,case when cmd='purchase' then -total else total end,pt,party);
   perform app_private.financial_line(b,j,'inventory',case when cmd='purchase' then total else -cost end);
   if cmd='invoice' then perform app_private.financial_line(b,j,'cost_of_goods_sold',cost); end if;
  elsif cmd='sales_return' then
   perform app_private.financial_keys(p,array['transaction_date','invoice_id','items']);
   select * into doc from public.financial_documents where financial_documents.business_id=b and id=(p->>'invoice_id')::uuid and kind='invoice' and state='posted';
   if doc.id is null or dt<doc.transaction_date then raise exception 'Original invoice unavailable or later dated'; end if;
   party:=doc.party_id; pt:='customer'; wh:=doc.warehouse_id;
   if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items')=0 then raise exception 'Return items required'; end if;
   insert into public.financial_documents(id,business_id,operation_id,kind,party_type,party_id,warehouse_id,original_id,transaction_date,total_minor) values(entity,b,op,'sales_return',pt,party,wh,doc.id,dt,0);
   for line in select value from jsonb_array_elements(p->'items') order by value->>'invoice_item_id' loop
    perform app_private.financial_keys(line,array['invoice_item_id','quantity_milli','restock']);
    select * into original from public.financial_document_items where financial_document_items.business_id=b and document_id=doc.id and id=(line->>'invoice_item_id')::uuid;
    if original.id is null then raise exception 'Original invoice line unavailable'; end if;
    q:=app_private.financial_int(line,'quantity_milli',1);
    select coalesce(sum(quantity_milli),0) into previous from public.financial_document_items where financial_document_items.business_id=b and original_item_id=original.id;
    if previous+q>original.quantity_milli then raise exception 'Return exceeds original quantity'; end if;
    if jsonb_typeof(line->'restock') is distinct from 'boolean' then raise exception 'Boolean restock required'; end if;
    subtotal:=app_private.financial_round(original.subtotal_minor::numeric*(previous+q),original.quantity_milli)-app_private.financial_round(original.subtotal_minor::numeric*previous,original.quantity_milli);
    tax:=app_private.financial_round(original.tax_minor::numeric*(previous+q),original.quantity_milli)-app_private.financial_round(original.tax_minor::numeric*previous,original.quantity_milli);
    line_cost:=0;
    -- The original issue determines tracking, even if the master kind changes.
    if (line->>'restock')::boolean and exists(select 1 from public.stock_movements m where m.business_id=b and m.operation_id=doc.operation_id and m.catalog_item_id=original.catalog_item_id and m.quantity_delta_milli<0) then
     line_cost:=app_private.financial_round(original.cost_minor::numeric*(previous+q),original.quantity_milli)-app_private.financial_round(original.cost_minor::numeric*previous,original.quantity_milli);
     perform app_private.financial_stock(b,op,original.catalog_item_id,wh,dt,q,line_cost);
    end if;
    insert into public.financial_document_items(business_id,document_id,catalog_item_id,original_item_id,quantity_milli,unit_price_minor,subtotal_minor,tax_minor,total_minor,cost_minor,restock) values(b,entity,original.catalog_item_id,original.id,q,original.unit_price_minor,subtotal,tax,subtotal+tax,line_cost,(line->>'restock')::boolean);
    total:=total+subtotal+tax; cost:=cost+line_cost;
    perform app_private.financial_line(b,j,'sales_returns',subtotal); perform app_private.financial_line(b,j,'sales_tax_payable',tax);
   end loop;
   if total<=0 then raise exception 'Positive credit note required'; end if;
   select doc.total_minor-coalesce((select sum(a.amount_minor) from public.payment_allocations a where a.business_id=b and a.document_id=doc.id),0)-coalesce((select sum(d.total_minor) from public.financial_documents d where d.business_id=b and d.kind='sales_return' and d.original_id=doc.id and d.id<>entity),0) into outstanding;
   ar:=least(total,greatest(0,outstanding));
   update public.financial_documents set total_minor=total where id=entity;
   perform app_private.financial_line(b,j,'accounts_receivable',-ar,pt,party); perform app_private.financial_line(b,j,'customer_advances',-(total-ar),pt,party);
   perform app_private.financial_line(b,j,'inventory',cost); perform app_private.financial_line(b,j,'cost_of_goods_sold',-cost);
  elsif cmd='opening' then
   perform app_private.financial_keys(p,array['transaction_date','party_type','party_id','amount_minor']);
   pt:=p->>'party_type'; party:=(p->>'party_id')::uuid; signed_amount:=app_private.financial_int(p,'amount_minor',-9007199254740991);
   if signed_amount=0 then raise exception 'Nonzero opening required'; end if;
   if exists(select 1 from public.financial_documents where financial_documents.business_id=b and party_type=pt and party_id=party) or exists(select 1 from public.payments where payments.business_id=b and party_type=pt and party_id=party) then raise exception 'Opening must precede party activity'; end if;
   total:=abs(signed_amount);
   insert into public.financial_documents(id,business_id,operation_id,kind,party_type,party_id,transaction_date,total_minor) values(entity,b,op,'opening',pt,party,dt,signed_amount);
   item_kind:=case when signed_amount>0 then case when pt='customer' then 'accounts_receivable' else 'accounts_payable' end else case when pt='customer' then 'customer_advances' else 'supplier_advances' end end;
   amount:=case when pt='customer' then signed_amount else -signed_amount end;
   perform app_private.financial_line(b,j,item_kind,amount,pt,party); perform app_private.financial_line(b,j,'owner_equity',-amount);
  elsif cmd in ('receipt','supplier_payment','advance_application','refund','opening_settlement') then
   perform app_private.financial_keys(p,array['transaction_date','party_type','party_id','financial_account_id','amount_minor','allocations','opening_id','reason']);
   pt:=case when cmd='receipt' then 'customer' when cmd='supplier_payment' then 'supplier' else p->>'party_type' end;
   if p ? 'party_type' and p->>'party_type'<>pt then raise exception 'Payment party type mismatch'; end if;
   party:=(p->>'party_id')::uuid; total:=app_private.financial_int(p,'amount_minor',1); opening:=(p->>'opening_id')::uuid;
   if cmd<>'advance_application' then
    account:=(p->>'financial_account_id')::uuid;
    if not exists(select 1 from public.financial_accounts where financial_accounts.business_id=b and id=account) then raise exception 'Financial account unavailable'; end if;
   elsif p ? 'financial_account_id' then raise exception 'Advance application is noncash'; end if;
   if opening is not null then
    select * into doc from public.financial_documents where financial_documents.business_id=b and id=opening and kind='opening' and party_type=pt and party_id=party;
    if doc.id is null or dt<doc.transaction_date or (cmd='opening_settlement')<>(doc.total_minor>0) then raise exception 'Opening source unavailable'; end if;
    if cmd not in ('opening_settlement','advance_application','refund') then raise exception 'Opening source unsupported for command'; end if;
    if doc.total_minor<0 then
     -- As locally, applications/refunds consume opening credit first; a new
     -- receipt cannot replenish the historical opening-source limit.
     select coalesce(sum(amount_minor),0) into opening_used from public.payments where payments.business_id=b and party_type=pt and party_id=party and kind in ('advance_application','refund');
    else
     select coalesce(sum(amount_minor),0) into opening_used from public.payments where payments.business_id=b and opening_id=opening;
    end if;
    if total>abs(doc.total_minor)-opening_used then raise exception 'Opening source exhausted'; end if;
   elsif cmd='opening_settlement' then raise exception 'Opening source required'; end if;
   if cmd in ('refund','advance_application') then perform app_private.financial_available(b,case when pt='customer' then 'customer_advances' else 'supplier_advances' end,party,dt,total,pt='customer'); end if;
   if cmd='supplier_payment' or (cmd='refund' and pt='customer') or (cmd='opening_settlement' and pt='supplier') then perform app_private.financial_available(b,'cash',null,dt,total); end if;
   insert into public.payments(id,business_id,operation_id,kind,party_type,party_id,financial_account_id,opening_id,transaction_date,amount_minor) values(entity,b,op,cmd,pt,party,account,opening,dt,total);
   if p ? 'allocations' and jsonb_typeof(p->'allocations')<>'array' then raise exception 'Allocations must be an array'; end if;
   for allocation in select value from jsonb_array_elements(coalesce(p->'allocations','[]')) order by value->>'document_id' loop
    if cmd not in ('receipt','supplier_payment','advance_application') then raise exception 'Command does not support document allocations'; end if;
    perform app_private.financial_keys(allocation,array['document_id','amount_minor']); amount:=app_private.financial_int(allocation,'amount_minor',1);
    select * into doc from public.financial_documents where financial_documents.business_id=b and id=(allocation->>'document_id')::uuid and kind=case when pt='customer' then 'invoice' else 'purchase' end and party_id=party and party_type=pt and state='posted';
    if doc.id is null or dt<doc.transaction_date then raise exception 'Allocation document unavailable or later dated'; end if;
    select doc.total_minor-coalesce((select sum(a.amount_minor) from public.payment_allocations a where a.business_id=b and a.document_id=doc.id),0)-coalesce((select sum(d.total_minor) from public.financial_documents d where d.business_id=b and d.kind='sales_return' and d.original_id=doc.id),0) into outstanding;
    if amount>outstanding then raise exception 'Allocation exceeds outstanding balance'; end if;
    allocated:=allocated+amount;
    insert into public.payment_allocations(business_id,payment_id,document_id,amount_minor) values(b,entity,doc.id,amount);
   end loop;
   if allocated>total or (cmd='advance_application' and allocated<>total) then raise exception 'Invalid allocation total'; end if;
   if cmd='advance_application' then
    perform app_private.financial_line(b,j,case when pt='customer' then 'customer_advances' else 'accounts_payable' end,total,pt,party);
    perform app_private.financial_line(b,j,case when pt='customer' then 'accounts_receivable' else 'supplier_advances' end,-total,pt,party);
   elsif cmd='refund' then
    perform app_private.financial_line(b,j,'cash',case when pt='customer' then -total else total end);
    perform app_private.financial_line(b,j,case when pt='customer' then 'customer_advances' else 'supplier_advances' end,case when pt='customer' then total else -total end,pt,party);
   elsif cmd='opening_settlement' then
    perform app_private.financial_line(b,j,'cash',case when pt='customer' then total else -total end);
    perform app_private.financial_line(b,j,case when pt='customer' then 'accounts_receivable' else 'accounts_payable' end,case when pt='customer' then -total else total end,pt,party);
   else
    perform app_private.financial_line(b,j,'cash',case when pt='customer' then total else -total end);
    perform app_private.financial_line(b,j,case when pt='customer' then 'accounts_receivable' else 'accounts_payable' end,case when pt='customer' then -allocated else allocated end,pt,party);
    perform app_private.financial_line(b,j,case when pt='customer' then 'customer_advances' else 'supplier_advances' end,case when pt='customer' then -(total-allocated) else total-allocated end,pt,party);
   end if;
  elsif cmd='correct' then
   perform app_private.financial_keys(p,array['transaction_date','journal_id','reason']);
   if coalesce(btrim(p->>'reason'),'')='' then raise exception 'Correction reason required'; end if;
   select * into journal_original from public.journal_entries where journal_entries.business_id=b and id=(p->>'journal_id')::uuid and state='posted' and reversal_of_id is null;
   if journal_original.id is null or journal_original.source_type not in ('expense','owner_contribution','owner_withdrawal') or dt<journal_original.transaction_date then raise exception 'Unsupported correction source'; end if;
   if exists(select 1 from public.journal_entries where journal_entries.business_id=b and reversal_of_id=journal_original.id) then raise exception 'Already corrected'; end if;
   select coalesce(sum(debit_minor-credit_minor),0) into amount from public.journal_lines where journal_lines.business_id=b and journal_entry_id=journal_original.id and account_key='cash';
   if amount>0 then perform app_private.financial_available(b,'cash',null,dt,amount); end if;
   update public.journal_entries set reversal_of_id=journal_original.id where id=j;
   insert into public.journal_lines(business_id,journal_entry_id,account_key,debit_minor,credit_minor,party_type,party_id) select b,j,account_key,credit_minor,debit_minor,party_type,party_id from public.journal_lines where journal_lines.business_id=b and journal_entry_id=journal_original.id;
   total:=abs(amount); entity:=j;
  else
   perform app_private.financial_keys(p,array['transaction_date','financial_account_id','amount_minor','reason']);
   account:=(p->>'financial_account_id')::uuid; total:=app_private.financial_int(p,'amount_minor',1);
   if not exists(select 1 from public.financial_accounts where financial_accounts.business_id=b and id=account) then raise exception 'Financial account unavailable'; end if;
   if cmd<>'owner_contribution' then perform app_private.financial_available(b,'cash',null,dt,total); end if;
   perform app_private.financial_line(b,j,'cash',case when cmd='owner_contribution' then total else -total end);
   perform app_private.financial_line(b,j,case when cmd='expense' then 'expense' else 'owner_equity' end,case when cmd='owner_contribution' then -total else total end);
   if cmd='expense' then insert into public.financial_documents(id,business_id,operation_id,kind,transaction_date,total_minor) values(entity,b,op,'expense',dt,total); else entity:=j; end if;
  end if;
  -- Validate every party reference after the branch, before posting and commit.
  if pt is not null then
   if pt not in ('customer','supplier') or party is null then raise exception 'Valid party required'; end if;
   if pt='customer' and not exists(select 1 from public.customers where customers.business_id=b and id=party) then raise exception 'Customer unavailable'; end if;
   if pt='supplier' and not exists(select 1 from public.suppliers where suppliers.business_id=b and id=party) then raise exception 'Supplier unavailable'; end if;
  elsif cmd in ('purchase','invoice','opening','receipt','supplier_payment','advance_application','refund','opening_settlement') then raise exception 'Party type required'; end if;
  update public.journal_entries set state='posted' where id=j;
 end if;
 command_result:=jsonb_build_object('id',entity,'operation_id',op,'command',cmd,'journal_id',j,'total_minor',total,'cost_minor',cost,'allocated_minor',allocated,'item_ids',ids);
 update public.operations set result=command_result where operations.business_id=b and id=op;
 return command_result;
end $$;

-- Explicit grants plus read-only membership RLS: no client financial raw writes.
do $$ declare t text; f record; begin
 foreach t in array array['ledger_accounts','financial_accounts','operations','accounting_periods','journal_entries','journal_lines','financial_documents','financial_document_items','payments','payment_allocations','stock_balances','stock_movements'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public, anon, authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy financial_member_read on public.%I for select to authenticated using (app_private.is_member(business_id))',t);
 end loop;
 foreach t in array array['financial_document_items','payments','payment_allocations','stock_movements'] loop
  execute format('create trigger financial_history_immutable before update or delete on public.%I for each row execute function app_private.financial_immutable()',t);
 end loop;
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app_private' and p.proname like 'financial_%' loop
  execute format('revoke all on function %s from public, anon, authenticated',f.signature);
 end loop;
end $$;
revoke all on function public.post_command(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.post_command(uuid,uuid,text,jsonb) to authenticated;
commit;
