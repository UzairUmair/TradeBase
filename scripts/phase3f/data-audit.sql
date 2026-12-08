-- Aggregates and identifiers only. Capture privately; never publish identity/record rows.
begin isolation level repeatable read read only;
set local statement_timeout='20s';
select jsonb_build_object(
 'captured_at',clock_timestamp(),
 'auth_summary',(select jsonb_build_object('users',count(*),'email_confirmed',count(*) filter(where email_confirmed_at is not null),'anonymous',count(*) filter(where is_anonymous),'banned',count(*) filter(where banned_until>now())) from auth.users),
 'identity_summary',(select jsonb_build_object('mappings',count(*),'revoked',count(*) filter(where revoked_at is not null),'missing_auth',count(*) filter(where not exists(select 1 from auth.users u where u.id=f.user_id))) from app_private.firebase_identities f),
 'provisioning_summary',(select jsonb_build_object('reservations',count(*),'without_mapping',count(*) filter(where not exists(select 1 from app_private.firebase_identities f where f.project_id=p.project_id and f.subject=p.subject))) from app_private.firebase_provisioning p),
 'users',(select jsonb_agg(jsonb_build_object('id',u.id,'email',u.email,'created_at',u.created_at,'last_sign_in_at',u.last_sign_in_at,'providers',u.raw_app_meta_data->'providers','canonical_project',u.raw_app_meta_data->>'tradebase_firebase_project','canonical_subject',u.raw_app_meta_data->>'tradebase_firebase_subject','owned_businesses',(select count(*) from public.businesses b where b.owner_user_id=u.id),'memberships',(select count(*) from public.business_members m where m.user_id=u.id),'sessions',(select count(*) from auth.sessions s where s.user_id=u.id))) from auth.users u),
 'businesses',(select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,'owner',b.owner_user_id,'archived_at',b.archived_at,'memberships',(select count(*) from public.business_members m where m.business_id=b.id),'operations',(select count(*) from public.operations o where o.business_id=b.id),'documents',(select count(*) from public.financial_documents d where d.business_id=b.id),'journal_entries',(select count(*) from public.journal_entries j where j.business_id=b.id),'journal_lines',(select count(*) from public.journal_lines j where j.business_id=b.id),'attachments',(select count(*) from public.attachment_metadata a where a.business_id=b.id))) from public.businesses b),
 'buckets',(select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,'public',b.public,'file_size_limit',b.file_size_limit,'allowed_mime_types',b.allowed_mime_types,'objects',(select count(*) from storage.objects o where o.bucket_id=b.id),'metadata_bytes',(select coalesce(sum((o.metadata->>'size')::bigint),0) from storage.objects o where o.bucket_id=b.id))) from storage.buckets b),
 'objects',(select jsonb_agg(jsonb_build_object('id',o.id,'bucket',o.bucket_id,'path',o.name,'owner_id',o.owner_id,'size',o.metadata->>'size','mime',o.metadata->>'mimetype','updated_at',o.updated_at,'attachment_id',a.id,'business_id',a.business_id,'expected_sha256',a.expected_sha256,'attachment_status',a.status)) from storage.objects o left join public.attachment_metadata a on o.bucket_id='tradebase-attachments' and o.name=a.object_path),
 'integrity',jsonb_build_object(
  'business_owner_missing', (select count(*) from public.businesses b left join auth.users u on u.id=b.owner_user_id where u.id is null),
  'owner_membership_missing',(select count(*) from public.businesses b where not exists(select 1 from public.business_members m where m.business_id=b.id and m.user_id=b.owner_user_id and m.role='owner' and m.active)),
  'membership_orphans',(select count(*) from public.business_members m left join public.businesses b on b.id=m.business_id left join auth.users u on u.id=m.user_id where b.id is null or u.id is null),
  'posted_journal_imbalances',(select count(*) from (select j.id from public.journal_entries j left join public.journal_lines l on l.business_id=j.business_id and l.journal_entry_id=j.id where j.state='posted' group by j.id having coalesce(sum(l.debit_minor-l.credit_minor),0)<>0) x),
  'negative_stock_balances',(select count(*) from public.stock_balances where quantity_milli<0),
  'duplicate_operation_ids',(select count(*) from (select business_id,id from public.operations group by business_id,id having count(*)>1) x),
  'legacy_metadata_without_object',(select count(*) from public.attachment_metadata a where a.status='client_verified' and not exists(select 1 from storage.objects o where o.bucket_id='tradebase-attachments' and o.name=a.object_path)),
  'legacy_objects_without_metadata',(select count(*) from storage.objects o where o.bucket_id='tradebase-attachments' and not exists(select 1 from public.attachment_metadata a where a.object_path=o.name))
 )
) as phase3f_data;
commit;
