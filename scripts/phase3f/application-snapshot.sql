-- Sensitive application recovery snapshot; read only. Never commit results.
begin isolation level repeatable read read only;
set local statement_timeout='20s';
select jsonb_build_object('captured_at',clock_timestamp(),'tables',(select jsonb_object_agg(name,snapshot) from (
select 'app_private.business_creation_operations' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from app_private.business_creation_operations t
union all
select 'app_private.financial_command_children' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from app_private.financial_command_children t
union all
select 'app_private.financial_document_sequences' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from app_private.financial_document_sequences t
union all
select 'app_private.financial_walk_in_customers' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from app_private.financial_walk_in_customers t
union all
select 'app_private.firebase_identities' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from app_private.firebase_identities t
union all
select 'app_private.firebase_provisioning' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from app_private.firebase_provisioning t
union all
select 'app_private.lifecycle_permits' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from app_private.lifecycle_permits t
union all
select 'public.accounting_periods' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.accounting_periods t
union all
select 'public.attachment_metadata' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.attachment_metadata t
union all
select 'public.business_members' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.business_members t
union all
select 'public.business_settings' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.business_settings t
union all
select 'public.businesses' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.businesses t
union all
select 'public.catalog_items' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.catalog_items t
union all
select 'public.catalog_variant_links' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.catalog_variant_links t
union all
select 'public.categories' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.categories t
union all
select 'public.customers' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.customers t
union all
select 'public.financial_accounts' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.financial_accounts t
union all
select 'public.financial_audit' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.financial_audit t
union all
select 'public.financial_document_items' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.financial_document_items t
union all
select 'public.financial_documents' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.financial_documents t
union all
select 'public.journal_entries' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.journal_entries t
union all
select 'public.journal_lines' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.journal_lines t
union all
select 'public.ledger_accounts' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.ledger_accounts t
union all
select 'public.lifecycle_audit' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.lifecycle_audit t
union all
select 'public.operations' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.operations t
union all
select 'public.payment_allocations' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.payment_allocations t
union all
select 'public.payments' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.payments t
union all
select 'public.stock_balances' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.stock_balances t
union all
select 'public.stock_movements' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.stock_movements t
union all
select 'public.suppliers' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.suppliers t
union all
select 'public.units' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.units t
union all
select 'public.warehouses' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' order by to_jsonb(t)::text),''))) as snapshot from public.warehouses t
) s),'auth_fk_stubs',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'email',email)),'[]'::jsonb) from auth.users)) as phase3f_records;
commit;
