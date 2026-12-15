-- Both worker processes execute the actual RPC as authenticated with a real actor.
begin;
select set_config('application_name', :'application', true) as application_name \gset
set local role authenticated;
select set_config('request.jwt.claim.sub', :'actor', true) as actor_claim,
 set_config('request.jwt.claim.role','authenticated',true) as role_claim \gset
do $$ begin
 if current_user <> 'authenticated' or auth.uid() is null then
  raise exception 'Authenticated worker actor is required';
 end if;
end $$;
\if :inventory
select public.post_command(:'business',:'operation','invoice',
 jsonb_build_object('transaction_date','2026-12-04','party_id',:'customer','warehouse_id',:'warehouse',
 'items',jsonb_build_array(jsonb_build_object('catalog_item_id',:'item','quantity_milli',4000,'unit_price_minor',20)))) as result \gset
\else
select public.post_command(:'business',:'retry','owner_contribution',
 jsonb_build_object('transaction_date','2026-12-04','amount_minor',123,
 'financial_account_id',(select id from public.financial_accounts where business_id=:'business'))) as result \gset
\endif
\if :hold
-- The runner must observe the second backend blocked by this backend before commit.
select pg_sleep(8) as held \gset
\endif
commit;
select :'result'::jsonb;
