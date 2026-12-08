"""Generate a sanitized, record-free inventory from encrypted local captures."""
import argparse
import base64
import hashlib
from importlib.util import spec_from_file_location, module_from_spec
import json
from pathlib import Path

spec = spec_from_file_location('capture_analysis', Path(__file__).with_name('analyze-captures.py'))
analysis = module_from_spec(spec)
spec.loader.exec_module(analysis)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--private-root', required=True, type=Path)
    args = parser.parse_args()
    catalog = analysis.read_capture(args.private_root, 'hosted-catalog')
    records = analysis.read_capture(args.private_root, 'hosted-application-records')
    security = analysis.read_capture(args.private_root, 'hosted-security-audit')
    data = analysis.read_capture(args.private_root, 'hosted-data-audit')
    storage = analysis.read_capture(args.private_root, 'storage-byte-backup')
    for routine in catalog['functions']:
        assert hashlib.md5(routine['definition'].encode()).hexdigest() == routine['definition_md5'], 'Recapture exact textContent'
    storage_bytes = base64.b64decode(storage['bytes_base64'], validate=True)
    assert len(storage_bytes) == int(storage['metadata']['size_bytes'])
    assert hashlib.sha256(storage_bytes).hexdigest() == storage['sha256'] == storage['metadata']['expected_sha256']
    # No account IDs, subjects, names, emails, rows, paths, tokens, or connection info.
    public_keys = ['captured_at','server','database_bytes','schemas','columns','constraints','indexes',
        'triggers','policies','grants','default_privileges','types','dependencies','extensions',
        'publications','publication_tables','replication_slots','subscriptions','optional_resources',
        'table_statistics','migration_history']
    inventory = {key:catalog[key] for key in public_keys}
    inventory['project_ref'] = 'rkwkthhdjbxkmypsvbic'
    inventory['schemas'] = [v | {'classification':'KEEP—Critical'} for v in inventory['schemas']]
    inventory['extensions'] = [v | {'classification':'KEEP—Future functionality' if v['name'] in ('supabase_vault','pg_stat_statements') else 'KEEP—Critical'} for v in inventory['extensions']]
    inventory['publications'] = [v | {'classification':'KEEP—Future functionality'} for v in inventory['publications'] or []]
    inventory['migration_history'] = [v | {'classification':'KEEP—Critical'} for v in inventory['migration_history']]
    inventory['functions'] = [{k:v for k,v in f.items() if k != 'definition'} | {'classification':'OPTIMIZE' if f['schema']=='public' and f['name']=='revoke_firebase_identity' else 'KEEP—Critical'} for f in catalog['functions']]
    future_tables = {'public.business_settings','public.catalog_variant_links','public.categories','public.units'}
    inventory['relations'] = [r | {'exact_rows':records['tables'][r['schema'] + '.' + r['name']]['count'], 'classification':'KEEP—Future functionality' if r['schema'] + '.' + r['name'] in future_tables else 'KEEP—Critical'} for r in catalog['relations']]
    for key in ['constraints','indexes','triggers','policies','grants','default_privileges','dependencies']:
        inventory[key] = [item | {'classification':'KEEP—Critical'} for item in inventory[key] or []]
    inventory['security_audit'] = {k:v for k,v in security.items() if k != 'migration_statements_private'}
    for key, values in inventory['security_audit']['managed_objects'].items():
        inventory['security_audit']['managed_objects'][key] = [v | {'classification':'KEEP—Critical'} for v in values or []]
    inventory['aggregate_data_audit'] = {k:data[k] for k in ['auth_summary','identity_summary','provisioning_summary','integrity','buckets']}
    inventory['recovery_scope'] = {'application_tables':len(records['tables']),'application_rows':sum(t['count'] for t in records['tables'].values()),'storage_bytes_verified':len(storage_bytes),'storage_sha256':storage['sha256'],'hosted_auth_recovery_verified':False}
    target = Path(__file__).resolve().parents[2] / 'docs/evidence/phase3f'
    target.mkdir(parents=True, exist_ok=True)
    (target / 'resource-inventory.json').write_text(json.dumps(inventory,indent=2,ensure_ascii=False) + '\n', encoding='utf-8')
    lines = ['# Generated Phase 3F resource register', '', 'Generated from exact encrypted catalog captures on 2026-12-08. See the main inventory for classification reasoning and limitations.', '', '| Relation | Exact rows | Total bytes | RLS | Classification |', '| --- | ---: | ---: | --- | --- |']
    for r in inventory['relations']:
        lines.append(f"| `{r['schema']}.{r['name']}` | {r['exact_rows']} | {r['total_bytes']} | {r['rls']} | {r['classification']} |")
    lines += ['', 'Classifications use the reviewed role of each table. Empty lifecycle permits remain critical to guarded writes. Empty configuration/master tables retain their planned functionality; emptiness never establishes deletion eligibility.', '', '| Routine signature | Definition MD5 (capture fidelity only) | Classification |', '| --- | --- | --- |']
    for f in inventory['functions']:
        lines.append(f"| `{f['schema']}.{f['name']}({f['signature']})` | `{f['definition_md5']}` | {f['classification']} |")
    lines += ['', 'Indexes, constraints, triggers, policies, grants and dependency edges are individually enumerated in `resource-inventory.json`; retain all. No exact duplicate index candidate was found. Missing strict FK index prefixes are diagnostic opportunities, not approved index additions or deletions.', '']
    (target / 'resource-register.md').write_text('\n'.join(lines),encoding='utf-8')
    print(json.dumps({'public_inventory':str(target / 'resource-inventory.json'),'functions_digest_verified':len(inventory['functions']),'storage_backup_decrypted_and_verified':len(storage_bytes),'record_rows_published':0}))


if __name__ == '__main__':
    main()
