// Bounded report-only acceptance against the retained synthetic golden fixture.
// Creates an ordinary audit session, reads reports, then logs out; no posting RPC.
import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';

try { process.loadEnvFile('.env.local'); } catch { /* Public environment config is supported. */ }
const project = 'https://rkwkthhdjbxkmypsvbic.supabase.co';
const path = process.argv[2];
const relation = path && relative(process.cwd(), resolve(path));
if (!path || !isAbsolute(path) || (!relation.startsWith('..') && !isAbsolute(relation))) throw new Error('Private fixture must be outside Git');
if (process.env.EXPO_PUBLIC_SUPABASE_URL?.replace(/\/$/, '') !== project) throw new Error('Unexpected project');
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
if (!key) throw new Error('Missing public configuration');
const state = JSON.parse(await readFile(path, 'utf8'));
if (!/^[0-9a-f-]{36}$/.test(state.golden?.business ?? '')) throw new Error('Missing retained fixture');
let token;
const auditTokens = [];
const checks = [];
async function request(endpoint, body, bearer = token) {
  const response = await fetch(project + endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { apikey: key, 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => null);
  return { status:response.status, ok:response.ok, data };
}
function check(name, passed) {
  checks.push({ name, passed });
  if (!passed) throw new Error('Hosted check failed: ' + name);
}
async function report(name) {
  const r = await request('/rest/v1/rpc/cloud_report', { p_business_id:state.golden.business, p_report:name, p_start:null, p_end:'2026-12-04' });
  check('report_' + name, r.ok && !!r.data?.data);
  return r.data.data;
}
async function journalLines() {
  const response = await fetch(project + `/rest/v1/journal_lines?business_id=eq.${state.golden.business}&select=account_key,debit_minor,credit_minor`, {
    redirect:'error', signal:AbortSignal.timeout(30000), headers:{ apikey:key, Authorization:`Bearer ${token}` } });
  check('golden_journal_read', response.ok);
  return response.json();
}
try {
  const login = await request('/auth/v1/token?grant_type=password', { email:state.accounts.a.email, password:state.accounts.a.password });
  check('existing_synthetic_owner_login', login.ok && !!login.data?.access_token);
  token = login.data.access_token;
  auditTokens.push(token);
  const inventory = await report('inventory');
  check('stock_92_value_73600', inventory.value_minor === '7360000' && inventory.stocks.some(r => r.catalog_item_id === state.golden.ids.product && r.quantity_milli === '92000'));
  const accounts = await report('financial_account_balances');
  check('cash_88100', accounts.accounts.some(r => r.balance_minor === '8810000'));
  const profit = await report('profit_loss');
  check('profit_components', profit.revenue_minor === '960000' && profit.cost_of_goods_sold_minor === '640000' && profit.gross_profit_minor === '320000' && profit.expense_minor === '150000' && profit.profit_minor === '170000');
  const balance = await report('balance_sheet');
  check('balance_sheet_exact', balance.assets_minor === '16170000' && balance.liabilities_minor === '6000000' && balance.equity_including_accumulated_profit_minor === '10170000' && balance.difference_minor === '0');
  check('trial_balance_exact', (await report('trial_balance')).difference_minor === '0');
  // Read-only reconciliation implementation is verified in the captured baseline.
  const reconcile = await request('/rest/v1/rpc/reconcile_business', { p_business_id:state.golden.business });
  check('golden_server_reconciliation', reconcile.ok && reconcile.data?.ok === true);
  const lines = await journalLines();
  const sum = account => lines.filter(r => r.account_key === account).reduce((n,r) => n + BigInt(r.debit_minor) - BigInt(r.credit_minor), 0n);
  check('receivables_zero_payables_60000', sum('accounts_receivable') === 0n && sum('accounts_payable') === -6000000n);
  const foreignLogin = await request('/auth/v1/token?grant_type=password', { email:state.accounts.b.email, password:state.accounts.b.password }, null);
  check('existing_foreign_fixture_login', foreignLogin.ok && !!foreignLogin.data?.access_token && foreignLogin.data.user.id !== login.data.user.id);
  auditTokens.push(foreignLogin.data.access_token);
  const foreign = await request('/rest/v1/rpc/cloud_report', { p_business_id:state.golden.business, p_report:'balance_sheet' }, foreignLogin.data.access_token);
  check('actual_foreign_account_report_denied', !foreign.ok && foreign.data?.code === '42501');
  const anon = await request('/rest/v1/rpc/cloud_report', { p_business_id:state.golden.business, p_report:'balance_sheet' }, null);
  check('anonymous_report_denied', !anon.ok);
} finally {
  const logouts = await Promise.allSettled(auditTokens.map(bearer => request('/auth/v1/logout?scope=local', {}, bearer)));
  logouts.forEach((result,index) => checks.push({ name:'audit_session_' + (index+1) + '_logged_out', passed:result.status==='fulfilled' && result.value.ok }));
  if (logouts.some(r => r.status!=='fulfilled' || !r.value.ok)) process.exitCode = 1;
  const receipt = { captured_at:new Date().toISOString(), scope:'hosted reports on retained synthetic fixture; no posting or role changes', financial_writes:0, emails_sent:0, checks };
  await writeFile('docs/evidence/phase3f/hosted-financial-checks.json', JSON.stringify(receipt,null,2) + '\n');
  console.log(JSON.stringify(receipt,null,2));
}
