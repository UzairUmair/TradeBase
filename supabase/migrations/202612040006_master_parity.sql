-- Local schema v6 master data. Requires lifecycle 004 and account migration 005.
begin;
alter table public.businesses add column updated_at timestamptz not null default now();
create table public.categories (
 id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses,
 name text not null check(length(btrim(name)) between 1 and 200),
 kind text not null check(kind in ('product','service','expense','customer','supplier')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), archived_at timestamptz,
 version bigint not null default 1 check(version between 1 and 9007199254740991), unique(business_id,id)
);
create unique index categories_name_active on public.categories(business_id,kind,lower(btrim(name))) where archived_at is null;
create table public.units (
 id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses,
 name text not null check(length(btrim(name)) between 1 and 200), short_name text not null check(length(btrim(short_name)) between 1 and 40),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), archived_at timestamptz,
 version bigint not null default 1 check(version between 1 and 9007199254740991), unique(business_id,id)
);
create unique index units_short_name_active on public.units(business_id,lower(btrim(short_name))) where archived_at is null;
alter table public.customers
 add column code text not null default '', add column contact_person text not null default '',
 add column phone text not null default '', add column email text not null default '',
 add column address text not null default '', add column city text not null default '',
 add column category_id uuid, add column notes text not null default '',
 add column credit_limit_minor bigint not null default 0 check(credit_limit_minor between 0 and 9007199254740991),
 add column credit_days integer not null default 0 check(credit_days>=0),
 add foreign key(business_id,category_id) references public.categories(business_id,id);
alter table public.suppliers
 add column code text not null default '', add column contact_person text not null default '',
 add column phone text not null default '', add column email text not null default '',
 add column address text not null default '', add column city text not null default '',
 add column category_id uuid, add column notes text not null default '',
 add column payment_terms_days integer not null default 0 check(payment_terms_days>=0),
 add foreign key(business_id,category_id) references public.categories(business_id,id);
create unique index customers_code_active on public.customers(business_id,lower(btrim(code))) where btrim(code)<>'' and archived_at is null;
create unique index suppliers_code_active on public.suppliers(business_id,lower(btrim(code))) where btrim(code)<>'' and archived_at is null;
alter table public.warehouses add column address text not null default '', add column city text not null default '', add column is_default boolean not null default false;
create unique index warehouses_default_active on public.warehouses(business_id) where is_default and archived_at is null;
alter table public.catalog_items
 add column barcode text not null default '', add column category_id uuid, add column unit_id uuid,
 add column description text not null default '', add column image_uri text,
 add column purchase_price_minor bigint not null default 0 check(purchase_price_minor between 0 and 9007199254740991),
 add column retail_price_minor bigint not null default 0 check(retail_price_minor between 0 and 9007199254740991),
 add column wholesale_price_minor bigint not null default 0 check(wholesale_price_minor between 0 and 9007199254740991),
 add column minimum_price_minor bigint not null default 0 check(minimum_price_minor between 0 and 9007199254740991),
 add column tax_rate_bps integer not null default 0 check(tax_rate_bps between 0 and 10000),
 add column low_stock_milli bigint not null default 0 check(low_stock_milli between 0 and 9007199254740991),
 add column tracks_inventory boolean,
 add foreign key(business_id,category_id) references public.categories(business_id,id),
 add foreign key(business_id,unit_id) references public.units(business_id,id);
-- Backfill archived legacy rows too, without treating schema maintenance as a
-- user lifecycle edit or consuming their optimistic versions. Transactional DDL
-- restores the installed guard even if any later migration statement fails.
alter table public.catalog_items disable trigger lifecycle_guard;
update public.catalog_items set tracks_inventory=(kind='product');
alter table public.catalog_items enable trigger lifecycle_guard;
alter table public.catalog_items alter column tracks_inventory set not null;
-- Posting currently derives tracking from kind; reject divergent metadata.
alter table public.catalog_items add constraint catalog_tracking_matches_posting check(tracks_inventory=(kind='product'));
create unique index catalog_sku_normalized_active on public.catalog_items(business_id,lower(btrim(sku))) where coalesce(btrim(sku),'')<>'' and archived_at is null;
create unique index catalog_barcode_normalized_active on public.catalog_items(business_id,lower(btrim(barcode))) where btrim(barcode)<>'' and archived_at is null;

do $$ declare t text; begin
 foreach t in array array['customers','suppliers','warehouses','catalog_items'] loop
  execute format('alter table public.%I add column if not exists updated_at timestamptz not null default now()',t);
  execute format('alter table public.%I add column if not exists version bigint not null default 1 check(version between 1 and 9007199254740991)',t);
  execute format('alter table public.%I add constraint master_version_safe check(version between 1 and 9007199254740991)',t);
 end loop;
end $$;

create table public.catalog_variant_links (
 id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses,
 parent_catalog_item_id uuid not null, child_catalog_item_id uuid not null, label text not null check(length(btrim(label)) between 1 and 200),
 created_at timestamptz not null default now(), unique(business_id,id), unique(business_id,child_catalog_item_id),
 check(parent_catalog_item_id<>child_catalog_item_id),
 foreign key(business_id,parent_catalog_item_id) references public.catalog_items(business_id,id),
 foreign key(business_id,child_catalog_item_id) references public.catalog_items(business_id,id)
);
create unique index catalog_variant_labels on public.catalog_variant_links(business_id,parent_catalog_item_id,lower(btrim(label)));
create table public.business_settings (
 id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses,
 key text not null check(key in ('default_warehouse_id','default_financial_account_id','default_tax_rate_bps','negative_stock_allowed','default_payment_method','invoice_preferences','business_profile')),
 value_json jsonb not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 version bigint not null default 1 check(version between 1 and 9007199254740991), unique(business_id,key), unique(business_id,id)
);

create function app_private.master_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare b uuid:=new.business_id; category_kind text; j jsonb:=to_jsonb(new); o jsonb; k text;
 api_actor boolean:=auth.uid() is not null or pg_catalog.current_setting('role') in ('authenticated','anon');
begin
 perform 1 from public.businesses where id=b for update;
 if api_actor then perform app_private.require_command_access(b,'master_write');
 elsif exists(select 1 from public.businesses where id=b and archived_at is not null) then
  raise exception 'Business is archived' using errcode='55000'; end if;
 if tg_op='UPDATE' then
  if new.id<>old.id or new.business_id<>old.business_id then raise exception 'Master identity is immutable' using errcode='23514'; end if;
  o:=to_jsonb(old);
  new.created_at:=old.created_at;
  new.updated_at:=clock_timestamp(); new.version:=old.version+1;
 else
  new.version:=1; new.updated_at:=clock_timestamp();
 end if;
 if tg_table_name in ('customers','suppliers','catalog_items') and j->>'category_id' is not null then
  category_kind:=case tg_table_name when 'customers' then 'customer' when 'suppliers' then 'supplier' else j->>'kind' end;
  if not exists(select 1 from public.categories c where c.business_id=b and c.id=(j->>'category_id')::uuid and c.kind=category_kind
   and (c.archived_at is null or (tg_op='UPDATE' and o->>'category_id'=j->>'category_id'))) then
   raise exception 'Category unavailable for this master kind' using errcode='23514';
  end if;
 end if;
 if tg_table_name='catalog_items' then
  if tg_op='INSERT' and new.tracks_inventory is null then new.tracks_inventory:=(new.kind='product'); end if;
  if (tg_op='INSERT' or (j->>'unit_id' is distinct from o->>'unit_id')) and j->>'unit_id' is not null and not exists(
   select 1 from public.units u where u.business_id=b and u.id=(j->>'unit_id')::uuid and u.archived_at is null) then
   raise exception 'Active unit required' using errcode='23514'; end if;
  if tg_op='UPDATE' then
   if (j->>'kind',j->>'unit_id',j->>'tracks_inventory',j->>'category_id') is distinct from (o->>'kind',o->>'unit_id',o->>'tracks_inventory',o->>'category_id')
    and (exists(select 1 from public.financial_document_items i where i.business_id=b and i.catalog_item_id=new.id)
      or exists(select 1 from public.stock_movements s where s.business_id=b and s.catalog_item_id=new.id)) then
    raise exception 'Catalog classification is fixed after financial history' using errcode='23514'; end if;
   if (j->>'kind',j->>'unit_id',j->>'tracks_inventory') is distinct from (o->>'kind',o->>'unit_id',o->>'tracks_inventory') and exists(
    select 1 from public.catalog_variant_links v where v.business_id=b and new.id in (v.parent_catalog_item_id,v.child_catalog_item_id)) then
    raise exception 'Linked variant kind, unit and tracking are immutable' using errcode='23514'; end if;
  end if;
  if (tg_op='UPDATE' and (j->'purchase_price_minor',j->'retail_price_minor',j->'wholesale_price_minor',j->'minimum_price_minor') is distinct from
    (o->'purchase_price_minor',o->'retail_price_minor',o->'wholesale_price_minor',o->'minimum_price_minor')) or
    (tg_op='INSERT' and (new.purchase_price_minor<>0 or new.retail_price_minor<>0 or new.wholesale_price_minor<>0 or new.minimum_price_minor<>0)) then
   if api_actor and not exists(select 1 from public.business_members m where m.business_id=b and m.user_id=auth.uid() and m.active and m.role in ('owner','admin','manager')) then
    raise exception 'Manager required to edit catalog prices' using errcode='42501'; end if;
  end if;
 elsif tg_table_name='warehouses' then
  if exists(select 1 from public.business_settings s where s.business_id=b and s.key='default_warehouse_id'
   and ((s.value_json#>>'{}'=new.id::text and (not new.is_default or new.archived_at is not null))
    or (s.value_json#>>'{}'<>new.id::text and new.is_default and new.archived_at is null))) then
   raise exception 'Change the default warehouse setting first' using errcode='23514'; end if;
 elsif tg_table_name='categories' and tg_op='UPDATE' and j->>'kind' is distinct from o->>'kind' then
  if exists(select 1 from public.catalog_items c where c.business_id=b and c.category_id=new.id)
   or exists(select 1 from public.customers c where c.business_id=b and c.category_id=new.id)
   or exists(select 1 from public.suppliers c where c.business_id=b and c.category_id=new.id) then
   raise exception 'Referenced category kind is immutable' using errcode='23514'; end if;
 elsif tg_table_name='units' and tg_op='UPDATE' and (j->>'name',j->>'short_name') is distinct from (o->>'name',o->>'short_name') then
  if exists(select 1 from public.catalog_items c join public.financial_document_items i on i.business_id=c.business_id and i.catalog_item_id=c.id where c.business_id=b and c.unit_id=new.id) then
   raise exception 'Unit meaning is fixed after financial history' using errcode='23514'; end if;
 elsif tg_table_name='business_settings' then
  if api_actor and not exists(select 1 from public.business_members m where m.business_id=b and m.user_id=auth.uid() and m.active and m.role in ('owner','admin','manager')) then raise exception 'Manager required for business preferences' using errcode='42501'; end if;
  if tg_op='UPDATE' and new.key<>old.key then raise exception 'Setting key is immutable' using errcode='23514'; end if;
  if new.key='default_warehouse_id' then
   if jsonb_typeof(new.value_json)<>'string' or not exists(select 1 from public.warehouses w where w.business_id=b and w.id=(new.value_json#>>'{}')::uuid and w.archived_at is null) then raise exception 'Default warehouse unavailable' using errcode='23514'; end if;
  elsif new.key='default_financial_account_id' then
   if jsonb_typeof(new.value_json)<>'string' or not exists(select 1 from public.financial_accounts a where a.business_id=b and a.id=(new.value_json#>>'{}')::uuid and coalesce(to_jsonb(a)->>'archived_at','')='') then raise exception 'Default account unavailable' using errcode='23514'; end if;
  elsif new.key='default_tax_rate_bps' then
   if jsonb_typeof(new.value_json)<>'number' or new.value_json::text!~'^[0-9]+$' or (new.value_json::text)::numeric>10000 then raise exception 'Integer tax basis points required' using errcode='23514'; end if;
  elsif new.key='negative_stock_allowed' then
   if new.value_json<>'false'::jsonb then raise exception 'Negative stock is unsupported' using errcode='23514'; end if;
  elsif new.key='default_payment_method' then
   if jsonb_typeof(new.value_json)<>'string' or new.value_json#>>'{}' not in ('cash','bank','card','cheque','easypaisa','jazzcash','other') then raise exception 'Unsupported payment method' using errcode='23514'; end if;
  elsif new.key='invoice_preferences' then
   perform app_private.financial_keys(new.value_json,array['prefix','notes','terms','tax_inclusive']);
   if new.value_json ? 'prefix' and (jsonb_typeof(new.value_json->'prefix')<>'string' or new.value_json->>'prefix'!~'^[A-Z0-9-]{1,12}$') then raise exception 'Invalid invoice prefix' using errcode='23514'; end if;
   foreach k in array array['notes','terms'] loop
    if new.value_json ? k and jsonb_typeof(new.value_json->k)<>'string' then raise exception 'Text preference required' using errcode='23514'; end if;
   end loop;
    if new.value_json ? 'tax_inclusive' and jsonb_typeof(new.value_json->'tax_inclusive')<>'boolean' then raise exception 'Boolean tax preference required' using errcode='23514'; end if;
  elsif new.key='business_profile' then
   perform app_private.financial_keys(new.value_json,array['name','currency_code','owner_name','phone','email','address','city','country','timezone','date_format','registration_no','ntn','strn','fiscal_year_start','logo_uri']);
   for k in select jsonb_object_keys(new.value_json) loop
    if k='logo_uri' and new.value_json->k='null'::jsonb then continue; end if;
    if jsonb_typeof(new.value_json->k)<>'string' or length(new.value_json->>k)>4000 then
     raise exception 'Profile fields require text of at most 4000 characters' using errcode='23514'; end if;
   end loop;
   if new.value_json ? 'name' and length(btrim(new.value_json->>'name')) not between 1 and 200 then raise exception 'Invalid business name' using errcode='23514'; end if;
   if new.value_json ? 'currency_code' and new.value_json->>'currency_code'!~'^[A-Z]{3}$' then raise exception 'Invalid currency code' using errcode='23514'; end if;
   if new.value_json ? 'country' and length(btrim(new.value_json->>'country')) not between 1 and 200 then raise exception 'Invalid country' using errcode='23514'; end if;
   if new.value_json ? 'timezone' and not exists(select 1 from pg_catalog.pg_timezone_names z where z.name=new.value_json->>'timezone') then raise exception 'Unknown timezone' using errcode='23514'; end if;
   if new.value_json ? 'date_format' and new.value_json->>'date_format' not in ('DD MMM YYYY','DD/MM/YYYY','MM/DD/YYYY','YYYY-MM-DD') then raise exception 'Unsupported date format' using errcode='23514'; end if;
   if new.value_json ? 'fiscal_year_start' then
    if new.value_json->>'fiscal_year_start'!~'^[0-9]{2}-[0-9]{2}$' then raise exception 'Fiscal year start must be MM-DD' using errcode='23514'; end if;
    begin
     perform pg_catalog.make_date(2000,split_part(new.value_json->>'fiscal_year_start','-',1)::integer,split_part(new.value_json->>'fiscal_year_start','-',2)::integer);
    exception when datetime_field_overflow then raise exception 'Invalid fiscal year start' using errcode='23514'; end;
   end if;
   -- Keep canonical identifiers in the full profile snapshot even when a caller
   -- only edits contact fields. Removing them cannot revert the canonical row.
   select '{"owner_name":"","phone":"","email":"","address":"","city":"","country":"Pakistan","timezone":"Asia/Karachi","date_format":"DD MMM YYYY","registration_no":"","ntn":"","strn":"","fiscal_year_start":"01-01","logo_uri":null}'::jsonb
    || new.value_json || jsonb_build_object('name',coalesce(new.value_json->>'name',x.name),'currency_code',coalesce(new.value_json->>'currency_code',x.currency_code))
    into new.value_json from public.businesses x where x.id=b;
  end if;
 end if;
 return new;
end $$;

-- A client cannot choose a currency after amounts have acquired financial
-- meaning. This also protects privileged writes and future business RPCs.
create function app_private.master_business_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.currency_code is distinct from old.currency_code and (
  exists(select 1 from public.financial_documents d where d.business_id=old.id)
  or exists(select 1 from public.journal_entries j where j.business_id=old.id)
  or exists(select 1 from public.payments p where p.business_id=old.id)
  or exists(select 1 from public.stock_movements s where s.business_id=old.id)
  or exists(select 1 from public.stock_balances s where s.business_id=old.id and (s.quantity_milli<>0 or s.inventory_value_minor<>0))) then
  raise exception 'Currency is immutable after financial history' using errcode='23514'; end if;
 new.updated_at:=clock_timestamp();
 return new;
end $$;
create trigger zz_master_business_guard before update on public.businesses for each row execute function app_private.master_business_guard();
revoke all on function app_private.master_business_guard() from public,anon,authenticated;

create function app_private.master_variant_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op<>'INSERT' then raise exception 'Variant links are permanent; archive the child instead' using errcode='23514'; end if;
 perform 1 from public.businesses where id=new.business_id for update;
 perform app_private.require_command_access(new.business_id,'master_write');
 if not exists(select 1 from public.catalog_items p join public.catalog_items c on c.business_id=p.business_id
  where p.business_id=new.business_id and p.id=new.parent_catalog_item_id and c.id=new.child_catalog_item_id
   and p.kind='product' and c.kind='product' and p.archived_at is null and c.archived_at is null
   and p.unit_id is not null and p.unit_id=c.unit_id and p.tracks_inventory=c.tracks_inventory) then
  raise exception 'Variants require active products with matching units and tracking' using errcode='23514'; end if;
 if exists(select 1 from public.catalog_variant_links v where v.business_id=new.business_id and
  (v.child_catalog_item_id=new.parent_catalog_item_id or v.parent_catalog_item_id=new.child_catalog_item_id)) then
  raise exception 'Nested variants are unsupported' using errcode='23514'; end if;
 return new;
end $$;

-- Every client update must compare the version through a controlled command.
-- INSERT remains compatible with Phase 3A; lifecycle RPCs are security definer.
revoke update on public.customers,public.suppliers,public.warehouses,public.catalog_items from public,anon,authenticated;
create trigger master_variant_guard before insert or update or delete on public.catalog_variant_links for each row execute function app_private.master_variant_guard();

do $$ declare t text; begin
 foreach t in array array['categories','units','business_settings','catalog_variant_links'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy master_member_select on public.%I for select to authenticated using(app_private.is_member(business_id))',t);
  execute format('create policy master_member_insert on public.%I for insert to authenticated with check(app_private.is_member(business_id))',t);
 end loop;
 foreach t in array array['customers','suppliers','warehouses','catalog_items','categories','units','business_settings'] loop
  execute format('create trigger zz_master_guard before insert or update on public.%I for each row execute function app_private.master_guard()',t);
 end loop;
end $$;

-- Allowlisted identifiers and columns only. Explicit versions serialize with every
-- financial/lifecycle command on the business lock before reading the master.
create function public.update_master(business_id uuid,table_name text,id uuid,expected_version bigint,patch jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b uuid:=business_id; t text:=table_name; entity uuid:=id; saved jsonb; result jsonb; assignments text; k text; n numeric; allowed text[];
begin
 if t is null or t not in ('customers','suppliers','warehouses','catalog_items','categories','units','business_settings') then raise exception 'Unsupported master table' using errcode='22023'; end if;
 perform 1 from public.businesses where businesses.id=b for update;
 perform app_private.require_command_access(b,'master_write');
 allowed:=case t
  when 'customers' then array['name','code','contact_person','phone','email','address','city','category_id','credit_limit_minor','credit_days','notes']
  when 'suppliers' then array['name','code','contact_person','phone','email','address','city','category_id','payment_terms_days','notes']
  when 'warehouses' then array['name','address','city','is_default']
  when 'catalog_items' then array['name','kind','sku','barcode','category_id','unit_id','description','image_uri','purchase_price_minor','retail_price_minor','wholesale_price_minor','minimum_price_minor','tax_rate_bps','low_stock_milli','tracks_inventory']
  when 'categories' then array['name','kind','archived_at']
  when 'units' then array['name','short_name','archived_at']
  when 'business_settings' then array['value_json'] end;
 if expected_version is null or expected_version<1 or jsonb_typeof(patch) is distinct from 'object' or patch='{}'::jsonb then raise exception 'Version and patch required' using errcode='22023'; end if;
 if exists(select 1 from jsonb_object_keys(patch) x where not(x=any(allowed))) then raise exception 'Unsupported master fields' using errcode='22023'; end if;
 -- PostgreSQL casts 1.5 to bigint by rounding; validate JSON integer precision first.
 for k in select jsonb_object_keys(patch) loop
  if k like '%_minor' or k in ('low_stock_milli','tax_rate_bps','credit_days','payment_terms_days') then
   if jsonb_typeof(patch->k) is distinct from 'number' or patch->>k!~'^[0-9]+$' then raise exception 'Nonnegative integer required: %',k using errcode='22023'; end if;
   n:=(patch->>k)::numeric;
   if n>9007199254740991 then raise exception 'Integer exceeds client precision' using errcode='22023'; end if;
  end if;
 end loop;
 execute format('select to_jsonb(m) from public.%I m where business_id=$1 and id=$2 for update',t) into saved using b,entity;
 if saved is null then raise exception 'Master unavailable' using errcode='42501'; end if;
 if (saved->>'version')::bigint<>expected_version then raise exception 'Master version conflict' using errcode='40001'; end if;
 select string_agg(format('%I=r.%I',x,x),',') into assignments from jsonb_object_keys(patch) x;
 execute format('update public.%1$I m set %2$s from jsonb_populate_record(null::public.%1$I,$1) r where m.business_id=$2 and m.id=$3 returning to_jsonb(m)',t,assignments)
  into result using saved||patch,b,entity;
 return result;
end $$;
revoke all on function app_private.master_guard(),app_private.master_variant_guard() from public,anon,authenticated;
revoke all on function public.update_master(uuid,text,uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.update_master(uuid,text,uuid,bigint,jsonb) to authenticated;

create function public.create_master(business_id uuid,table_name text,id uuid,fields jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b uuid:=business_id; t text:=table_name; entity uuid:=id; cols text; vals text; result jsonb; allowed text[];
begin
 if t is null or t not in ('categories','units','business_settings','catalog_variant_links') or entity is null then
  raise exception 'Unsupported master creation' using errcode='22023'; end if;
 perform 1 from public.businesses where businesses.id=b for update;
 perform app_private.require_command_access(b,'master_write');
 allowed:=case t when 'categories' then array['name','kind'] when 'units' then array['name','short_name']
  when 'business_settings' then array['key','value_json']
  when 'catalog_variant_links' then array['parent_catalog_item_id','child_catalog_item_id','label'] end;
 if jsonb_typeof(fields) is distinct from 'object' or exists(select 1 from jsonb_object_keys(fields) x
  where not(x=any(allowed))) then
  raise exception 'Unsupported master fields' using errcode='22023'; end if;
 select string_agg(format('%I',x),','),string_agg(format('r.%I',x),',') into cols,vals from jsonb_object_keys(fields) x;
 execute format('insert into public.%1$I (business_id,id%2$s) select $2,$3%3$s from jsonb_populate_record(null::public.%1$I,$1) r returning to_jsonb(%1$I)',
  t,case when cols is null then '' else ','||cols end,case when vals is null then '' else ','||vals end)
  into result using fields,b,entity;
 return result;
end $$;
revoke all on function public.create_master(uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.create_master(uuid,text,uuid,jsonb) to authenticated;

create function app_private.master_sync_warehouse_default() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.key='default_warehouse_id' then
  -- Clear first so switching never violates the active default unique index.
  update public.warehouses set is_default=false where business_id=new.business_id
   and id<>(new.value_json#>>'{}')::uuid and is_default;
  update public.warehouses set is_default=true where business_id=new.business_id
   and id=(new.value_json#>>'{}')::uuid and not is_default;
 elsif new.key='business_profile' then
  update public.businesses set name=new.value_json->>'name',currency_code=new.value_json->>'currency_code'
   where id=new.business_id;
 end if;
 return new;
end $$;
create trigger master_sync_warehouse_default after insert or update on public.business_settings
 for each row execute function app_private.master_sync_warehouse_default();
revoke all on function app_private.master_sync_warehouse_default() from public,anon,authenticated;
commit;
