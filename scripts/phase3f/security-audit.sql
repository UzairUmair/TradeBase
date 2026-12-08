-- Additional bounded read-only security/managed-resource inventory.
begin isolation level repeatable read read only;
set local statement_timeout='20s';
select jsonb_build_object(
 'captured_at',clock_timestamp(),
 'managed_schema_counts',(select jsonb_agg(to_jsonb(x)) from (select n.nspname as schema,
  (select count(*) from pg_class c where c.relnamespace=n.oid and c.relkind in ('r','p')) as tables,
  (select count(*) from pg_class c where c.relnamespace=n.oid and c.relkind in ('v','m')) as views,
  (select count(*) from pg_proc p where p.pronamespace=n.oid) as routines
  from pg_namespace n where n.nspname not like 'pg_%' and n.nspname<>'information_schema' order by n.nspname) x),
 'event_triggers',(select jsonb_agg(jsonb_build_object('name',evtname,'event',evtevent,'enabled',evtenabled,'function',evtfoid::regprocedure::text)) from pg_event_trigger),
 'vault_secret_count',(select count(*) from vault.secrets),
 'managed_objects',jsonb_build_object(
  'relations',(select jsonb_agg(jsonb_build_object('schema',n.nspname,'name',c.relname,'kind',c.relkind,'owner',pg_get_userbyid(c.relowner),'rls',c.relrowsecurity,'acl',c.relacl,'view_definition',case when c.relkind in ('v','m') then pg_get_viewdef(c.oid,true) end) order by n.nspname,c.relname) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname not like 'pg_%' and n.nspname not in ('information_schema','public','app_private') and c.relkind in ('r','p','v','m','S')),
  'routines',(select jsonb_agg(jsonb_build_object('schema',n.nspname,'name',p.proname,'signature',pg_get_function_identity_arguments(p.oid),'kind',p.prokind,'owner',pg_get_userbyid(p.proowner),'security_definer',p.prosecdef,'acl',p.proacl) order by n.nspname,p.proname,pg_get_function_identity_arguments(p.oid)) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname not like 'pg_%' and n.nspname not in ('information_schema','public','app_private')),
  'constraints',(select jsonb_agg(jsonb_build_object('schema',n.nspname,'table',c.conrelid::regclass::text,'name',c.conname,'definition',pg_get_constraintdef(c.oid))) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname not like 'pg_%' and n.nspname not in ('information_schema','public','app_private')),
  'indexes',(select jsonb_agg(jsonb_build_object('schema',n.nspname,'name',c.relname,'definition',pg_get_indexdef(c.oid))) from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='i' and n.nspname not like 'pg_%' and n.nspname not in ('information_schema','public','app_private')),
  'triggers',(select jsonb_agg(jsonb_build_object('schema',n.nspname,'name',t.tgname,'definition',pg_get_triggerdef(t.oid))) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where not t.tgisinternal and n.nspname not like 'pg_%' and n.nspname not in ('information_schema','public','app_private')),
  'policies',(select jsonb_agg(to_jsonb(p)) from pg_policies p where p.schemaname not like 'pg_%' and p.schemaname not in ('information_schema','public','app_private')),
  'types',(select jsonb_agg(jsonb_build_object('schema',n.nspname,'name',t.typname,'kind',t.typtype)) from pg_type t join pg_namespace n on n.oid=t.typnamespace where t.typtype in ('e','d') and n.nspname not like 'pg_%' and n.nspname not in ('information_schema','public','app_private'))
 ),
 'migration_statements_private',(select jsonb_agg(to_jsonb(m) order by version) from supabase_migrations.schema_migrations m),
 'roles',(select jsonb_agg(jsonb_build_object('name',rolname,'login',rolcanlogin,'superuser',rolsuper,'bypass_rls',rolbypassrls,'replication',rolreplication)) from pg_roles where rolname in ('anon','authenticated','service_role','authenticator','postgres')),
 'security',jsonb_build_object(
  'public_tables_without_rls',(select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') and not c.relrowsecurity),
  'unvalidated_constraints',(select count(*) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname in ('public','app_private') and not c.convalidated),
  'invalid_indexes',(select count(*) from pg_index i join pg_class t on t.oid=i.indrelid join pg_namespace n on n.oid=t.relnamespace where n.nspname in ('public','app_private') and (not i.indisvalid or not i.indisready)),
  'unsafe_definer_search_path',(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prosecdef and not exists(select 1 from unnest(p.proconfig) v where v like 'search_path=%')),
  'anonymous_application_table_privileges',(select count(*) from information_schema.role_table_grants where table_schema in ('public','app_private') and grantee='anon'),
  'client_financial_mutation_grants',(select count(*) from information_schema.role_table_grants where table_schema='public' and table_name in ('operations','financial_documents','financial_document_items','journal_entries','journal_lines','stock_movements','stock_balances','payments','payment_allocations','financial_audit') and grantee in ('anon','authenticated') and privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE')),
  'memberships_by_role',(select jsonb_agg(to_jsonb(x)) from (select role,active,count(*) from public.business_members group by role,active) x)
 ),
 'database_statistics',(select jsonb_build_object('stats_reset',stats_reset,'commits',xact_commit,'rollbacks',xact_rollback,'deadlocks',deadlocks,'temporary_bytes',temp_bytes) from pg_stat_database where datname=current_database()),
 'unindexed_foreign_keys',(select jsonb_agg(jsonb_build_object('table',c.conrelid::regclass::text,'name',c.conname,'definition',pg_get_constraintdef(c.oid))) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where c.contype='f' and n.nspname in ('public','app_private') and not exists(select 1 from pg_index i where i.indrelid=c.conrelid and i.indisvalid and i.indpred is null and i.indexprs is null and (i.indkey::smallint[])[0:cardinality(c.conkey)-1] @> c.conkey)),
 'duplicate_index_candidates',(select jsonb_agg(jsonb_build_object('first',a.indexrelid::regclass::text,'second',b.indexrelid::regclass::text)) from pg_index a join pg_index b on a.indrelid=b.indrelid and a.indexrelid<b.indexrelid and a.indkey=b.indkey and a.indclass=b.indclass and a.indcollation=b.indcollation and a.indoption=b.indoption and a.indisunique=b.indisunique and coalesce(a.indexprs::text,'')=coalesce(b.indexprs::text,'') and coalesce(a.indpred::text,'')=coalesce(b.indpred::text,'') join pg_class t on t.oid=a.indrelid join pg_namespace n on n.oid=t.relnamespace where n.nspname in ('public','app_private'))
) as phase3f_security;
commit;
