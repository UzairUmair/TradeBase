-- Durable attachment metadata. No function in this migration attests server-verified SHA-256.
begin;

create or replace function app_private.can_access_attachment(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare parts text[]; b uuid; e uuid;
begin
  if p_name is null or p_name !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(businesses|customers|suppliers|warehouses|catalog_items|financial_documents|payments)/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
  parts:=pg_catalog.string_to_array(p_name,'/'); b:=parts[1]::uuid; e:=parts[3]::uuid;
  if not coalesce(app_private.is_member(b),false) then return false; end if;
  -- Historical reads remain possible after business archive; new writes use the command gate.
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

create table public.attachment_metadata (
  business_id uuid not null references public.businesses(id), id uuid not null,
  entity_type text not null check(entity_type in ('businesses','customers','suppliers','warehouses','catalog_items','financial_documents','payments')),
  entity_id uuid not null, actor_user_id uuid not null references auth.users(id),
  name text not null check(length(name) between 1 and 180 and name !~ E'[\\x00-\\x1f/\\\\]'),
  mime_type text not null check(mime_type in ('image/png','image/jpeg','image/webp','application/pdf')),
  size_bytes bigint not null check(size_bytes between 1 and 10485760),
  expected_sha256 text not null check(expected_sha256 ~ '^[0-9a-f]{64}$'),
  object_path text generated always as (business_id::text||'/'||entity_type||'/'||entity_id::text||'/'||id::text) stored,
  status text not null default 'pending' check(status in ('pending','client_verified','archived')),
  created_at timestamptz not null default now(), client_verified_at timestamptz, archived_at timestamptz,
  primary key(business_id,id), unique(object_path),
  check((status='pending' and client_verified_at is null and archived_at is null)
    or (status='client_verified' and client_verified_at is not null and archived_at is null)
    or (status='archived' and archived_at is not null))
);
alter table public.attachment_metadata enable row level security;
revoke all on public.attachment_metadata from public,anon,authenticated;
grant select on public.attachment_metadata to authenticated;
grant insert(business_id,id,entity_type,entity_id,actor_user_id,name,mime_type,size_bytes,expected_sha256)
  on public.attachment_metadata to authenticated;
create policy attachment_metadata_read on public.attachment_metadata for select to authenticated
  using(app_private.can_access_attachment(object_path));
create policy attachment_metadata_insert on public.attachment_metadata for insert to authenticated
  with check(actor_user_id=auth.uid() and app_private.can_access_attachment(object_path));

create function app_private.attachment_insert_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_command_access(new.business_id,'attachment_write');
  if new.actor_user_id is distinct from auth.uid() or new.status<>'pending'
      or new.client_verified_at is not null or new.archived_at is not null then
    raise exception 'Only pending attachment metadata can be reserved' using errcode='42501';
  end if;
  if not app_private.can_access_attachment(new.business_id::text||'/'||new.entity_type||'/'||new.entity_id::text||'/'||new.id::text) then
    raise exception 'Attachment source is unavailable' using errcode='42501';
  end if;
  return new;
end $$;
create trigger attachment_insert_guard before insert on public.attachment_metadata
  for each row execute function app_private.attachment_insert_guard();
revoke all on function app_private.attachment_insert_guard() from public,anon,authenticated;

create function app_private.can_upload_attachment(p_name text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare item public.attachment_metadata;
begin
  if not app_private.can_access_attachment(p_name) then return false; end if;
  select * into item from public.attachment_metadata where object_path=p_name;
  if not found or item.status<>'pending' or item.actor_user_id<>auth.uid() then return false; end if;
  perform app_private.require_command_access(item.business_id,'attachment_write');
  return true;
end $$;
revoke all on function app_private.can_upload_attachment(text) from public,anon,authenticated;
grant execute on function app_private.can_upload_attachment(text) to authenticated;
-- Keep 003's restrictive historical SELECT guard; add a separate restrictive INSERT guard.
create policy attachment_pending_upload on storage.objects as restrictive for insert to authenticated
  with check(bucket_id<>'tradebase-attachments' or app_private.can_upload_attachment(name));
-- Immutable objects: no overwrites, rename, metadata tampering or client deletes, even through unrelated policies.
create policy attachment_no_update on storage.objects as restrictive for update to authenticated
  using(bucket_id<>'tradebase-attachments') with check(bucket_id<>'tradebase-attachments');
create policy attachment_no_delete on storage.objects as restrictive for delete to authenticated
  using(bucket_id<>'tradebase-attachments');
update storage.buckets set file_size_limit=10485760,
  allowed_mime_types=array['image/png','image/jpeg','image/webp','application/pdf']
  where id='tradebase-attachments';

create function public.finalize_attachment(p_business_id uuid,p_attachment_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare item public.attachment_metadata; object_metadata jsonb;
begin
  perform app_private.require_command_access(p_business_id,'attachment_write');
  select * into item from public.attachment_metadata where business_id=p_business_id and id=p_attachment_id for update;
  if not found or item.actor_user_id<>auth.uid() or not app_private.can_access_attachment(item.object_path) then
    raise exception 'Attachment unavailable' using errcode='42501';
  end if;
  if item.status='archived' then raise exception 'Attachment is archived' using errcode='55000'; end if;
  select metadata into object_metadata from storage.objects where bucket_id='tradebase-attachments' and name=item.object_path;
  if not found or object_metadata->>'size' is distinct from item.size_bytes::text
      or object_metadata->>'mimetype' is distinct from item.mime_type then
    raise exception 'Storage size or MIME mismatch' using errcode='23514';
  end if;
  -- Storage metadata cannot prove SHA-256. This records a client assertion ONLY.
  update public.attachment_metadata set status='client_verified',client_verified_at=coalesce(client_verified_at,now())
    where business_id=p_business_id and id=p_attachment_id;
end $$;
create function public.archive_attachment(p_business_id uuid,p_attachment_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.require_command_access(p_business_id,'attachment_write');
  if not exists(select 1 from public.attachment_metadata where business_id=p_business_id and id=p_attachment_id
      and app_private.can_access_attachment(object_path)) then
    raise exception 'Attachment unavailable' using errcode='42501';
  end if;
  update public.attachment_metadata set status='archived',archived_at=coalesce(archived_at,now())
    where business_id=p_business_id and id=p_attachment_id;
end $$;
revoke all on function public.finalize_attachment(uuid,uuid),public.archive_attachment(uuid,uuid) from public,anon,authenticated;
grant execute on function public.finalize_attachment(uuid,uuid),public.archive_attachment(uuid,uuid) to authenticated;
commit;
