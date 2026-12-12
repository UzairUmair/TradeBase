-- Read-only statement for the legacy TradeBase schema. Download the complete
-- result as a private CSV. Never commit the result to the repository.
select 'public.accounting_periods' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.accounting_periods r
union all
select 'public.attachment_metadata' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.attachment_metadata r
union all
select 'public.business_members' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.business_members r
union all
select 'public.business_settings' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.business_settings r
union all
select 'public.businesses' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.businesses r
union all
select 'public.catalog_items' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.catalog_items r
union all
select 'public.catalog_variant_links' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.catalog_variant_links r
union all
select 'public.categories' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.categories r
union all
select 'public.customers' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.customers r
union all
select 'public.financial_accounts' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.financial_accounts r
union all
select 'public.financial_audit' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.financial_audit r
union all
select 'public.financial_corrections' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.financial_corrections r
union all
select 'public.financial_document_items' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.financial_document_items r
union all
select 'public.financial_documents' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.financial_documents r
union all
select 'public.financial_drafts' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.financial_drafts r
union all
select 'public.journal_entries' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.journal_entries r
union all
select 'public.journal_lines' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.journal_lines r
union all
select 'public.ledger_accounts' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.ledger_accounts r
union all
select 'public.lifecycle_audit' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.lifecycle_audit r
union all
select 'public.master_audit' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.master_audit r
union all
select 'public.operations' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.operations r
union all
select 'public.payment_allocations' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.payment_allocations r
union all
select 'public.payments' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.payments r
union all
select 'public.stock_balances' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.stock_balances r
union all
select 'public.stock_movements' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.stock_movements r
union all
select 'public.suppliers' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.suppliers r
union all
select 'public.units' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.units r
union all
select 'public.warehouses' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from public.warehouses r
union all
select 'app_private.business_creation_operations' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from app_private.business_creation_operations r
union all
select 'app_private.business_sync_state' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from app_private.business_sync_state r
union all
select 'app_private.financial_command_children' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from app_private.financial_command_children r
union all
select 'app_private.financial_document_sequences' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from app_private.financial_document_sequences r
union all
select 'app_private.financial_walk_in_customers' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from app_private.financial_walk_in_customers r
union all
select 'app_private.firebase_identities' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from app_private.firebase_identities r
union all
select 'app_private.firebase_provisioning' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from app_private.firebase_provisioning r
union all
select 'app_private.firebase_revocations' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from app_private.firebase_revocations r
union all
select 'app_private.master_create_receipts' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from app_private.master_create_receipts r
union all
select 'app_private.sync_changes' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from app_private.sync_changes r
union all
select 'app_private.sync_command_receipts' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from app_private.sync_command_receipts r
union all
select 'app_private.sync_current_rows' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from app_private.sync_current_rows r
union all
select 'app_private.sync_document_number_claims' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from app_private.sync_document_number_claims r
union all
select 'app_private.sync_document_number_reservations' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from app_private.sync_document_number_reservations r
union all
select 'app_private.sync_document_numbering_authority' as relation, count(*) as row_count,
  coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)::text as payload from app_private.sync_document_numbering_authority r
union all
select 'auth.users', count(*), coalesce(jsonb_agg(jsonb_build_object('id',id)), '[]'::jsonb)::text from auth.users
union all
select 'storage.objects', count(*), coalesce(jsonb_agg(jsonb_build_object(
  'id',id,'bucket_id',bucket_id,'name',name,'owner',owner,'owner_id',owner_id,
  'metadata',metadata,'created_at',created_at,'updated_at',updated_at)), '[]'::jsonb)::text from storage.objects
union all
select 'app_private.sync_devices',count(*),'[]'::text from app_private.sync_devices
union all
select 'app_private.sync_device_transfers',count(*),'[]'::text from app_private.sync_device_transfers;
