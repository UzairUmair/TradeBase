-- Run after 001 and 002 against the actual Supabase Storage schema.
begin;
insert into storage.buckets(id, name, public)
values ('tradebase-attachments', 'tradebase-attachments', false)
on conflict (id) do update set public = false;

create function app_private.can_access_attachment(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_parts text[]; v_business uuid; v_entity uuid;
begin
  -- Exact canonical path: businessUUID/entityType/entityUUID/fileUUID.
  if p_name is null or p_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(customers|suppliers|warehouses|catalog_items)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
  v_parts := pg_catalog.string_to_array(p_name, '/');
  v_business := v_parts[1]::uuid; v_entity := v_parts[3]::uuid;
  if not app_private.is_member(v_business) then return false; end if;
  case v_parts[2]
    when 'customers' then return exists (select 1 from public.customers where business_id = v_business and id = v_entity);
    when 'suppliers' then return exists (select 1 from public.suppliers where business_id = v_business and id = v_entity);
    when 'warehouses' then return exists (select 1 from public.warehouses where business_id = v_business and id = v_entity);
    when 'catalog_items' then return exists (select 1 from public.catalog_items where business_id = v_business and id = v_entity);
    else return false;
  end case;
end $$;
revoke all on function app_private.can_access_attachment(text) from public, anon, authenticated;
grant execute on function app_private.can_access_attachment(text) to authenticated;

create policy tradebase_attachment_select on storage.objects for select to authenticated
using (bucket_id = 'tradebase-attachments' and app_private.can_access_attachment(name));
create policy tradebase_attachment_insert on storage.objects for insert to authenticated
with check (bucket_id = 'tradebase-attachments' and app_private.can_access_attachment(name));
create policy tradebase_attachment_update on storage.objects for update to authenticated
using (bucket_id = 'tradebase-attachments' and app_private.can_access_attachment(name))
with check (bucket_id = 'tradebase-attachments' and app_private.can_access_attachment(name));
create policy tradebase_attachment_delete on storage.objects for delete to authenticated
using (bucket_id = 'tradebase-attachments' and app_private.can_access_attachment(name));
-- Restrictive guards prevent unrelated permissive policies on shared Storage
-- tables from widening access to this bucket (including authenticated guests).
create policy tradebase_attachment_guard on storage.objects as restrictive for all to authenticated
using (bucket_id <> 'tradebase-attachments' or app_private.can_access_attachment(name))
with check (bucket_id <> 'tradebase-attachments' or app_private.can_access_attachment(name));
create policy tradebase_attachment_anon_guard on storage.objects as restrictive for all to anon
using (bucket_id <> 'tradebase-attachments')
with check (bucket_id <> 'tradebase-attachments');
commit;
