-- Phase 4C: give every synchronized financial document line an independent,
-- client supplied identity while preserving v1 receipts for old prepared work.
begin;

alter table public.financial_document_items add column client_line_id uuid;
alter table public.financial_document_items
  drop constraint financial_document_items_document_id_catalog_item_id_key;
create unique index financial_document_items_client_line_unique
  on public.financial_document_items(document_id,client_line_id) where client_line_id is not null;

-- A v1 receipt is immutable except for this one additive protocol marker. The
-- server upgrades it in the same transaction that first returns a v2 receipt.
create function app_private.sync_receipt_version_upgrade() returns trigger
 language plpgsql set search_path=pg_catalog as $$
begin
 if app_private.has_sync_command_context(old.business_id)
  and old.receipt->>'receiptVersion'='1' and new.receipt->>'receiptVersion'='2'
  and old.receipt->'accountId'=new.receipt->'accountId' and old.receipt->'businessId'=new.receipt->'businessId'
  and old.receipt->'operationId'=new.receipt->'operationId' and old.receipt->'command'=new.receipt->'command'
  and old.receipt->'payload'=new.receipt->'payload' and old.receipt->'envelope'=new.receipt->'envelope'
  and old.receipt->'result'=new.receipt->'result' and old.receipt->'serverRevision'=new.receipt->'serverRevision'
  and old.receipt->'identityVersion'='2'::jsonb and new.receipt->'identityVersion'='2'::jsonb
  and old.receipt->'identities'=new.receipt->'identities'
  and old.business_id=new.business_id and old.operation_id=new.operation_id and old.actor_user_id=new.actor_user_id
  and old.device_id=new.device_id and old.device_generation=new.device_generation and old.command=new.command
  and old.payload=new.payload and old.envelope=new.envelope and old.created_at=new.created_at then return new; end if;
 raise exception 'Financial history is append-only';
end $$;
drop trigger sync_receipt_immutable on app_private.sync_command_receipts;
create trigger sync_receipt_immutable before update or delete on app_private.sync_command_receipts
 for each row execute function app_private.sync_receipt_version_upgrade();
revoke all on function app_private.sync_receipt_version_upgrade() from public,anon,authenticated,service_role;

create or replace function app_private.financial_price_document(p jsonb) returns jsonb
 language plpgsql immutable set search_path=pg_catalog as $$
declare
 line jsonb; d jsonb; charge jsonb; priced jsonb:='[]'; final_lines jsonb:='[]'; weights jsonb:='[]'; allocation jsonb;
 q bigint; price bigint; gross bigint; discount bigint; rate bigint; eligible bigint; part bigint; taxable bigint; tax bigint; line_total bigint;
 document_discount bigint; eligible_total bigint:=0; gross_total bigint:=0; item_discount_total bigint:=0;
 subtotal bigint:=0; tax_total bigint:=0; total bigint:=0; shipping bigint:=0; charges bigint:=0; charge_tax bigint:=0;
 inclusive boolean; line_key text; allocation_key text;
begin
 if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items')=0 then raise exception 'Items required'; end if;
 if exists(select 1 from jsonb_array_elements(p->'items') x where x ? 'line_id' and (x->>'line_id')!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then raise exception 'Valid line_id required'; end if;
 if (select count(*)<>count(distinct coalesce(x->>'line_id',(x->>'catalog_item_id')::uuid::text)) from jsonb_array_elements(p->'items') x) then raise exception 'Unique document line identities required'; end if;
 if exists(select 1 from jsonb_array_elements(p->'items') x group by x->>'catalog_item_id' having count(*)>1 and bool_or(not(x ? 'line_id'))) then raise exception 'Duplicate catalog items require line_id'; end if;
 for line in select value from jsonb_array_elements(p->'items') order by coalesce(value->>'line_id',(value->>'catalog_item_id')::uuid::text) collate "C" loop
  perform app_private.financial_keys(line,array['line_id','catalog_item_id','quantity_milli','unit_price_minor','discount_minor','discount_bps','discount','tax_rate_bps','tax_inclusive']);
  if line->>'catalog_item_id' is null then raise exception 'Catalog item required'; end if;
  line_key:=coalesce(line->>'line_id',(line->>'catalog_item_id')::uuid::text);
  allocation_key:=case when line->>'line_id' is null then (line->>'catalog_item_id')::uuid::text else (line->>'catalog_item_id')::uuid::text||':'||line_key end;
  q:=app_private.financial_int(line,'quantity_milli',1); price:=app_private.financial_int(line,'unit_price_minor');
  gross:=app_private.financial_safe(round(price::numeric*q/1000));
  if (line ? 'discount_minor')::integer+(line ? 'discount_bps')::integer+(line ? 'discount')::integer>1 then raise exception 'Choose one line discount representation'; end if;
  discount:=0;
  if line ? 'discount_minor' then discount:=app_private.financial_int(line,'discount_minor');
  elsif line ? 'discount_bps' then
   rate:=app_private.financial_int(line,'discount_bps'); if rate>10000 then raise exception 'Invalid discount percentage'; end if;
   discount:=app_private.financial_safe(round(gross::numeric*rate/10000));
  elsif line ? 'discount' then
   d:=line->'discount'; perform app_private.financial_keys(d,array['kind','value']); rate:=app_private.financial_int(d,'value');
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
  weights:=weights||jsonb_build_array(jsonb_build_object('id',allocation_key,'weight',eligible));
  priced:=priced||jsonb_build_array(jsonb_build_object('line_id',line->'line_id','catalog_item_id',(line->>'catalog_item_id')::uuid::text,
   'allocation_key',allocation_key,'quantity_milli',q,'unit_price_minor',price,'gross_minor',gross,'item_discount_minor',discount,'tax_rate_bps',rate,'tax_inclusive',inclusive));
  eligible_total:=app_private.financial_safe(eligible_total::numeric+eligible);
  gross_total:=app_private.financial_safe(gross_total::numeric+gross); item_discount_total:=app_private.financial_safe(item_discount_total::numeric+discount);
 end loop;
 if p ? 'document_discount_minor' and p ? 'invoice_discount_minor' then raise exception 'Choose one document discount field'; end if;
 document_discount:=app_private.financial_int(jsonb_build_object('n',coalesce(p->'document_discount_minor',p->'invoice_discount_minor','0')),'n');
 if document_discount>eligible_total then raise exception 'Document discount exceeds eligible value'; end if;
 allocation:=app_private.financial_allocate(document_discount,weights);
 for line in select value from jsonb_array_elements(priced) loop
  part:=(allocation->>(line->>'allocation_key'))::bigint;
  eligible:=(line->>'gross_minor')::bigint-(line->>'item_discount_minor')::bigint-part;
  rate:=(line->>'tax_rate_bps')::bigint; inclusive:=(line->>'tax_inclusive')::boolean;
  tax:=app_private.financial_safe(round(eligible::numeric*rate/case when inclusive then 10000+rate else 10000 end));
  taxable:=eligible-case when inclusive then tax else 0 end; line_total:=app_private.financial_safe(taxable::numeric+tax);
  final_lines:=final_lines||jsonb_build_array(line||jsonb_build_object('document_discount_minor',part,'subtotal_minor',taxable,'tax_minor',tax,'total_minor',line_total));
  subtotal:=app_private.financial_safe(subtotal::numeric+taxable); tax_total:=app_private.financial_safe(tax_total::numeric+tax); total:=app_private.financial_safe(total::numeric+line_total);
 end loop;
 if p ? 'shipping' and p ? 'shipping_minor' then raise exception 'Choose one shipping representation'; end if;
 charge:=app_private.financial_charge(coalesce(p->'shipping',jsonb_build_object('amount_minor',coalesce(p->'shipping_minor','0'))));
 shipping:=(charge->>'total_minor')::bigint; charge_tax:=(charge->>'tax_minor')::bigint;
 if p ? 'additional_charges' and p ? 'charges_minor' then raise exception 'Choose one charges representation'; end if;
 if p ? 'additional_charges' and jsonb_typeof(p->'additional_charges') is distinct from 'array' then raise exception 'Additional charges must be an array'; end if;
 for d in select value from jsonb_array_elements(coalesce(p->'additional_charges',jsonb_build_array(jsonb_build_object('amount_minor',coalesce(p->'charges_minor','0'))))) loop
  charge:=app_private.financial_charge(d); charges:=app_private.financial_safe(charges::numeric+(charge->>'total_minor')::bigint);
  charge_tax:=app_private.financial_safe(charge_tax::numeric+(charge->>'tax_minor')::bigint);
 end loop;
 total:=app_private.financial_safe(total::numeric+shipping+charges);
 if total<=0 then raise exception 'Invalid document total'; end if;
 return jsonb_build_object('items',final_lines,'gross_minor',gross_total,'item_discount_minor',item_discount_total,'document_discount_minor',document_discount,
  'subtotal_minor',subtotal,'tax_minor',app_private.financial_safe(tax_total::numeric+charge_tax),'shipping_minor',shipping,'charges_minor',charges,'charge_tax_minor',charge_tax,'total_minor',total);
end $$;

create or replace function app_private.financial_post_priced_document(b uuid,op uuid,cmd text,p jsonb) returns jsonb
 language plpgsql set search_path=pg_catalog as $$
declare
 priced jsonb; line jsonb; parts jsonb:='[]'; landed jsonb:='{}'; ids jsonb:='[]'; pricing_payload jsonb:=p; enriched_items jsonb:='[]';
 entity uuid:=gen_random_uuid(); j uuid; item uuid; item_row uuid; party uuid; wh uuid; dt date; pt text; item_kind text;
 q bigint; amount bigint; total bigint; cost bigint:=0; line_cost bigint; landed_cost bigint; line_total bigint; default_rate bigint; line_key text;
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
   where c.business_id=b and c.child_operation_id=op and c.command='invoice' and parent.command='cash_sale' and parent.result is null) then raise exception 'Walk-in invoices require atomic cash_sale'; end if;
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
 if cmd='purchase' and ((priced->>'shipping_minor')::bigint+(priced->>'charges_minor')::bigint)>0 then
  for line in select value from jsonb_array_elements(priced->'items') loop
   line_key:=coalesce(line->>'line_id',(line->>'catalog_item_id')::uuid::text);
   parts:=parts||jsonb_build_array(jsonb_build_object('id',line_key,'weight',(line->>'total_minor')::bigint));
  end loop;
  landed:=app_private.financial_allocate(app_private.financial_safe((priced->>'shipping_minor')::numeric+(priced->>'charges_minor')::numeric),parts);
 end if;
 insert into public.financial_documents(id,business_id,operation_id,kind,party_type,party_id,warehouse_id,transaction_date,total_minor,
  gross_minor,item_discount_minor,document_discount_minor,subtotal_minor,tax_minor,shipping_minor,charges_minor,charge_tax_minor)
 values(entity,b,op,cmd,pt,party,wh,dt,total,(priced->>'gross_minor')::bigint,(priced->>'item_discount_minor')::bigint,
  (priced->>'document_discount_minor')::bigint,(priced->>'subtotal_minor')::bigint,(priced->>'tax_minor')::bigint,(priced->>'shipping_minor')::bigint,(priced->>'charges_minor')::bigint,(priced->>'charge_tax_minor')::bigint);
 insert into public.journal_entries(business_id,operation_id,transaction_date,source_type,actor_user_id) values(b,op,dt,cmd,auth.uid()) returning id into j;
 for line in select value from jsonb_array_elements(priced->'items') loop
  item:=(line->>'catalog_item_id')::uuid; q:=(line->>'quantity_milli')::bigint;
  select kind into item_kind from public.catalog_items where business_id=b and id=item;
  if item_kind is null or (cmd='purchase' and item_kind<>'product') then raise exception 'Catalog item unavailable for document'; end if;
  line_key:=coalesce(line->>'line_id',item::text);
  landed_cost:=coalesce((landed->>line_key)::bigint,0); line_total:=app_private.financial_safe((line->>'total_minor')::numeric+landed_cost); line_cost:=0;
  if item_kind='product' then
   if cmd='purchase' then line_cost:=line_total; perform app_private.financial_stock(b,op,item,wh,dt,q,line_cost);
   else
    select * into pos from public.stock_balances where business_id=b and catalog_item_id=item and warehouse_id=wh for update;
    if coalesce(pos.quantity_milli,0)<q then raise exception 'Insufficient stock'; end if;
    line_cost:=case when q=pos.quantity_milli then pos.inventory_value_minor else app_private.financial_safe(round(pos.inventory_value_minor::numeric*q/pos.quantity_milli)) end;
    perform app_private.financial_stock(b,op,item,wh,dt,-q,-line_cost);
   end if;
  end if;
  cost:=app_private.financial_safe(cost::numeric+line_cost);
  insert into public.financial_document_items(business_id,document_id,catalog_item_id,client_line_id,quantity_milli,unit_price_minor,subtotal_minor,tax_minor,total_minor,cost_minor,
   gross_minor,item_discount_minor,document_discount_minor,tax_rate_bps,tax_inclusive,landed_charges_minor)
  values(b,entity,item,(line->>'line_id')::uuid,q,(line->>'unit_price_minor')::bigint,(line->>'subtotal_minor')::bigint,(line->>'tax_minor')::bigint,line_total,line_cost,
   (line->>'gross_minor')::bigint,(line->>'item_discount_minor')::bigint,(line->>'document_discount_minor')::bigint,(line->>'tax_rate_bps')::bigint,(line->>'tax_inclusive')::boolean,landed_cost)
  returning id into item_row;
  ids:=ids||jsonb_build_array(item_row);
  if cmd='invoice' then perform app_private.financial_line(b,j,case when item_kind='service' then 'service_revenue' else 'sales_revenue' end,-(line->>'subtotal_minor')::bigint); end if;
 end loop;
 if cmd='purchase' then
  perform app_private.financial_line(b,j,'inventory',total); perform app_private.financial_line(b,j,'accounts_payable',-total,pt,party);
 else
  amount:=app_private.financial_safe((priced->>'shipping_minor')::numeric+(priced->>'charges_minor')::numeric-(priced->>'charge_tax_minor')::numeric);
  perform app_private.financial_line(b,j,'sales_revenue',-amount); perform app_private.financial_line(b,j,'sales_tax_payable',-(priced->>'tax_minor')::bigint);
  perform app_private.financial_line(b,j,'accounts_receivable',total,pt,party); perform app_private.financial_line(b,j,'inventory',-cost); perform app_private.financial_line(b,j,'cost_of_goods_sold',cost);
 end if;
 update public.journal_entries set state='posted' where id=j;
 return jsonb_build_object('id',entity,'operation_id',op,'command',cmd,'journal_id',j,'total_minor',total,'cost_minor',cost,'allocated_minor',0,'item_ids',ids);
end $$;

create function app_private.sync_line_identity_v2(p_old jsonb) returns jsonb
 language plpgsql set search_path=pg_catalog as $$
declare
 result jsonb:=p_old; identities jsonb:='[]'; effects jsonb:='[]'; line_record jsonb; identity_record jsonb; effect_record jsonb; line_id uuid; line_role text;
begin
  for line_record in select value from jsonb_array_elements(coalesce(p_old->'records','[]'::jsonb)) where value->>'table'='financial_document_items' loop
  if line_record#>>'{row,client_line_id}' is not null then
   line_id:=(line_record#>>'{row,client_line_id}')::uuid;
   if exists(select 1 from jsonb_array_elements(coalesce(p_old->'records','[]'::jsonb)) r where r->>'table'='financial_document_items' and r#>>'{row,client_line_id}'=line_id::text and (r#>>'{row,id}')<>line_record#>>'{row,id}') then raise exception 'Duplicate client line identity'; end if;
  end if;
 end loop;
  if not exists(select 1 from jsonb_array_elements(coalesce(p_old->'records','[]'::jsonb)) r where r->>'table'='financial_document_items' and (r#>>'{row,client_line_id}' is not null or r#>>'{row,original_item_id}' is not null)) then return p_old; end if;
  for identity_record in select value from jsonb_array_elements(p_old->'identities') loop
    if identity_record->>'role'<>'invoice_operation'
     and not exists(select 1 from jsonb_array_elements(p_old->'records') r where r->>'table'='financial_document_items' and (r#>>'{row,client_line_id}' is not null or r#>>'{row,original_item_id}' is not null) and r#>>'{row,id}'=identity_record->>'serverId') then
   identities:=identities||jsonb_build_array(identity_record);
  end if;
 end loop;
  for effect_record in select value from jsonb_array_elements(p_old->'effects') loop
   if effect_record->>'role' not like 'stock:%' and effect_record->>'role' not like 'purchase_price:%'
     and not exists(select 1 from jsonb_array_elements(p_old->'records') r where r->>'table'='financial_document_items' and (r#>>'{row,client_line_id}' is not null or r#>>'{row,original_item_id}' is not null) and effect_record->>'role'='item:'||(r#>>'{row,catalog_item_id}')) then
    effects:=effects||jsonb_build_array(effect_record);
   end if;
  end loop;
  for effect_record in
   select app_private.sync_effect('stock:'||(r#>>'{row,catalog_item_id}')||':'||(r#>>'{row,warehouse_id}'),
    jsonb_build_object('catalog_item_id',r#>>'{row,catalog_item_id}','warehouse_id',r#>>'{row,warehouse_id}',
     'transaction_date',r#>>'{row,transaction_date}',
     'quantity_delta_milli',sum((r#>>'{row,quantity_delta_milli}')::bigint),
     'value_delta_minor',sum((r#>>'{row,value_delta_minor}')::bigint))) as effect
   from jsonb_array_elements(p_old->'records') r where r->>'table'='stock_movements'
   group by r#>>'{row,catalog_item_id}',r#>>'{row,warehouse_id}',r#>>'{row,transaction_date}'
  loop effects:=effects||jsonb_build_array(effect_record); end loop;
  for effect_record in
   select app_private.sync_effect('purchase_price:'||(r#>>'{row,id}'),
    jsonb_build_object('purchase_price_minor',max((r#>>'{row,purchase_price_minor}')::bigint))) as effect
   from jsonb_array_elements(p_old->'records') r where r->>'table'='catalog_items'
   group by r#>>'{row,id}'
  loop effects:=effects||jsonb_build_array(effect_record); end loop;
  for line_record in select value from jsonb_array_elements(p_old->'records') where value->>'table'='financial_document_items'
   and (value#>>'{row,client_line_id}' is not null or value#>>'{row,original_item_id}' is not null)
   order by coalesce(value#>>'{row,client_line_id}',value#>>'{row,original_item_id}') loop
   if line_record#>>'{row,client_line_id}' is not null then
    line_id:=(line_record#>>'{row,client_line_id}')::uuid; line_role:='line:'||line_id::text;
   else
    line_id:=(line_record#>>'{row,original_item_id}')::uuid; line_role:='return_line:'||line_id::text;
   end if;
  identities:=identities||jsonb_build_array(app_private.sync_identity(line_role,'document_item',(line_record#>>'{row,id}')::uuid));
  effects:=effects||jsonb_build_array(app_private.sync_effect(line_role,app_private.sync_values(line_record->'row')-'document_id'));
 end loop;
 select coalesce(jsonb_agg(v order by v->>'role'),'[]') into identities from jsonb_array_elements(identities) v;
 select coalesce(jsonb_agg(v order by v->>'role'),'[]') into effects from jsonb_array_elements(effects) v;
 return result||jsonb_build_object('identities',identities,'effects',effects,'identityVersion',2);
end $$;

alter function app_private.sync_collect(uuid,uuid,text,jsonb) rename to sync_collect_v1;
create function app_private.sync_collect(b uuid,op uuid,cmd text,result jsonb) returns jsonb
 language plpgsql set search_path=pg_catalog as $$
begin
 return app_private.sync_line_identity_v2(app_private.sync_collect_v1(b,op,cmd,result));
end $$;
revoke all on function app_private.sync_collect_v1(uuid,uuid,text,jsonb),app_private.sync_collect(uuid,uuid,text,jsonb),app_private.sync_line_identity_v2(jsonb) from public,anon,authenticated,service_role;

-- Receipt v2 is derived only for commands whose rows actually carry line IDs.
-- The stored receipt and response are upgraded together; historical v1 receipts
-- remain byte-for-byte unchanged.
create or replace function public.sync_post_command(business_id uuid,operation_id uuid,command text,payload jsonb,envelope jsonb)
 returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare b uuid:=business_id; op uuid:=operation_id; actor uuid:=auth.uid(); result jsonb; collected jsonb; item_line jsonb;
begin
 if actor is null or b is null or op is null then raise exception 'Invalid synchronization scope' using errcode='42501'; end if;
 insert into app_private.sync_command_context(transaction_id,backend_pid,business_id,actor_user_id,operation_id)
  values(pg_catalog.pg_current_xact_id(),pg_catalog.pg_backend_pid(),b,actor,op);
 result:=app_private.sync_post_command_before_write_fence(b,op,command,payload,envelope);
 if command='purchase' and (select count(*)>count(distinct value->>'catalog_item_id') from jsonb_array_elements(payload->'items')) then
  for item_line in select value from jsonb_array_elements(payload->'items') loop
   update public.catalog_items set purchase_price_minor=(item_line->>'unit_price_minor')::bigint
    where public.catalog_items.business_id=b and public.catalog_items.id=(item_line->>'catalog_item_id')::uuid;
  end loop;
  collected:=app_private.sync_collect(b,op,command,result->'result');
  result:=result||jsonb_build_object('effects',collected->'effects','identities',collected->'identities','records',collected->'records');
  if collected ? 'identityVersion' then result:=result||jsonb_build_object('identityVersion',collected->'identityVersion','receiptVersion',2); end if;
  update app_private.sync_command_receipts as saved_receipt set receipt=result where saved_receipt.business_id=b and saved_receipt.operation_id=op;
 end if;
 if result->>'identityVersion'='2' and result->>'receiptVersion'='1' then
  result:=jsonb_set(result,'{receiptVersion}','2'::jsonb,true);
   update app_private.sync_command_receipts as saved_receipt set receipt=jsonb_set(saved_receipt.receipt,'{receiptVersion}','2'::jsonb,true)
    where saved_receipt.business_id=b and saved_receipt.operation_id=op;
 end if;
 delete from app_private.sync_command_context c where c.transaction_id=pg_catalog.pg_current_xact_id()
  and c.backend_pid=pg_catalog.pg_backend_pid() and c.business_id=b and c.actor_user_id=actor and c.operation_id=op;
 return result;
end $$;
revoke all on function public.sync_post_command(uuid,uuid,text,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.sync_post_command(uuid,uuid,text,jsonb,jsonb) to authenticated;

revoke all on function app_private.financial_price_document(jsonb),app_private.financial_post_priced_document(uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;
commit;
