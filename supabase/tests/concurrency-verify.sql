begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', :'actor', true) as actor_claim,
 set_config('request.jwt.claim.role','authenticated',true) as role_claim,
 set_config('test.business', :'business',true) as business,
 set_config('test.sale1', :'sale1',true) as sale1,
 set_config('test.sale2', :'sale2',true) as sale2,
 set_config('test.retry', :'retry',true) as retry \gset
do $$
declare
 b uuid:=current_setting('test.business')::uuid;
 s1 uuid:=current_setting('test.sale1')::uuid;
 s2 uuid:=current_setting('test.sale2')::uuid;
 r uuid:=current_setting('test.retry')::uuid;
begin
 if current_user<>'authenticated' or auth.uid() is null or
    not exists(select 1 from public.business_members where business_id=b and user_id=auth.uid() and active) then
  raise exception 'Actor membership assertion failed';
 end if;
 if (select count(*) from public.operations where business_id=b)<>4 or
    (select count(*) from public.operations where business_id=b and id=s1 and command='invoice')<>1 or
    exists(select 1 from public.operations where business_id=b and id=s2) or
    (select count(*) from public.operations where business_id=b and id=r and command='owner_contribution')<>1 then
  raise exception 'Expected setup, purchase, one sale and exactly one retry operation';
 end if;
 if (select count(*) from public.journal_entries where business_id=b)<>3 or
    (select count(*) from public.journal_entries where business_id=b and operation_id=s1)<>1 or
    (select count(*) from public.journal_entries where business_id=b and operation_id=r)<>1 or
    exists(select 1 from public.journal_entries where business_id=b and operation_id=s2) then
  raise exception 'Exactly one journal per committed financial operation required';
 end if;
 if (select count(*) from public.financial_documents where business_id=b)<>2 or
    (select count(*) from public.financial_document_items where business_id=b)<>2 or
    (select count(*) from public.stock_movements where business_id=b)<>2 or
    (select count(*) from public.stock_balances where business_id=b and quantity_milli=1000 and inventory_value_minor=10)<>1 then
  raise exception 'Rejected sale leaked writes or stock did not reconcile';
 end if;
 if exists(select 1 from public.operations where business_id=b and (actor_user_id<>auth.uid() or result is null)) or
    exists(select 1 from public.journal_entries where business_id=b and (actor_user_id<>auth.uid() or state<>'posted')) or
    exists(select 1 from public.journal_entries e left join public.journal_lines l
      on l.business_id=e.business_id and l.journal_entry_id=e.id where e.business_id=b
      group by e.id having sum(l.debit_minor) is distinct from sum(l.credit_minor)) or
    (select sum(debit_minor-credit_minor) from public.journal_lines where business_id=b and account_key='cash')<>123 or
    (select sum(quantity_delta_milli) from public.stock_movements where business_id=b)<>1000 or
    (select sum(value_delta_minor) from public.stock_movements where business_id=b)<>10 then
  raise exception 'Actor, journal balance, exactly-once cash, or movement reconciliation failed';
 end if;
end $$;
rollback;
