-- Inspect the installed PostgreSQL controls independently of command happy paths.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE item record;
BEGIN
  FOR item IN
    SELECT n.nspname,c.relname,c.relrowsecurity
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p')
      AND EXISTS(SELECT FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='business_id' AND NOT a.attisdropped)
  LOOP
    IF NOT item.relrowsecurity THEN RAISE EXCEPTION 'Missing RLS: %.%',item.nspname,item.relname; END IF;
    IF item.relname NOT IN ('customers','suppliers','warehouses','catalog_items')
      AND (has_table_privilege('authenticated',format('%I.%I',item.nspname,item.relname),'INSERT')
        OR has_table_privilege('authenticated',format('%I.%I',item.nspname,item.relname),'UPDATE')
        OR has_table_privilege('authenticated',format('%I.%I',item.nspname,item.relname),'DELETE')) THEN
      RAISE EXCEPTION 'Direct client write grant on controlled table: %',item.relname;
    END IF;
  END LOOP;
  FOR item IN
    SELECT p.oid,p.proname,p.proconfig,p.proacl,p.proowner
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname IN ('public','app_private') AND p.prosecdef
  LOOP
    IF NOT EXISTS(SELECT FROM unnest(item.proconfig) setting WHERE setting ~ '^search_path=' AND setting !~ '(^|[, =])public([, ]|$)') THEN
      RAISE EXCEPTION 'Unhardened definer search path: %',item.proname;
    END IF;
    IF EXISTS(SELECT FROM aclexplode(coalesce(item.proacl,acldefault('f',item.proowner))) acl WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE') THEN
      RAISE EXCEPTION 'PUBLIC execution of definer: %',item.proname;
    END IF;
    IF has_function_privilege('anon',item.oid,'EXECUTE') THEN RAISE EXCEPTION 'Anonymous definer execution: %',item.proname; END IF;
  END LOOP;
END $$;
SELECT 'PASS: scoped-table RLS, controlled write grants and definer privileges' AS acceptance;
ROLLBACK;
