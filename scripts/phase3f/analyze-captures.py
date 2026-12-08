"""Read encrypted Phase 3F captures locally and emit only allowlisted audit facts."""
import argparse
import importlib.util
import json
from pathlib import Path


def load_crypto():
    spec = importlib.util.spec_from_file_location('audit_crypto', Path(__file__).with_name('private-audit-store.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.protect


def read_capture(root, label):
    files = sorted(root.glob(label + '-*.dpapi'), key=lambda p: p.stat().st_mtime)
    if not files:
        raise RuntimeError('Missing encrypted capture: ' + label)
    return json.loads(load_crypto()(files[-1].read_bytes(), decrypt=True))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--private-root', required=True, type=Path)
    parser.add_argument('--prepare-record-query', action='store_true')
    args = parser.parse_args()
    catalog = read_capture(args.private_root, 'hosted-catalog')
    data = read_capture(args.private_root, 'hosted-data-audit')
    if args.prepare_record_query:
        queries = []
        for rel in catalog['relations']:
            if rel['kind'] != 'r':
                raise RuntimeError('Review new relation kinds before exporting.')
            schema, table = rel['schema'], rel['name']
            if not schema.replace('_', '').isalnum() or not table.replace('_', '').isalnum():
                raise RuntimeError('Unexpected identifier')
            queries.append(f"select '{schema}.{table}' as name, jsonb_build_object('count',count(*),'rows',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb),'md5',md5(coalesce(string_agg(to_jsonb(t)::text,E'\\n' order by to_jsonb(t)::text),''))) as snapshot from {schema}.{table} t")
        sql = "-- Sensitive application recovery snapshot; read only. Never commit results.\nbegin isolation level repeatable read read only;\nset local statement_timeout='20s';\nselect jsonb_build_object('captured_at',clock_timestamp(),'tables',(select jsonb_object_agg(name,snapshot) from (\n" + '\nunion all\n'.join(queries) + "\n) s),'auth_fk_stubs',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'email',email)),'[]'::jsonb) from auth.users)) as phase3f_records;\ncommit;\n"
        target = Path(__file__).with_name('application-snapshot.sql')
        target.write_text(sql, encoding='utf-8')
        print(json.dumps({'prepared_query': str(target), 'tables': len(queries)}))
        return
    fixtures = {}
    for name in ['phase3b-http-private.json', 'phase3e-firebase-unverified-private.json', 'phase3e-firebase-signup-v2-private.json']:
        path = args.private_root.parent / name
        if path.exists():
            fixtures[name] = json.loads(path.read_text(encoding='utf-8-sig'))

    def references(value, wanted, prefix=''):
        found = []
        if isinstance(value, dict):
            for key, child in value.items():
                found.extend(references(child, wanted, prefix + '.' + key))
        elif isinstance(value, list):
            for i, child in enumerate(value):
                found.extend(references(child, wanted, prefix + '.' + str(i)))
        elif value == wanted:
            found.append(prefix)
        return found

    business_facts = []
    for b in data['businesses'] or []:
        refs = [{'fixture': name, 'paths': hits} for name, fixture in fixtures.items() if (hits := references(fixture, b['id']))]
        business_facts.append({k: b[k] for k in ['id','operations','documents','journal_entries','journal_lines','attachments']} | {'fixture_references': refs})
    summary = {
        'captured_at': catalog['captured_at'], 'database_bytes': catalog['database_bytes'],
        'application_bytes': sum(r['total_bytes'] or 0 for r in catalog['relations']),
        'index_bytes': sum(i['bytes'] for i in catalog['indexes']),
        'relation_inventory': [{k: r[k] for k in ['schema','name','rls','total_bytes','index_bytes','estimated_rows']} for r in catalog['relations']],
        'business_graphs': business_facts,
        'users_with_private_fixture_reference': sum(any(references(f, u['id']) for f in fixtures.values()) for u in data['users']),
        'user_count': len(data['users']),
        'statistics': catalog['table_statistics'],
        'functions': [{'identity': f['schema'] + '.' + f['name'] + '(' + f['signature'] + ')', 'definition_md5': f['definition_md5']} for f in catalog['functions']],
    }
    print(json.dumps(summary, indent=2))


if __name__ == '__main__':
    main()
