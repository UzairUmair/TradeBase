-- Server reports are read-only snapshots. Never drop originals when a reversal exists.
begin;

create index financial_stock_operation on public.stock_movements(business_id,operation_id);

-- Stock-only commands deliberately have no money journal. Admit only completed,
-- scoped command results and their expected movement shape; never trust a bare
-- operation row, arbitrary journal-free command, or a draft journal.
create function app_private.report_stock_movements(b uuid) returns setof public.stock_movements
language sql stable set search_path=pg_catalog,pg_temp as $$
 select m.* from public.stock_movements m
 join public.operations o on o.business_id=m.business_id and o.id=m.operation_id
 where m.business_id=b and (
  exists(select 1 from public.journal_entries e where e.business_id=b and e.operation_id=m.operation_id and e.state='posted')
  or (jsonb_typeof(o.result)='object' and o.result->>'operation_id'=o.id::text and o.result->>'command'=o.command
   and o.result ? 'journal_id' and o.result->'journal_id'='null'::jsonb
   and not exists(select 1 from public.journal_entries e where e.business_id=b and e.operation_id=o.id)
   and o.payload->>'transaction_date'=m.transaction_date::text
   and o.payload->>'catalog_item_id'=m.catalog_item_id::text
   and (
    (o.command in ('stock_adjust','stock_reconcile','opening_stock') and m.value_delta_minor=0
     and o.result->>'total_minor'='0' and o.payload->>'warehouse_id'=m.warehouse_id::text
     and (o.command='stock_reconcile' or to_jsonb(m.quantity_delta_milli)=o.payload->'quantity_milli')
     and (select count(*)=1 from public.stock_movements sibling where sibling.business_id=b and sibling.operation_id=o.id))
    or (o.command='stock_transfer'
     and ((o.payload->>'warehouse_id'=m.warehouse_id::text and m.quantity_delta_milli<0
       and to_jsonb(-m.quantity_delta_milli::numeric)=o.payload->'quantity_milli'
       and (-m.value_delta_minor::numeric)::text=o.result->>'total_minor')
      or (o.payload->>'destination_warehouse_id'=m.warehouse_id::text and m.quantity_delta_milli>0
       and to_jsonb(m.quantity_delta_milli)=o.payload->'quantity_milli'
       and m.value_delta_minor::text=o.result->>'total_minor'))
     and (select count(*)=2 and sum(sibling.quantity_delta_milli::numeric)=0 and sum(sibling.value_delta_minor::numeric)=0
       and count(distinct sibling.warehouse_id)=2
       and bool_and(sibling.catalog_item_id=m.catalog_item_id and sibling.transaction_date=m.transaction_date
        and sibling.warehouse_id::text in (o.payload->>'warehouse_id',o.payload->>'destination_warehouse_id'))
      from public.stock_movements sibling where sibling.business_id=b and sibling.operation_id=o.id))
   ))
 )
$$;
revoke all on function app_private.report_stock_movements(uuid) from public,anon,authenticated;

create function public.cloud_report(p_business_id uuid, p_report text,
 p_start date default null, p_end date default null, p_party_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare
 b uuid:=p_business_id; finish date:=coalesce(p_end,current_date); actor_role text;
 finance boolean; data jsonb; totals jsonb; rows jsonb; period_rows jsonb;
 revenue numeric; costs numeric; expenses numeric; assets numeric; liabilities numeric; equity numeric;
begin
 if auth.uid() is null or not coalesce(app_private.is_member(b),false) then
  raise exception 'Active membership required' using errcode='42501';
 end if;
 select m.role into actor_role from public.business_members m
 where m.business_id=b and m.user_id=auth.uid() and m.active;
 finance:=coalesce(app_private.can_manage(b),false) or actor_role in ('manager','accountant');
 if actor_role is null or actor_role not in ('owner','admin','manager','accountant','member','salesperson') then
  raise exception 'Report access denied' using errcode='42501';
 end if;
 if p_report is null or p_report not in ('sales_summary','purchase_summary','profit_loss','receivables',
  'payables','inventory','party_ledger','financial_account_balances','trial_balance','balance_sheet') then
  raise exception 'Unsupported report' using errcode='22023';
 end if;
 if not finance and p_report not in ('sales_summary','receivables','party_ledger') then
  raise exception 'Financial report role required' using errcode='42501';
 end if;
 if p_start>finish or not isfinite(finish) or (p_start is not null and not isfinite(p_start)) then
  raise exception 'Invalid report date range' using errcode='22023';
 end if;
 if p_party_id is not null and p_report not in ('receivables','payables','party_ledger') then
  raise exception 'Party filter is unsupported for this report' using errcode='22023';
 end if;
 if p_party_id is not null and not (
  exists(select 1 from public.customers c where c.business_id=b and c.id=p_party_id)
  or (finance and exists(select 1 from public.suppliers s where s.business_id=b and s.id=p_party_id))) then
  raise exception 'Party unavailable' using errcode='22023';
 end if;

 if p_report in ('receivables','payables','party_ledger') then
  with lines as (
   select l.*,e.transaction_date,e.created_at,e.source_type,e.reversal_of_id,
    case when l.account_key in ('accounts_payable','customer_advances') then -1 else 1 end normal
   from public.journal_lines l join public.journal_entries e on e.business_id=l.business_id and e.id=l.journal_entry_id
   where l.business_id=b and e.state='posted' and e.transaction_date<=finish
    and l.party_id is not null and (p_party_id is null or l.party_id=p_party_id)
    and (finance or l.party_type='customer')
    and l.account_key=any(case p_report when 'receivables' then array['accounts_receivable','customer_advances']
     when 'payables' then array['accounts_payable','supplier_advances']
     else array['accounts_receivable','customer_advances','accounts_payable','supplier_advances'] end)
  ), balances as (
   select party_type,party_id,account_key,
    coalesce(sum((debit_minor::numeric-credit_minor)*normal) filter(where p_start is not null and transaction_date<p_start),0) opening,
    coalesce(sum(debit_minor::numeric-credit_minor) filter(where p_start is null or transaction_date>=p_start),0) movement,
    sum((debit_minor::numeric-credit_minor)*normal) closing
   from lines group by party_type,party_id,account_key
  ), running as (
   select *,sum(debit_minor::numeric-credit_minor) over(partition by party_type,party_id,account_key
    order by transaction_date,created_at,journal_entry_id,id rows unbounded preceding) running_balance from lines
  ) select jsonb_build_object('balances',coalesce((select jsonb_agg(jsonb_build_object(
   'party_type',party_type,'party_id',party_id,'account_key',account_key,'opening_minor',opening::text,
   'movement_debit_minus_credit_minor',movement::text,'balance_minor',closing::text) order by party_type,party_id,account_key) from balances),'[]'::jsonb),
   'ledger',case when p_report='party_ledger' then coalesce((select jsonb_agg(jsonb_build_object(
    'id',id,'journal_id',journal_entry_id,'date',transaction_date,'source_type',source_type,'reversal_of_id',reversal_of_id,
    'party_type',party_type,'party_id',party_id,'account_key',account_key,'debit_minor',debit_minor::text,
    'credit_minor',credit_minor::text,'running_debit_minus_credit_minor',running_balance::text)
    order by transaction_date,created_at,journal_entry_id,id) from running where p_start is null or transaction_date>=p_start),'[]'::jsonb) else '[]'::jsonb end) into data;
 elsif p_report='inventory' then
  if exists(with valid as materialized (select id from app_private.report_stock_movements(b))
   select 1 from public.stock_movements m where m.business_id=b and m.transaction_date<=finish
    and not exists(select 1 from valid where valid.id=m.id)) then
   raise exception 'Inventory has movements without authoritative completed attribution' using errcode='0A000';
  end if;
  -- Quantities/carrying values include completed journal-free stock commands.
  select jsonb_build_object('stocks',coalesce(jsonb_agg(jsonb_build_object('catalog_item_id',catalog_item_id,
   'warehouse_id',warehouse_id,'quantity_milli',quantity::text,'value_minor',value::text)
   order by catalog_item_id,warehouse_id),'[]'::jsonb),'value_minor',coalesce(sum(value),0)::text) into data
  from (select m.catalog_item_id,m.warehouse_id,sum(m.quantity_delta_milli::numeric) quantity,sum(m.value_delta_minor::numeric) value
   from app_private.report_stock_movements(b) m where m.transaction_date<=finish
   group by m.catalog_item_id,m.warehouse_id) s;
 elsif p_report='financial_account_balances' then
  if not exists(select 1 from pg_attribute where attrelid='public.journal_lines'::regclass
    and attname='financial_account_id' and not attisdropped) then
   raise exception 'Per-account reporting requires financial migration 005' using errcode='0A000';
  end if;
  select jsonb_build_object('accounts',coalesce(jsonb_agg(jsonb_build_object('financial_account_id',id,'name',name,
   'opening_minor',opening::text,'debit_minor',debit::text,'credit_minor',credit::text,'balance_minor',balance::text) order by id),'[]'::jsonb)) into data
  from (select f.id,f.name,
   coalesce(sum(l.debit_minor::numeric-l.credit_minor) filter(where p_start is not null and e.transaction_date<p_start),0) opening,
   coalesce(sum(l.debit_minor::numeric) filter(where p_start is null or e.transaction_date>=p_start),0) debit,
   coalesce(sum(l.credit_minor::numeric) filter(where p_start is null or e.transaction_date>=p_start),0) credit,
   coalesce(sum(l.debit_minor::numeric-l.credit_minor),0) balance
   from public.financial_accounts f left join (public.journal_lines l join public.journal_entries e
    on e.business_id=l.business_id and e.id=l.journal_entry_id and e.state='posted' and e.transaction_date<=finish)
    on l.business_id=f.business_id and l.financial_account_id=f.id and l.account_key='cash'
   where f.business_id=b group by f.id,f.name) a;
 else
  with amounts as (
   select l.account_key,sum(l.debit_minor::numeric) debit,sum(l.credit_minor::numeric) credit,
    coalesce(sum(l.debit_minor::numeric) filter(where p_start is null or e.transaction_date>=p_start),0) period_debit,
    coalesce(sum(l.credit_minor::numeric) filter(where p_start is null or e.transaction_date>=p_start),0) period_credit
   from public.journal_lines l join public.journal_entries e on e.business_id=l.business_id and e.id=l.journal_entry_id
   where l.business_id=b and e.state='posted' and e.transaction_date<=finish
   group by l.account_key
  ), accounts as (
   select a.key,coalesce(t.debit,0) debit,coalesce(t.credit,0) credit,
    coalesce(t.period_debit,0) pd,coalesce(t.period_credit,0) pc
   from public.ledger_accounts a left join amounts t on t.account_key=a.key where a.business_id=b
  ) select
   coalesce(jsonb_agg(jsonb_build_object('key',key,'debit_minor',debit::text,'credit_minor',credit::text,
    'balance_minor',(debit-credit)::text) order by key),'[]'::jsonb),
   coalesce(jsonb_agg(jsonb_build_object('key',key,'debit_minor',pd::text,'credit_minor',pc::text,
    'balance_minor',(pd-pc)::text) order by key),'[]'::jsonb),
   jsonb_build_object('sales_minor',coalesce(sum(pc-pd) filter(where key in ('sales_revenue','service_revenue')),0)::text,
    'sales_returns_minor',coalesce(sum(pd-pc) filter(where key='sales_returns'),0)::text,
    'purchase_minor',coalesce(sum(pd-pc) filter(where key='accounts_payable'),0)::text,
    'debit_minor',coalesce(sum(debit),0)::text,'credit_minor',coalesce(sum(credit),0)::text),
   coalesce(sum(pc-pd) filter(where key in ('sales_revenue','service_revenue','sales_returns','other_income')),0),
   coalesce(sum(pd-pc) filter(where key='cost_of_goods_sold'),0),coalesce(sum(pd-pc) filter(where key in ('expense','inventory_losses')),0),
   coalesce(sum(debit-credit) filter(where key in ('cash','inventory','accounts_receivable','supplier_advances')),0),
   coalesce(sum(credit-debit) filter(where key in ('accounts_payable','customer_advances','sales_tax_payable')),0),
   coalesce(sum(credit-debit) filter(where key in ('owner_equity','sales_revenue','service_revenue','sales_returns','cost_of_goods_sold','expense','inventory_losses','other_income')),0)
   into rows,period_rows,totals,revenue,costs,expenses,assets,liabilities,equity from accounts;
  if p_report='sales_summary' then
   data:=jsonb_build_object('sales_minor',totals->>'sales_minor','returns_minor',totals->>'sales_returns_minor',
    'net_sales_minor',((totals->>'sales_minor')::numeric-(totals->>'sales_returns_minor')::numeric)::text);
  elsif p_report='purchase_summary' then
   -- The AP control also contains settlements/openings; purchase activity is selected by source.
   select jsonb_build_object('purchase_minor',coalesce(sum(l.credit_minor::numeric-l.debit_minor),0)::text) into data
    from public.journal_lines l join public.journal_entries e on e.business_id=l.business_id and e.id=l.journal_entry_id
    where l.business_id=b and e.state='posted' and l.account_key in ('accounts_payable','supplier_advances')
     and (e.source_type in ('purchase','purchase_return') or exists(select 1 from public.journal_entries original
      where original.business_id=b and original.id=e.reversal_of_id and original.source_type in ('purchase','purchase_return')))
     and e.transaction_date<=finish and (p_start is null or e.transaction_date>=p_start);
  elsif p_report='profit_loss' then
   data:=jsonb_build_object('revenue_minor',revenue::text,'cost_of_goods_sold_minor',costs::text,
    'gross_profit_minor',(revenue-costs)::text,'expense_minor',expenses::text,'profit_minor',(revenue-costs-expenses)::text);
  elsif p_report='trial_balance' then
   data:=jsonb_build_object('accounts',rows,'period',period_rows,'debit_minor',totals->>'debit_minor',
    'credit_minor',totals->>'credit_minor','difference_minor',((totals->>'debit_minor')::numeric-(totals->>'credit_minor')::numeric)::text);
  else
   data:=jsonb_build_object('accounts',rows,'assets_minor',assets::text,'liabilities_minor',liabilities::text,
    'equity_including_accumulated_profit_minor',equity::text,'difference_minor',(assets-liabilities-equity)::text);
  end if;
 end if;
 return jsonb_build_object('version',1,'business_id',b,'report',p_report,'start',p_start,'end',finish,
  'party_id',p_party_id,'integer_encoding','decimal_string','data',data);
end $$;

create function public.reconcile_business(p_business_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare b uuid:=p_business_id; checks jsonb; failures jsonb; unsupported jsonb:='[]'; per_account boolean; complex_parties boolean;
begin
 if auth.uid() is null or not coalesce(app_private.is_member(b),false)
  or not coalesce(app_private.can_manage(b),false) then
  raise exception 'Active owner or admin required' using errcode='42501';
 end if;
 select exists(select 1 from pg_attribute where attrelid='public.journal_lines'::regclass
  and attname='financial_account_id' and not attisdropped) into per_account;
 -- Unknown accounting extensions must be visible as incomplete diagnostics.
 select exists(select 1 from public.journal_entries e where e.business_id=b and e.state='posted'
  and e.reversal_of_id is not null and exists(
   select 1 from public.journal_lines l where l.business_id=b and l.journal_entry_id=e.reversal_of_id
    and l.party_id is not null)) into complex_parties;
 if not per_account then unsupported:=unsupported||jsonb_build_array(jsonb_build_object('check','financial_account_attribution',
  'reason','Requires migration 005 journal_lines.financial_account_id')); end if;
 if complex_parties then unsupported:=unsupported||jsonb_build_array(jsonb_build_object('check','party_controls',
  'reason','Extended party corrections require their document settlement semantics; base reconstruction is not asserted')); end if;

 with posted as materialized (
  select * from public.journal_entries where business_id=b and state='posted'
 ), lines as materialized (
  select l.* from public.journal_lines l join posted e on e.business_id=l.business_id and e.id=l.journal_entry_id
 ), docs as materialized (
  select d.* from public.financial_documents d join posted e on e.business_id=d.business_id and e.operation_id=d.operation_id
  where d.business_id=b and d.state='posted'
 ), paid as materialized (
  select p.* from public.payments p join posted e on e.business_id=p.business_id and e.operation_id=p.operation_id where p.business_id=b
 ), allocated as (
  select a.document_id,sum(a.amount_minor::numeric) amount from public.payment_allocations a
   join paid p on p.business_id=a.business_id and p.id=a.payment_id where a.business_id=b group by a.document_id
 ), returns as (
  select original_id,sum(total_minor::numeric) amount from docs where kind in ('sales_return','purchase_return') group by original_id
 ), document_debt as (
  select d.*,coalesce(a.amount,0) allocated,coalesce(r.amount,0) returned,
   greatest(d.total_minor::numeric-coalesce(a.amount,0)-coalesce(r.amount,0),0) outstanding
  from docs d left join allocated a on a.document_id=d.id left join returns r on r.original_id=d.id
 ), expected_parts as (
  select party_type,party_id,case when party_type='customer' then 'accounts_receivable' else 'accounts_payable' end account_key,
   outstanding amount from document_debt where kind in ('invoice','purchase')
  union all
  select d.party_type,d.party_id,case when d.party_type='customer' then 'accounts_receivable' else 'accounts_payable' end,
   d.total_minor::numeric-coalesce((select sum(p.amount_minor::numeric) from paid p where p.opening_id=d.id and p.kind='opening_settlement'),0)
   from docs d where d.kind='opening' and d.total_minor>0
  union all
  select party_type,party_id,case when party_type='customer' then 'customer_advances' else 'supplier_advances' end,
   -total_minor::numeric from docs where kind='opening' and total_minor<0
  union all
  select p.party_type,p.party_id,case when p.party_type='customer' then 'customer_advances' else 'supplier_advances' end,
   case when p.kind in ('refund','advance_application') then -p.amount_minor::numeric else p.amount_minor::numeric-
    coalesce((select sum(a.amount_minor::numeric) from public.payment_allocations a where a.business_id=b and a.payment_id=p.id),0) end
   from paid p where p.kind in ('receipt','supplier_payment','refund','advance_application')
  union all
  select party_type,party_id,case when party_type='customer' then 'customer_advances' else 'supplier_advances' end,
   greatest(returned+allocated-total_minor::numeric,0) from document_debt where kind in ('invoice','purchase')
 ), expected as (
  select party_type,party_id,account_key,sum(amount) amount from expected_parts group by party_type,party_id,account_key
 ), actual as (
  select party_type,party_id,account_key,sum((debit_minor::numeric-credit_minor)*
   case when account_key in ('accounts_payable','customer_advances') then -1 else 1 end) amount
   from lines where account_key in ('accounts_receivable','accounts_payable','customer_advances','supplier_advances')
   group by party_type,party_id,account_key
  ), valid_movements as materialized (
   select * from app_private.report_stock_movements(b)
  ), movements as (
  select m.catalog_item_id,m.warehouse_id,sum(m.quantity_delta_milli::numeric) quantity,sum(m.value_delta_minor::numeric) value
    from valid_movements m group by m.catalog_item_id,m.warehouse_id
 ), issues as (
  select 'posted_journal_balance' code,jsonb_build_object('journal_id',e.id,'debit_minor',coalesce(sum(l.debit_minor::numeric),0)::text,
   'credit_minor',coalesce(sum(l.credit_minor::numeric),0)::text) detail
   from posted e left join lines l on l.journal_entry_id=e.id group by e.id
   having coalesce(sum(l.debit_minor::numeric),0)<=0 or sum(l.debit_minor::numeric) is distinct from sum(l.credit_minor::numeric)
  union all
  select 'draft_journals',jsonb_build_object('journal_id',id) from public.journal_entries where business_id=b and state<>'posted'
  union all
  select 'party_controls',jsonb_build_object('party_type',coalesce(x.party_type,y.party_type),'party_id',coalesce(x.party_id,y.party_id),
   'account_key',coalesce(x.account_key,y.account_key),'expected_minor',coalesce(x.amount,0)::text,'actual_minor',coalesce(y.amount,0)::text,
   'difference_minor',(coalesce(y.amount,0)-coalesce(x.amount,0))::text)
   from expected x full join actual y using(party_type,party_id,account_key)
   where not complex_parties and coalesce(x.amount,0)<>coalesce(y.amount,0)
  union all
  select 'negative_party_balance',jsonb_build_object('party_type',party_type,'party_id',party_id,
   'account_key',account_key,'balance_minor',amount::text) from actual where amount<0
  union all
  select 'stock_cache',jsonb_build_object('catalog_item_id',coalesce(m.catalog_item_id,s.catalog_item_id),
   'warehouse_id',coalesce(m.warehouse_id,s.warehouse_id),'movement_quantity_milli',coalesce(m.quantity,0)::text,
   'cached_quantity_milli',coalesce(s.quantity_milli,0)::text,'movement_value_minor',coalesce(m.value,0)::text,
   'cached_value_minor',coalesce(s.inventory_value_minor,0)::text)
   from movements m full join (select * from public.stock_balances where business_id=b) s using(catalog_item_id,warehouse_id)
   where coalesce(m.quantity,0)<>coalesce(s.quantity_milli,0) or coalesce(m.value,0)<>coalesce(s.inventory_value_minor,0)
  union all
  select 'inventory_control',jsonb_build_object('movement_value_minor',m.amount::text,'ledger_value_minor',l.amount::text,
   'difference_minor',(l.amount-m.amount)::text)
   from (select coalesce(sum(value),0) amount from movements) m cross join
    (select coalesce(sum(debit_minor::numeric-credit_minor),0) amount from lines where account_key='inventory') l where m.amount<>l.amount
  union all
  select 'allocation_integrity',jsonb_build_object('allocation_id',a.id,'payment_id',a.payment_id,'document_id',a.document_id)
   from public.payment_allocations a left join paid p on p.id=a.payment_id left join docs d on d.id=a.document_id
   where a.business_id=b and (p.id is null or d.id is null or p.party_id is distinct from d.party_id
    or p.party_type is distinct from d.party_type or d.kind<>case when p.party_type='customer' then 'invoice' else 'purchase' end
    or p.kind not in ('receipt','supplier_payment','advance_application') or p.transaction_date<d.transaction_date or a.amount_minor<=0)
  union all
  select 'payment_allocation_total',jsonb_build_object('payment_id',p.id,'amount_minor',p.amount_minor::text,
   'allocated_minor',coalesce(sum(a.amount_minor::numeric),0)::text)
   from paid p left join public.payment_allocations a on a.business_id=b and a.payment_id=p.id group by p.id,p.amount_minor,p.kind
   having coalesce(sum(a.amount_minor::numeric),0)>p.amount_minor
    or (p.kind='advance_application' and coalesce(sum(a.amount_minor::numeric),0)<>p.amount_minor)
  union all
  select 'document_overallocated',jsonb_build_object('document_id',d.id,'total_minor',d.total_minor::text,'allocated_minor',d.allocated::text)
   from document_debt d where d.kind in ('invoice','purchase') and d.allocated>d.total_minor
  union all
  select 'return_integrity',jsonb_build_object('document_id',d.id,'original_id',d.original_id)
   from docs d left join docs o on o.id=d.original_id where d.kind in ('sales_return','purchase_return') and
    (o.id is null or o.kind<>case when d.kind='sales_return' then 'invoice' else 'purchase' end
     or d.party_id is distinct from o.party_id or d.party_type is distinct from o.party_type or d.transaction_date<o.transaction_date)
  union all
  select 'return_quantities',jsonb_build_object('original_item_id',o.id,'original_quantity_milli',o.quantity_milli::text,
   'returned_quantity_milli',sum(i.quantity_milli::numeric)::text)
   from public.financial_document_items o join public.financial_document_items i on i.business_id=b and i.original_item_id=o.id
    join docs d on d.id=i.document_id where o.business_id=b group by o.id,o.quantity_milli having sum(i.quantity_milli::numeric)>o.quantity_milli
  union all
  select 'return_item_reference',jsonb_build_object('item_id',i.id) from public.financial_document_items i
   join docs d on d.id=i.document_id left join public.financial_document_items o on o.business_id=b and o.id=i.original_item_id
   where i.business_id=b and d.kind in ('sales_return','purchase_return') and (o.id is null or o.document_id is distinct from d.original_id or o.catalog_item_id<>i.catalog_item_id)
  union all
  select 'scoped_references',jsonb_build_object('table','journal_lines','id',l.id) from lines l where
   (l.party_type='customer' and not exists(select 1 from public.customers c where c.business_id=b and c.id=l.party_id)) or
   (l.party_type='supplier' and not exists(select 1 from public.suppliers s where s.business_id=b and s.id=l.party_id)) or
   not exists(select 1 from public.ledger_accounts a where a.business_id=b and a.key=l.account_key)
  union all
  select 'scoped_references',jsonb_build_object('table','financial_documents','id',d.id) from docs d where
   (d.party_type='customer' and not exists(select 1 from public.customers c where c.business_id=b and c.id=d.party_id)) or
   (d.party_type='supplier' and not exists(select 1 from public.suppliers s where s.business_id=b and s.id=d.party_id))
  union all
  select 'scoped_references',jsonb_build_object('table','payments','id',p.id) from paid p where
   (p.party_type='customer' and not exists(select 1 from public.customers c where c.business_id=b and c.id=p.party_id)) or
   (p.party_type='supplier' and not exists(select 1 from public.suppliers s where s.business_id=b and s.id=p.party_id)) or
   (p.financial_account_id is not null and not exists(select 1 from public.financial_accounts f where f.business_id=b and f.id=p.financial_account_id))
  union all
  select 'opening_reference',jsonb_build_object('payment_id',p.id,'opening_id',p.opening_id) from paid p
   left join docs d on d.id=p.opening_id where (p.kind='opening_settlement' or p.opening_id is not null) and
   (d.id is null or d.kind<>'opening' or d.party_type is distinct from p.party_type or d.party_id is distinct from p.party_id
    or p.transaction_date<d.transaction_date or (p.kind='opening_settlement') is distinct from (d.total_minor>0)
    or p.kind not in ('opening_settlement','advance_application','refund'))
  union all
  select 'opening_exhausted',jsonb_build_object('opening_id',d.id,'opening_minor',d.total_minor::text,
   'used_minor',sum(p.amount_minor::numeric)::text) from docs d join paid p on p.opening_id=d.id
   where d.kind='opening' group by d.id,d.total_minor having sum(p.amount_minor::numeric)>abs(d.total_minor::numeric)
  union all
   select 'unposted_sources',jsonb_build_object('table','stock_movements','id',m.id,'operation_id',m.operation_id,
    'reason','No posted journal or valid completed journal-free stock command') from public.stock_movements m
    where m.business_id=b and not exists(select 1 from valid_movements valid where valid.id=m.id)
  union all
  select 'unposted_sources',jsonb_build_object('table','financial_documents','id',d.id) from public.financial_documents d
   where d.business_id=b and not exists(select 1 from posted e where e.operation_id=d.operation_id)
  union all
  select 'unposted_sources',jsonb_build_object('table','payments','id',p.id) from public.payments p
   where p.business_id=b and not exists(select 1 from posted e where e.operation_id=p.operation_id)
  union all
  select 'duplicate_corrections',jsonb_build_object('original_journal_id',reversal_of_id,'count',count(*)::text)
   from posted where reversal_of_id is not null group by reversal_of_id having count(*)>1
  union all
  select 'correction_reference',jsonb_build_object('journal_id',e.id,'original_journal_id',e.reversal_of_id)
   from posted e left join posted o on o.id=e.reversal_of_id where e.reversal_of_id is not null
   and (o.id is null or o.reversal_of_id is not null or e.transaction_date<o.transaction_date)
  union all
  select 'correction_amounts',jsonb_build_object('journal_id',e.id,'original_journal_id',e.reversal_of_id)
   from posted e where e.reversal_of_id is not null and exists(
    select 1 from (
     select l.account_key,l.party_type,l.party_id,to_jsonb(l)->>'financial_account_id' account_id,
      sum(l.debit_minor::numeric-l.credit_minor) amount from lines l
      where l.journal_entry_id in (e.id,e.reversal_of_id)
      group by l.account_key,l.party_type,l.party_id,to_jsonb(l)->>'financial_account_id'
    ) net where net.amount<>0)
 ), codes as (
  select unnest(array['posted_journal_balance','draft_journals','party_controls','negative_party_balance','stock_cache','inventory_control',
   'allocation_integrity','payment_allocation_total','document_overallocated','return_integrity','return_quantities',
   'return_item_reference','scoped_references','opening_reference','opening_exhausted','unposted_sources',
   'duplicate_corrections','correction_reference','correction_amounts']) code
 ) select coalesce((select jsonb_agg(jsonb_build_object('check',code,'detail',detail) order by code,detail::text) from issues),'[]'::jsonb),
  (select jsonb_agg(jsonb_build_object('check',c.code,'status',case when c.code='party_controls' and complex_parties then 'unsupported'
   when exists(select 1 from issues i where i.code=c.code) then 'failed' else 'passed' end,
   'issue_count',(select count(*)::text from issues i where i.code=c.code)) order by c.code) from codes c)
  into failures,checks;
 if per_account then
  select failures||coalesce(jsonb_agg(jsonb_build_object('check','financial_account_attribution','detail',jsonb_build_object('line_id',l.id))),'[]'::jsonb)
   into failures from public.journal_lines l join public.journal_entries e on e.business_id=l.business_id and e.id=l.journal_entry_id
   where l.business_id=b and e.state='posted' and ((l.account_key='cash' and (l.financial_account_id is null or
    not exists(select 1 from public.financial_accounts f where f.business_id=b and f.id=l.financial_account_id)))
    or (l.account_key<>'cash' and l.financial_account_id is not null));
 end if;
 checks:=checks||jsonb_build_array(jsonb_build_object('check','financial_account_attribution','status',case when not per_account then 'unsupported'
  when exists(select 1 from jsonb_array_elements(failures) x where x->>'check'='financial_account_attribution') then 'failed' else 'passed' end,
  'issue_count',(select count(*)::text from jsonb_array_elements(failures) x where x->>'check'='financial_account_attribution')));
 return jsonb_build_object('version',1,'business_id',b,'integer_encoding','decimal_string',
  'status',case when jsonb_array_length(failures)>0 then 'failed' when jsonb_array_length(unsupported)>0 then 'incomplete' else 'passed' end,
  'ok',jsonb_array_length(failures)=0 and jsonb_array_length(unsupported)=0,'checks',checks,'issues',failures,'unsupported',unsupported);
end $$;

revoke all on function public.reconcile_business(uuid) from public,anon,authenticated;
grant execute on function public.reconcile_business(uuid) to authenticated;
revoke all on function public.cloud_report(uuid,text,date,date,uuid) from public,anon,authenticated;
grant execute on function public.cloud_report(uuid,text,date,date,uuid) to authenticated;
commit;
