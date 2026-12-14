// Run with NODE_PATH pointing at a disposable installation of @electric-sql/pglite.
const { PGlite } = require('@electric-sql/pglite');
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');
const fs = require('node:fs');
const path = require('node:path');
const neon = path.resolve(__dirname, '..');
const migrations = path.resolve(neon, '../../supabase/migrations');
const read = file => fs.readFileSync(file, 'utf8');

// Exercise the existing synthetic enrollment fixture under the runtime role,
// retaining its numbering, failed allocation, immutable receipt and posting checks.
function fixture() {
  let sql = read(path.join(__dirname, 'enrollment.sql'));
  const call = 'tradebase_api.replace_recovered_billing_device(recovery_token,business,recovery_device,recovery_snapshot,1,frontier,device)';
  function inject(anchor, before, after = '') {
    if (sql.split(anchor).length !== 2) throw Error(`Fixture anchor changed: ${anchor}`);
    sql = sql.replace(anchor, before + '\n' + anchor + '\n' + after);
  }
  function reject(expression, reason, code = '42501') {
    return `begin perform ${expression}; raise exception 'Accepted ${reason}';
      exception when sqlstate '${code}' then null; end;`;
  }
  sql = sql.replaceAll('app_private.replace_recovered_billing_device(business,',
    'tradebase_api.replace_recovered_billing_device(recovery_token,business,');
  inject('perform tradebase_api.resolve_worker_session(recovery_token);', `
    if has_function_privilege('tradebase_session_api',
      'tradebase_api.replace_recovered_billing_device(bytea,uuid,uuid,uuid,bigint,bigint,uuid)','execute') then
      raise exception 'Session issuer has billing access'; end if;
    begin
      update app_private.sync_snapshots set delivered_ordinal=0 where id=recovery_snapshot;
      set local role tradebase_runtime_api;
      perform ${call}; raise exception 'Accepted incomplete snapshot';
    exception when insufficient_privilege then null; end;
    begin
      update app_private.business_sync_state set latest_revision=latest_revision+1 where business_id=business;
      set local role tradebase_runtime_api;
      perform ${call}; raise exception 'Accepted stale live frontier';
    exception when serialization_failure then null; end;
    set local role tradebase_runtime_api;
    ${reject(call.replace('recovery_token', 'null'), 'missing session', '28000')}
    ${reject(call.replace('recovery_token', 'token'), 'different session')}
    ${reject(call.replace(',1,frontier', ',2,frontier'), 'wrong generation')}
    if other_business is not null then
      ${reject(call.replace(',business,', ',other_business,'), 'foreign business')}
    end if; reset role;`);
  inject(`response := ${call};`, 'set local role tradebase_runtime_api;', `
    if nullif(current_setting('tradebase.worker_claims',true),'') is not null then
      raise exception 'Leaked verified claims'; end if; reset role;`);
  inject(`if response is distinct from ${call} then`, `set local role tradebase_runtime_api;
    ${reject(call.replace(',device)', ',gen_random_uuid())'), 'changed confirmation')}
    ${reject(call.replace(',frontier,', ',frontier+1,'), 'changed frontier')}`);
  inject('if (select count(*) from app_private.sync_document_number_reservations r where r.business_id=business', 'reset role;');
  // PGlite's fresh in-memory database is named postgres; never connect externally.
  return sql.replace('tradebase_test_%', 'postgres');
}

(async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    await db.exec(read(path.join(neon, 'bootstrap.sql')));
    for (const file of fs.readdirSync(migrations).filter(f => f.endsWith('.sql')).sort()) {
      await db.exec(read(path.join(migrations, file)));
    }
    for (const name of ['session','rpc','enrollment','business-lifecycle','recovery','recovery-reader-lifetime',
      'billing-recovery','billing-recovery-receipts','billing-recovery-api','invoice-cancellation','invoice-template-default','files']) {
      await db.exec(read(path.join(neon, `${name}.sql`)));
    }
    await db.exec(fixture());
    console.log('PASS isolated billing recovery API');
  } finally { await db.close(); }
})().catch(e => { console.error(e.code, e.message, e.where); process.exitCode = 1; });
