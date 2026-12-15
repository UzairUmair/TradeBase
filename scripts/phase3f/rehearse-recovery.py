"""Restore an encrypted application snapshot ONLY into a newly created local DB.

Uses native test Auth/Storage stubs. This is not a hosted Auth or Storage restore.
No hosted connection arguments, drops, resets, or existing DB targets are accepted.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import uuid
from importlib.util import spec_from_file_location, module_from_spec

spec = spec_from_file_location('capture_analysis', Path(__file__).with_name('analyze-captures.py'))
analysis = module_from_spec(spec)
spec.loader.exec_module(analysis)


def ident(value):
    if not re.fullmatch('[a-z_][a-z_0-9]*', value):
        raise RuntimeError('Unexpected SQL identifier')
    return '"' + value + '"'


def literal(value):
    return "'" + value.replace("'", "''") + "'"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--private-root', type=Path, required=True)
    parser.add_argument('--pg-bin', type=Path, required=True)
    parser.add_argument('--password-file', type=Path, required=True)
    parser.add_argument('--port', type=int, default=5432)
    parser.add_argument('--verify-additive-upgrade', action='store_true')
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    args.private_root = args.private_root.resolve()
    if args.private_root == root or root in args.private_root.parents:
        raise RuntimeError('Private captures and diagnostics must remain outside Git.')
    capture = analysis.read_capture(args.private_root, 'hosted-application-records')
    catalog = analysis.read_capture(args.private_root, 'hosted-catalog')
    env = os.environ.copy()
    env['PGPASSWORD'] = args.password_file.read_text().strip()
    env['PGCONNECT_TIMEOUT'] = '5'
    env['PGOPTIONS'] = '-c client_min_messages=warning -c statement_timeout=30000 -c lock_timeout=10000 -c timezone=UTC'
    database = 'tradebase_test_recovery_' + uuid.uuid4().hex[:12]
    common = ['-w','-h','127.0.0.1','-p',str(args.port),'-U','postgres']

    def run(command, sql=None):
        result = subprocess.run(command, input=sql, capture_output=True, text=True, encoding='utf-8', env=env)
        if result.returncode:
            error = json.dumps({'command': Path(command[0]).name, 'stderr': result.stderr}).encode()
            (args.private_root / ('recovery-error-' + uuid.uuid4().hex[:8] + '.dpapi')).write_bytes(analysis.load_crypto()(error))
            raise RuntimeError('Recovery step failed; encrypted diagnostics retained outside Git.')
        return result.stdout.strip()

    run([str(args.pg_bin / 'createdb.exe'), *common, database])
    print('Created isolated recovery database: ' + database, flush=True)
    psql = [str(args.pg_bin / 'psql.exe'), *common, '-d',database,'-X','-q','-t','-A','-v','ON_ERROR_STOP=1']
    run([*psql, '-f', str(root / 'api/supabase/tests/bootstrap-native.sql')])
    migrations = sorted((root / 'api/supabase/migrations').glob('*.sql'))
    baseline = [m for m in migrations if m.name[:12] <= '202612040008' or m.name[:12] in ('202612070013','202612070014')]
    if len(baseline) != 10:
        raise RuntimeError('Unexpected baseline: review before use.')
    for migration in baseline:
        run([*psql,'-f',str(migration)])
    print('PASS: recreated observed migration baseline 001-008 plus 013-014.', flush=True)
    for function in catalog['functions']:
        if hashlib.md5(function['definition'].encode()).hexdigest() != function['definition_md5']:
            raise RuntimeError('Catalog text differs from server digest; recapture textContent.')
    local_functions = json.loads(run(psql, "select jsonb_agg(jsonb_build_object('schema',n.nspname,'name',p.proname,'signature',pg_get_function_identity_arguments(p.oid),'definition',pg_get_functiondef(p.oid),'definition_md5',md5(pg_get_functiondef(p.oid)))) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','app_private') and p.prokind='f';"))
    key = lambda f: (f['schema'],f['name'],f['signature'])
    # The first SQL-editor deployment added indentation in nine 001 routines.
    # These routines contain no multiline string literals. Compare only that
    # reviewed formatting allowance; never ignore arbitrary SQL token changes.
    indentation_allowlist = {'can_manage','check_business_owner','is_member','is_signed_in',
        'prevent_business_move','prevent_membership_move','create_business',
        'set_business_member','transfer_business_ownership'}
    def normalize(function):
        text = function['definition'].replace('\r\n','\n').replace('\r','\n')
        if function['name'] in indentation_allowlist:
            text = '\n'.join(line.lstrip(' \t') for line in text.split('\n'))
        return text
    local = {key(f):normalize(f) for f in local_functions}
    hosted = {key(f):normalize(f) for f in catalog['functions']}
    if local != hosted:
        mismatches = ['.'.join(k[:2]) + '(' + k[2] + ')' for k in hosted if local.get(k) != hosted[k]]
        print(json.dumps({'function_drift': mismatches, 'extra_local': ['.'.join(k[:2]) for k in local if k not in hosted]}))
        raise RuntimeError('Function baseline differs; review before restore.')
    print('PASS: all ' + str(len(hosted)) + ' hosted function digests verified; baseline matches with reviewed indentation/line-ending allowance for nine 001 routines.', flush=True)
    # Only the new native harness DB uses replication mode, to preserve immutable
    # historical records without firing business creation/audit triggers again.
    restore = ['begin;', "set local session_replication_role='replica';", "set local standard_conforming_strings=on;"]
    auth = json.dumps(capture['auth_fk_stubs'], ensure_ascii=False)
    restore.append('insert into auth.users select * from jsonb_populate_recordset(null::auth.users,' + literal(auth) + '::jsonb);')
    for name, table in sorted(capture['tables'].items()):
        schema, relation = name.split('.')
        qualified = ident(schema) + '.' + ident(relation)
        if schema not in ('public','app_private'):
            raise RuntimeError('Unexpected snapshot schema')
        if run(psql, 'select count(*) from ' + qualified + ';') != '0':
            raise RuntimeError('New baseline contains application rows; review.')
        payload = json.dumps(table['rows'], ensure_ascii=False)
        columns = [ident(c['name']) for c in catalog['columns'] if c['schema'] == schema and c['table'] == relation and not c['generated']]
        names = ','.join(columns)
        restore.append('insert into ' + qualified + '(' + names + ') select ' + names + ' from jsonb_populate_recordset(null::' + qualified + ',' + literal(payload) + '::jsonb);')
    restore.append('commit;')
    run(psql, '\n'.join(restore))
    total = 0
    for name, table in sorted(capture['tables'].items()):
        qualified = '.'.join(ident(p) for p in name.split('.'))
        rows = json.loads(run(psql, "select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) from " + qualified + ' t;'))
        normalized = lambda values: sorted(json.dumps(r, sort_keys=True, separators=(',',':'), ensure_ascii=False) for r in values)
        if normalized(rows) != normalized(table['rows']):
            raise RuntimeError('Restored row/field mismatch: ' + name)
        total += len(rows)
    # Validate every original FK manually after isolated trigger-free loading.
    fk_sql = """do $$ declare c record; cols text; parent_cols text; predicate text; violation boolean; begin
      for c in select con.*, n.nspname as ns, t.relname as tbl, rn.nspname as refns, rt.relname as reftbl
       from pg_constraint con join pg_class t on t.oid=con.conrelid join pg_namespace n on n.oid=t.relnamespace
       join pg_class rt on rt.oid=con.confrelid join pg_namespace rn on rn.oid=rt.relnamespace
       where con.contype='f' and n.nspname in ('public','app_private') loop
       select string_agg(format('x.%I is not null',a.attname),' and ' order by k.ord),
              string_agg(format('p.%I=x.%I',b.attname,a.attname),' and ' order by k.ord)
       into cols,predicate from unnest(c.conkey,c.confkey) with ordinality k(att,refatt,ord)
       join pg_attribute a on a.attrelid=c.conrelid and a.attnum=k.att
       join pg_attribute b on b.attrelid=c.confrelid and b.attnum=k.refatt;
       execute format('select exists(select 1 from %I.%I x where %s and not exists(select 1 from %I.%I p where %s))',c.ns,c.tbl,cols,c.refns,c.reftbl,predicate) into violation;
       if violation then raise exception 'Restored foreign key violated: %', c.conname; end if;
      end loop;
    end $$;"""
    run(psql, fk_sql)
    receipt = {'database':database,'tables_verified':len(capture['tables']),'rows_verified':total,'function_definitions_matched':len(hosted),'foreign_keys_verified':True,'auth_restore':'native ID/email stubs only; no hosted Auth recovery','storage_restore':'not included','hosted_writes':0,'migrations':[m.name for m in baseline]}
    if args.verify_additive_upgrade:
        for migration in migrations:
            if '202612050009' <= migration.name[:12] <= '202612050012':
                run([*psql,'-f',str(migration)])
        for name, table in sorted(capture['tables'].items()):
            qualified = '.'.join(ident(p) for p in name.split('.'))
            restored = json.loads(run(psql, "select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) from " + qualified + ' t;'))
            original_keys = set(table['rows'][0]) if table['rows'] else set()
            projected = [{k:v for k,v in row.items() if k in original_keys} for row in restored]
            if normalized(projected) != normalized(table['rows']):
                raise RuntimeError('Additive upgrade changed original records: ' + name)
        run(psql, fk_sql)
        receipt['additive_upgrade_009_012'] = f'PASS: all {total} original records/fields preserved; FKs rechecked'
    (args.private_root / ('recovery-receipt-' + database + '.dpapi')).write_bytes(analysis.load_crypto()(json.dumps(receipt).encode()))
    print(json.dumps(receipt, indent=2))


if __name__ == '__main__':
    main()
