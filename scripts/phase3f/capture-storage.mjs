// Back up only the retained, explicitly recorded legacy HTTP attachment fixture.
// Uses ordinary supported Auth/Storage APIs. No new data, emails or role changes.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute, relative, resolve } from 'node:path';

try { process.loadEnvFile('.env.local'); } catch { /* Public config may be supplied by CI. */ }
const project = 'https://rkwkthhdjbxkmypsvbic.supabase.co';
const path = process.argv[2];
const relation = path && relative(process.cwd(), resolve(path));
if (!path || !isAbsolute(path) || (!relation.startsWith('..') && !isAbsolute(relation))) throw new Error('Private fixture must be outside Git.');
if (process.env.EXPO_PUBLIC_SUPABASE_URL?.replace(/\/$/, '') !== project) throw new Error('Unexpected project');
const publicKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
if (!publicKey) throw new Error('Missing public key');
const state = JSON.parse(await readFile(path, 'utf8'));
const fixture = state.fixture;
const account = state.accounts?.a;
const isUuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value ?? '');
if (![fixture?.business, fixture?.customer, fixture?.attachment].every(isUuid) || !account?.email || !account.password) throw new Error('Retained fixture is incomplete');
let access;
async function request(endpoint, { method = 'GET', body } = {}) {
  return fetch(project + endpoint, { method, redirect: 'error', signal: AbortSignal.timeout(30000), cache: 'no-store',
    headers: { apikey: publicKey, ...(access ? { Authorization: `Bearer ${access}` } : {}), 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}) });
}
try {
  const login = await request('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: account.email, password: account.password } });
  if (!login.ok) throw new Error('Existing synthetic owner authentication failed');
  const session = await login.json();
  access = session.access_token;
  const businessResponse = await request(`/rest/v1/businesses?id=eq.${fixture.business}&select=owner_user_id`);
  const business = await businessResponse.json();
  if (!businessResponse.ok || business.length !== 1 || business[0].owner_user_id !== session.user.id) throw new Error('Fixture owner proof failed');
  const metadataResponse = await request(`/rest/v1/attachment_metadata?business_id=eq.${fixture.business}&id=eq.${fixture.attachment}&select=id,business_id,object_path,expected_sha256,size_bytes,mime_type,status`);
  const rows = await metadataResponse.json();
  if (!metadataResponse.ok || rows.length !== 1) throw new Error('Fixture metadata unavailable');
  const metadata = rows[0];
  const expectedPath = `${fixture.business}/customers/${fixture.customer}/${fixture.attachment}`;
  if (metadata.object_path !== expectedPath || Number(metadata.size_bytes) > 10485760) throw new Error('Unexpected fixture location or size');
  const objectResponse = await request('/storage/v1/object/authenticated/tradebase-attachments/' + expectedPath);
  if (!objectResponse.ok) throw new Error('Existing Storage bytes unavailable');
  const bytes = Buffer.from(await objectResponse.arrayBuffer());
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (bytes.length !== Number(metadata.size_bytes) || sha256 !== metadata.expected_sha256) throw new Error('Source byte integrity failed');
  const payload = { captured_at: new Date().toISOString(), bucket: 'tradebase-attachments', metadata, bytes_base64: bytes.toString('base64'), sha256 };
  const saved = await fetch('http://127.0.0.1:8873/capture/storage-byte-backup', { method: 'POST', body: JSON.stringify(payload), redirect: 'error', signal: AbortSignal.timeout(10000) });
  if (saved.status !== 201) throw new Error('Encrypted capture failed');
  console.log(JSON.stringify({ source_bytes_verified: bytes.length, source_sha256: sha256, capture: await saved.json(), emails_sent: 0, storage_writes: 0 }));
} finally {
  if (access) {
    const logout = await request('/auth/v1/logout?scope=local', { method: 'POST' });
    if (!logout.ok) throw new Error('Audit session logout failed');
    console.log(JSON.stringify({ audit_session_logged_out: true }));
  }
}
