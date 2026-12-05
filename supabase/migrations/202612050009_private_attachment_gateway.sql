-- Additive opt-in boundary. Does not relocate/delete legacy bytes or invalidate cached URLs.
begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('tradebase-attachments-gateway','tradebase-attachments-gateway',false,10485760,
 array['image/png','image/jpeg','image/webp','application/pdf']);

create table app_private.attachment_gateway_locations (
 business_id uuid not null, attachment_id uuid not null,
 bucket_id text not null default 'tradebase-attachments-gateway' check(bucket_id='tradebase-attachments-gateway'),
 object_path text not null unique default ('v1/'||gen_random_uuid()::text||'/'||gen_random_uuid()::text),
 primary key(business_id,attachment_id),
 foreign key(business_id,attachment_id) references public.attachment_metadata(business_id,id),
 check(object_path ~ '^v1/[0-9a-f-]{36}/[0-9a-f-]{36}$')
);
alter table app_private.attachment_gateway_locations enable row level security;
revoke all on app_private.attachment_gateway_locations from public,anon,authenticated;

create function public.reserve_gateway_attachment(p_business_id uuid,p_attachment_id uuid)
returns table(bucket_id text,object_path text)
language plpgsql security definer set search_path='' as $$
declare item public.attachment_metadata;
begin
 perform app_private.require_command_access(p_business_id,'attachment_write');
 select * into item from public.attachment_metadata where business_id=p_business_id and id=p_attachment_id for update;
 if not found or item.actor_user_id is distinct from auth.uid() or item.status='archived'
   or not app_private.can_access_attachment(item.object_path) then
   raise exception 'Attachment unavailable' using errcode='42501';
 end if;
 if item.status='client_verified' then
   if not exists(select 1 from app_private.attachment_gateway_locations l
     where l.business_id=p_business_id and l.attachment_id=p_attachment_id) then
     raise exception 'Legacy object requires reviewed copy verification' using errcode='55000';
   end if;
   return query select l.bucket_id,l.object_path from app_private.attachment_gateway_locations l
     where l.business_id=p_business_id and l.attachment_id=p_attachment_id;
   return;
 end if;
 -- A reservation cannot silently switch an existing legacy upload to a new location.
 if exists(select 1 from storage.objects o where o.bucket_id='tradebase-attachments' and o.name=item.object_path) then
   raise exception 'Legacy object requires reviewed copy verification' using errcode='55000';
 end if;
 insert into app_private.attachment_gateway_locations(business_id,attachment_id)
 values(p_business_id,p_attachment_id) on conflict do nothing;
 return query select l.bucket_id,l.object_path from app_private.attachment_gateway_locations l
 where l.business_id=p_business_id and l.attachment_id=p_attachment_id;
end $$;
revoke all on function public.reserve_gateway_attachment(uuid,uuid) from public,anon,authenticated;
grant execute on function public.reserve_gateway_attachment(uuid,uuid) to authenticated;

create function app_private.can_upload_gateway_attachment(p_name text) returns boolean
language plpgsql volatile security definer set search_path='' as $$
declare item public.attachment_metadata;
begin
 select a.* into item from public.attachment_metadata a
 join app_private.attachment_gateway_locations l on l.business_id=a.business_id and l.attachment_id=a.id
 where l.object_path=p_name;
 if not found or item.status<>'pending' or item.actor_user_id is distinct from auth.uid()
   or not app_private.can_access_attachment(item.object_path) then return false; end if;
 perform app_private.require_command_access(item.business_id,'attachment_write');
 return true;
end $$;
revoke all on function app_private.can_upload_gateway_attachment(text) from public,anon,authenticated;
grant execute on function app_private.can_upload_gateway_attachment(text) to authenticated;

-- Restrictive guards survive unrelated permissive policies. SELECT covers direct
-- authenticated download, signing and list APIs. No SELECT is granted to clients.
create policy gateway_no_client_read on storage.objects as restrictive for select to anon,authenticated
 using(bucket_id<>'tradebase-attachments-gateway');
create policy gateway_no_client_update on storage.objects as restrictive for update to anon,authenticated
 using(bucket_id<>'tradebase-attachments-gateway') with check(bucket_id<>'tradebase-attachments-gateway');
create policy gateway_no_client_delete on storage.objects as restrictive for delete to anon,authenticated
 using(bucket_id<>'tradebase-attachments-gateway');
create policy gateway_insert_guard on storage.objects as restrictive for insert to authenticated
 with check(bucket_id<>'tradebase-attachments-gateway' or app_private.can_upload_gateway_attachment(name));
create policy gateway_anon_insert_guard on storage.objects as restrictive for insert to anon
 with check(bucket_id<>'tradebase-attachments-gateway');
create policy gateway_pending_upload on storage.objects for insert to authenticated
 with check(bucket_id='tradebase-attachments-gateway' and app_private.can_upload_gateway_attachment(name));
-- Once opted in, prevent later uploads to the old canonical identity too.
create function app_private.is_gateway_attachment(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.attachment_metadata a join app_private.attachment_gateway_locations l
 on l.business_id=a.business_id and l.attachment_id=a.id where a.object_path=p_name)
$$;
revoke all on function app_private.is_gateway_attachment(text) from public,anon,authenticated;
grant execute on function app_private.is_gateway_attachment(text) to authenticated;
create policy gateway_no_legacy_upload on storage.objects as restrictive for insert to authenticated
 with check(bucket_id<>'tradebase-attachments' or not app_private.is_gateway_attachment(name));

create or replace function public.finalize_attachment(p_business_id uuid,p_attachment_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare item public.attachment_metadata; object_metadata jsonb; location app_private.attachment_gateway_locations;
begin
 perform app_private.require_command_access(p_business_id,'attachment_write');
 select * into item from public.attachment_metadata where business_id=p_business_id and id=p_attachment_id for update;
 if not found or item.actor_user_id is distinct from auth.uid() or not app_private.can_access_attachment(item.object_path) then
   raise exception 'Attachment unavailable' using errcode='42501'; end if;
 if item.status='archived' then raise exception 'Attachment is archived' using errcode='55000'; end if;
 select * into location from app_private.attachment_gateway_locations where business_id=p_business_id and attachment_id=p_attachment_id;
 select metadata into object_metadata from storage.objects
 where bucket_id=coalesce(location.bucket_id,'tradebase-attachments') and name=coalesce(location.object_path,item.object_path);
 if not found or object_metadata->>'size' is distinct from item.size_bytes::text
   or object_metadata->>'mimetype' is distinct from item.mime_type then
   raise exception 'Storage size or MIME mismatch' using errcode='23514'; end if;
 -- This remains a client assertion. The gateway hashes actual bytes on every read.
 update public.attachment_metadata set status='client_verified',client_verified_at=coalesce(client_verified_at,now())
 where business_id=p_business_id and id=p_attachment_id;
end $$;

-- Service-only resolver: verified /user identity and verified token session_id
-- originate in the handler, never the client body. Session existence prevents
-- reuse of an otherwise unexpired access JWT after server-side sign-out.
create function public.resolve_private_attachment_download(
 p_user_id uuid,p_session_id uuid,p_business_id uuid,p_attachment_id uuid)
returns table(bucket_id text,object_path text,name text,mime_type text,size_bytes bigint,expected_sha256 text)
language plpgsql stable security definer set search_path='' as $$
begin
 if not exists(select 1 from auth.sessions s where s.id=p_session_id and s.user_id=p_user_id) then return; end if;
 return query select coalesce(l.bucket_id,'tradebase-attachments'),coalesce(l.object_path,a.object_path),
 a.name,a.mime_type,a.size_bytes,a.expected_sha256
 from public.attachment_metadata a
 join public.businesses b on b.id=a.business_id and b.archived_at is null
 join public.business_members m on m.business_id=a.business_id and m.user_id=p_user_id
   and m.active and m.role in ('owner','admin','member')
 left join app_private.attachment_gateway_locations l on l.business_id=a.business_id and l.attachment_id=a.id
 where a.business_id=p_business_id and a.id=p_attachment_id and a.archived_at is null
   and (a.status='client_verified' or (a.status='pending' and a.actor_user_id=p_user_id));
end $$;
revoke all on function public.resolve_private_attachment_download(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.resolve_private_attachment_download(uuid,uuid,uuid,uuid) to service_role;
commit;
