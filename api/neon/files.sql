-- Apply after the existing migrations and the Worker session resolver.
begin;

do $$ begin
  if not exists (select from pg_roles where rolname = 'tradebase_files_api') then
    create role tradebase_files_api nologin;
  end if;
end $$;
grant usage on schema tradebase_api to tradebase_files_api;

create function tradebase_api.enter_file_write(
  p_business uuid, p_attachment uuid, p_device uuid, p_generation bigint
) returns void
language plpgsql security definer set search_path = pg_catalog as $$
begin
  if p_device is null and p_generation is null then
    perform app_private.require_command_access(p_business, 'attachment_write');
    return;
  end if;
  if p_device is null or p_generation is null or p_generation < 1 then
    raise exception 'Invalid attachment device scope' using errcode = '22023';
  end if;
  perform app_private.assert_sync_device(p_business, p_device, p_generation);
  insert into app_private.sync_command_context(transaction_id, backend_pid, business_id, actor_user_id, operation_id)
    values (pg_current_xact_id(), pg_backend_pid(), p_business, auth.uid(), p_attachment);
  perform app_private.require_command_access(p_business, 'attachment_write');
end;
$$;
revoke all on function tradebase_api.enter_file_write(uuid,uuid,uuid,bigint) from public;

create function tradebase_api.leave_file_write(p_business uuid, p_attachment uuid) returns void
language sql security definer set search_path = pg_catalog as $$
  delete from app_private.sync_command_context c
  where c.transaction_id = pg_current_xact_id() and c.backend_pid = pg_backend_pid()
    and c.business_id = p_business and c.actor_user_id = auth.uid() and c.operation_id = p_attachment
$$;
revoke all on function tradebase_api.leave_file_write(uuid,uuid) from public;

create function tradebase_api.invoke_worker_file_rpc(
  p_token_hash bytea, p_operation text, p_body jsonb, p_device uuid, p_generation bigint
) returns jsonb
language plpgsql security definer set search_path = pg_catalog
as $$
declare
  business uuid;
  attachment uuid;
  result jsonb;
  count_existing bigint;
  bytes_existing numeric;
begin
  perform * from tradebase_api.resolve_worker_session(p_token_hash);
  if not found then raise exception 'Session unavailable' using errcode = '28000'; end if;
  if jsonb_typeof(p_body) is distinct from 'object' then
    raise exception 'Invalid request body' using errcode = '22023';
  end if;
  if p_operation = 'metadata_create' then
    business := (p_body->>'business_id')::uuid;
    attachment := (p_body->>'id')::uuid;
    if (p_body->>'actor_user_id')::uuid is distinct from auth.uid() then
      raise exception 'Attachment unavailable' using errcode = '42501';
    end if;
  elsif p_operation in ('reserve', 'archive') then
    business := (p_body->>'p_business_id')::uuid;
    attachment := (p_body->>'p_attachment_id')::uuid;
  else
    raise exception 'Unsupported file operation' using errcode = '0A000';
  end if;
  if business is null or attachment is null then
    raise exception 'Invalid attachment identity' using errcode = '22023';
  end if;
  perform tradebase_api.enter_file_write(business, attachment, p_device, p_generation);

  case p_operation
    when 'metadata_create' then
      if not exists (select 1 from public.attachment_metadata a where a.business_id = business and a.id = attachment) then
        -- The business row lock held by enter_file_write serializes quota
        -- decisions. Count retained objects and pending reservations.
        select count(*), coalesce(sum(a.size_bytes),0) into count_existing, bytes_existing
          from public.attachment_metadata a where a.business_id = business;
        if count_existing >= 1000 or bytes_existing + (p_body->>'size_bytes')::bigint > 67108864 then
          raise exception 'Attachment storage limit reached' using errcode = '23514';
        end if;
        insert into public.attachment_metadata(business_id,id,entity_type,entity_id,actor_user_id,name,mime_type,size_bytes,expected_sha256)
          values (business,attachment,p_body->>'entity_type',(p_body->>'entity_id')::uuid,
            auth.uid(),p_body->>'name',p_body->>'mime_type',(p_body->>'size_bytes')::bigint,p_body->>'expected_sha256');
      end if;
    when 'reserve' then
      select coalesce(jsonb_agg(to_jsonb(l)), '[]'::jsonb) into result
        from public.reserve_gateway_attachment(business, attachment) l;
    when 'archive' then
      perform public.archive_attachment(business, attachment);
  end case;

  perform tradebase_api.leave_file_write(business, attachment);
  perform set_config('tradebase.worker_claims', '', true);
  return result;
end;
$$;

create function tradebase_api.attachment_upload_grant(
  p_token_hash bytea, p_object_path text, p_device uuid, p_generation bigint
)
returns table(bucket_id text, object_path text, name text, mime_type text, size_bytes bigint, expected_sha256 text)
language plpgsql security definer set search_path = pg_catalog
as $$
declare item record;
begin
  perform * from tradebase_api.resolve_worker_session(p_token_hash);
  if not found or p_object_path is null then
    perform set_config('tradebase.worker_claims', '', true);
    return;
  end if;
  select a.business_id, a.id into item
    from app_private.attachment_gateway_locations l
    join public.attachment_metadata a on a.business_id = l.business_id and a.id = l.attachment_id
    where l.object_path = p_object_path and a.actor_user_id = auth.uid()
      and a.status = 'pending' and a.archived_at is null;
  if not found then
    perform set_config('tradebase.worker_claims', '', true);
    return;
  end if;
  perform tradebase_api.enter_file_write(item.business_id, item.id, p_device, p_generation);
  return query
    select l.bucket_id, l.object_path, a.name, a.mime_type, a.size_bytes::bigint, a.expected_sha256
    from app_private.attachment_gateway_locations l
    join public.attachment_metadata a on a.business_id = l.business_id and a.id = l.attachment_id
    where l.object_path = p_object_path and a.actor_user_id = auth.uid()
      and a.status = 'pending' and a.archived_at is null and app_private.can_access_attachment(a.object_path);
  perform tradebase_api.leave_file_write(item.business_id, item.id);
  perform set_config('tradebase.worker_claims', '', true);
end;
$$;

create function tradebase_api.attachment_download_grant(p_token_hash bytea, p_business_id uuid, p_attachment_id uuid)
returns table(bucket_id text, object_path text, name text, mime_type text, size_bytes bigint, expected_sha256 text)
language plpgsql security definer set search_path = pg_catalog
as $$
declare actor record;
begin
  select * into actor from tradebase_api.resolve_worker_session(p_token_hash);
  if not found then
    perform set_config('tradebase.worker_claims', '', true);
    return;
  end if;
  return query select d.bucket_id, d.object_path, d.name, d.mime_type, d.size_bytes, d.expected_sha256
    from public.resolve_private_attachment_download(actor.account_id, actor.session_id, p_business_id, p_attachment_id) d;
  perform set_config('tradebase.worker_claims', '', true);
end;
$$;

-- The Worker invokes this only after checking the R2 object's native checksum,
-- length and content type. Recheck the session and authorization inside the
-- transaction that records evidence and finalizes the attachment.
create function tradebase_api.finalize_worker_attachment(
  p_token_hash bytea, p_business_id uuid, p_attachment_id uuid, p_object_path text, p_sha256 text,
  p_device uuid, p_generation bigint
) returns void
language plpgsql security definer set search_path = pg_catalog
as $$
declare item record;
begin
  perform * from tradebase_api.resolve_worker_session(p_token_hash);
  if not found then raise exception 'Session unavailable' using errcode = '42501'; end if;
  perform tradebase_api.enter_file_write(p_business_id, p_attachment_id, p_device, p_generation);
  select a.*, coalesce(l.bucket_id,'tradebase-attachments') as storage_bucket,
    coalesce(l.object_path,a.object_path) as storage_path into item
    from public.attachment_metadata a
    left join app_private.attachment_gateway_locations l on l.business_id = a.business_id and l.attachment_id = a.id
    where a.business_id = p_business_id and a.id = p_attachment_id
    for update of a;
  if not found or item.actor_user_id is distinct from auth.uid() or item.archived_at is not null
    or item.status not in ('pending', 'client_verified')
    or not app_private.can_access_attachment(item.object_path) then
    raise exception 'Attachment unavailable' using errcode = '42501';
  end if;
  if item.storage_path is distinct from p_object_path or item.expected_sha256 is distinct from p_sha256 then
    raise exception 'Attachment evidence does not match' using errcode = '23514';
  end if;
  insert into storage.objects(bucket_id, name, metadata)
    values (item.storage_bucket, item.storage_path, jsonb_build_object('size',item.size_bytes,'mimetype',item.mime_type))
    on conflict (bucket_id, name) do nothing;
  if item.status = 'pending' then
    perform public.finalize_attachment(p_business_id, p_attachment_id);
  end if;
  perform tradebase_api.leave_file_write(p_business_id, p_attachment_id);
  perform set_config('tradebase.worker_claims', '', true);
end;
$$;

revoke all on function tradebase_api.invoke_worker_file_rpc(bytea,text,jsonb,uuid,bigint),
  tradebase_api.attachment_upload_grant(bytea,text,uuid,bigint),
  tradebase_api.attachment_download_grant(bytea,uuid,uuid),
  tradebase_api.finalize_worker_attachment(bytea,uuid,uuid,text,text,uuid,bigint)
  from public, anon, authenticated, service_role;
grant execute on function tradebase_api.invoke_worker_file_rpc(bytea,text,jsonb,uuid,bigint),
  tradebase_api.attachment_upload_grant(bytea,text,uuid,bigint),
  tradebase_api.attachment_download_grant(bytea,uuid,uuid),
  tradebase_api.finalize_worker_attachment(bytea,uuid,uuid,text,text,uuid,bigint)
  to tradebase_files_api;

commit;
