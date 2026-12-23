import { writeFile } from 'node:fs/promises';
try { process.loadEnvFile('.env.local'); } catch { /* CI can supply config. */ }
const project = 'https://rkwkthhdjbxkmypsvbic.supabase.co';
if (process.env.EXPO_PUBLIC_SUPABASE_URL?.replace(/\/$/, '') !== project) throw new Error('Expected Supabase project is not configured.');
const publicKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
if (!publicKey) throw new Error('Public Supabase configuration is missing.');
const checks = [];
async function check(name, path, init, expected, verify = () => true) {
  const response = await fetch(project + path, { redirect: 'error', ...init, headers: { apikey: publicKey, ...init.headers } });
  const body = response.status === 204 ? null : await response.json().catch(() => null);
  const passed = response.status === expected && verify(response, body);
  checks.push({ name, passed, status: response.status });
  if (!passed) process.exitCode = 1;
}
const path = '/functions/v1/firebase-session';
await check('Unauthenticated exchange is denied', path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"action":"exchange"}' }, 401);
await check('Forged Firebase bearer is rejected by live verification', path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer e30.e30.signature' }, body: '{"action":"exchange"}' }, 401, (_, body) => body?.error === 'firebase_verification_required');
await check('Unlisted browser origin is denied', path, { method: 'POST', headers: { Origin: 'https://untrusted.example.invalid', 'Content-Type': 'application/json' }, body: '{"action":"exchange"}' }, 403);
await check('Allowed browser preflight has exact CORS origin', path, { method: 'OPTIONS', headers: { Origin: 'http://127.0.0.1:8083' } }, 204, response => response.headers.get('access-control-allow-origin') === 'http://127.0.0.1:8083');
await check('Development browser preflight permits the same localhost origin', path, { method: 'OPTIONS', headers: { Origin: 'http://localhost:8081' } }, 204, response => response.headers.get('access-control-allow-origin') === 'http://localhost:8081');
await check('Public client cannot reserve canonical identities', '/rest/v1/rpc/reserve_firebase_identity', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"p_project_id":"tradebase-5a52c","p_subject":"synthetic-denied-probe"}' }, 401);
const report = { deployed: true, liveFirebaseUserAuthenticated: false, emailsSent: 0, checks };
await writeFile('docs/evidence/phase3e/firebase-hosted-report.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
