-- Restricted-role containment and a projection boundary; NOT role activation.
-- 001's membership constraint and set_business_member allowlist stay unchanged.
begin;

-- Membership is identity, not permission to see cost-bearing data. In particular,
-- do not change is_member: ownership and membership invariants depend on it.
create function app_private.role_has_capability(b uuid, capability text) returns boolean
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 select app_private.is_signed_in() and exists (
  select 1 from public.business_members m
  where m.business_id=b and m.user_id=auth.uid() and m.active
   and m.role in ('owner','admin','member')
   and case capability
    when 'trusted_data' then true
    when 'sales_read' then true
    when 'attachment_download' then true
    when 'financial_read' then true
    when 'finance_report' then m.role in ('owner','admin')
    when 'manage' then m.role in ('owner','admin')
    else false end
 )
$$;
revoke all on function app_private.role_has_capability(uuid,text) from public,anon,authenticated;
grant execute on function app_private.role_has_capability(uuid,text) to authenticated;
comment on function app_private.role_has_capability(uuid,text) is
 'Fail-closed capabilities. Restricted roles are disabled pending complete service acceptance; member retains legacy trusted raw financial access.';

-- An additional restrictive policy protects every existing business-scoped table,
-- including catalog purchase_price_minor, arbitrary settings/snapshots, audits,
-- operations.payload/result and attachment metadata. RLS filters entire rows:
-- a role-specific column grant cannot be expressed by a shared authenticated role.
-- Preserve all original grants and permissive policies for legacy operators.
do $$ declare t record; key_column text; begin
 for t in
  select c.relname from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relkind='r' and c.relrowsecurity
   and (c.relname='businesses' or exists (
    select 1 from pg_catalog.pg_attribute a where a.attrelid=c.oid
     and a.attname='business_id' and not a.attisdropped))
 loop
  key_column:=case when t.relname='businesses' then 'id' else 'business_id' end;
  execute format('create policy restricted_role_guard on public.%I as restrictive for all to authenticated using(app_private.role_has_capability(%I,''trusted_data'')) with check(app_private.role_has_capability(%I,''trusted_data''))',
   t.relname,key_column,key_column);
 end loop;
end $$;

-- SECURITY DEFINER RPCs bypass RLS. Gate before delegating, including committed
-- retries whose saved result may contain cost. Keep exact legacy result/collision
-- semantics and serialize role changes with the same business row lock.
alter function public.post_command(uuid,uuid,text,jsonb) set schema app_private;
alter function app_private.post_command(uuid,uuid,text,jsonb) rename to post_command_before_role_guard;
revoke all on function app_private.post_command_before_role_guard(uuid,uuid,text,jsonb) from public,anon,authenticated;
create function public.post_command(business_id uuid,operation_id uuid,command text,payload jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
 if not app_private.role_has_capability(business_id,'trusted_data') then
  raise exception 'Role is not enabled' using errcode='42501';
 end if;
 perform 1 from public.businesses b where b.id=business_id for update;
 if not app_private.role_has_capability(business_id,'trusted_data') then
  raise exception 'Role is not enabled' using errcode='42501';
 end if;
 return app_private.post_command_before_role_guard(business_id,operation_id,command,payload);
end $$;
revoke all on function public.post_command(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.post_command(uuid,uuid,text,jsonb) to authenticated;

alter function public.cloud_report(uuid,text,date,date,uuid) set schema app_private;
alter function app_private.cloud_report(uuid,text,date,date,uuid) rename to cloud_report_before_role_guard;
revoke all on function app_private.cloud_report_before_role_guard(uuid,text,date,date,uuid) from public,anon,authenticated;
create function public.cloud_report(p_business_id uuid,p_report text,p_start date default null,
 p_end date default null,p_party_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
begin
 if not app_private.role_has_capability(p_business_id,'trusted_data') then
  raise exception 'Role is not enabled' using errcode='42501';
 end if;
 return app_private.cloud_report_before_role_guard(p_business_id,p_report,p_start,p_end,p_party_id);
end $$;
revoke all on function public.cloud_report(uuid,text,date,date,uuid) from public,anon,authenticated;
grant execute on function public.cloud_report(uuid,text,date,date,uuid) to authenticated;

-- Both metadata and Storage policies call this function. Keep the canonical
-- entity/path validation from 007 and apply the same role boundary to all types.
create or replace function app_private.can_access_attachment(p_name text) returns boolean
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare parts text[]; b uuid; e uuid;
begin
 if p_name is null or p_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(businesses|customers|suppliers|warehouses|catalog_items|financial_documents|payments)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
 parts:=string_to_array(p_name,'/'); b:=parts[1]::uuid; e:=parts[3]::uuid;
 if not app_private.role_has_capability(b,'attachment_download') then return false; end if;
 case parts[2]
  when 'businesses' then return b=e and exists(select 1 from public.businesses where id=b);
  when 'customers' then return exists(select 1 from public.customers where business_id=b and id=e);
  when 'suppliers' then return exists(select 1 from public.suppliers where business_id=b and id=e);
  when 'warehouses' then return exists(select 1 from public.warehouses where business_id=b and id=e);
  when 'catalog_items' then return exists(select 1 from public.catalog_items where business_id=b and id=e);
  when 'financial_documents' then return exists(select 1 from public.financial_documents where business_id=b and id=e);
  when 'payments' then return exists(select 1 from public.payments where business_id=b and id=e);
  else return false;
 end case;
end $$;
revoke all on function app_private.can_access_attachment(text) from public,anon,authenticated;
grant execute on function app_private.can_access_attachment(text) to authenticated;
-- CREATE OR REPLACE retains the OID used by all existing policy expressions.
-- Do not rewrite 009's independent gateway/cache restrictions here.

-- Gateway contract: invoke with the caller's JWT, never a service JWT. Returns
-- false for missing/foreign metadata, disabled roles, inactive/anonymous actors.
-- This is authorization only; the gateway must independently verify bytes/hash
-- and apply its response cache/revocation contract. Archives preserve history.
create function public.can_download_attachment(p_business_id uuid,p_attachment_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 select app_private.role_has_capability(p_business_id,'attachment_download') and exists (
  select 1 from public.attachment_metadata m
  where m.business_id=p_business_id and m.id=p_attachment_id
   and app_private.can_access_attachment(m.object_path)
 )
$$;
revoke all on function public.can_download_attachment(uuid,uuid) from public,anon,authenticated;
grant execute on function public.can_download_attachment(uuid,uuid) to authenticated;

-- Explicit safe sales projection. Never subtract a blacklist from to_jsonb(row):
-- future columns and nested snapshots/results could silently reintroduce cost.
-- Restricted roles still cannot call it; this establishes the boundary needed
-- before a separately reviewed activation migration and actual HTTP acceptance.
create function public.sales_document(p_business_id uuid,p_document_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare result jsonb;
begin
 if not app_private.role_has_capability(p_business_id,'sales_read') then
  raise exception 'Sales read denied' using errcode='42501';
 end if;
 select jsonb_build_object('version',1,'business_id',d.business_id,'id',d.id,
  'kind',d.kind,'number',d.document_number,'transaction_date',d.transaction_date,
  'party_id',d.party_id,'warehouse_id',d.warehouse_id,'original_id',d.original_id,
  'state',d.state,'integer_encoding','decimal_string','total_minor',d.total_minor::text,
  'items',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,
   'catalog_item_id',i.catalog_item_id,'original_item_id',i.original_item_id,
   'quantity_milli',i.quantity_milli::text,'unit_price_minor',i.unit_price_minor::text,
   'subtotal_minor',i.subtotal_minor::text,'tax_minor',i.tax_minor::text,
   'total_minor',i.total_minor::text) order by i.id)
   from public.financial_document_items i where i.business_id=d.business_id and i.document_id=d.id),'[]'::jsonb))
 into result from public.financial_documents d
 where d.business_id=p_business_id and d.id=p_document_id
  and d.kind in ('invoice','sales_return') and d.party_type='customer';
 if result is null then raise exception 'Sales document unavailable' using errcode='42501'; end if;
 return result;
end $$;
revoke all on function public.sales_document(uuid,uuid) from public,anon,authenticated;
grant execute on function public.sales_document(uuid,uuid) to authenticated;

commit;
