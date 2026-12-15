import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGateway } from '../../api/supabase/functions/download-private-attachment/gateway.ts';

const user = 'a9000000-0000-0000-0000-000000000001';
const session = 'a9000000-0000-0000-0000-000000000002';
const business = 'b9000000-0000-0000-0000-000000000001';
const attachment = 'd9000000-0000-0000-0000-000000000001';
const bytes = new TextEncoder().encode('%PDF-1.7\nfixture');
const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(x => x.toString(16).padStart(2, '0')).join('');
const location = { bucket_id: 'tradebase-attachments-gateway', object_path: 'v1/aaaa/bbbb', name: 'unsafe"\r\n.pdf', mime_type: 'application/pdf', size_bytes: bytes.length, expected_sha256: hash };
const config = { url: 'https://fixture.invalid', publicKey: 'public-fixture', serviceKey: 'server-fixture', allowedOrigins: ['https://app.invalid'] };
function token(claims = {}) {
  return `e30.${Buffer.from(JSON.stringify({ sub: user, session_id: session, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600, ...claims })).toString('base64url')}.c2ln`;
}
function request(options = {}) {
  return new Request('https://fixture.invalid/functions/v1/download-private-attachment' + (options.query ?? ''), {
    method: options.method ?? 'POST',
    headers: { Authorization: `Bearer ${options.token ?? token()}`, 'Content-Type': 'application/json', ...(options.headers ?? {}) },
    ...(options.method === 'GET' || options.method === 'OPTIONS' ? {} : { body: options.raw ?? JSON.stringify(options.body ?? { business_id: business, attachment_id: attachment }) }),
  });
}
function harness(options = {}) {
  const calls = [];
  let resolutions = 0;
  const handler = createGateway(config, async (url, init) => {
    calls.push({ url, init });
    assert.equal(init.redirect, 'error');
    if (url.endsWith('/auth/v1/user')) {
      assert.equal(init.headers.apikey, config.publicKey);
      return Response.json({ id: user, ...options.user }, { status: options.authStatus ?? 200 });
    }
    assert.equal(init.headers.apikey, config.serviceKey);
    if (url.includes('/rest/v1/rpc/')) {
      assert.deepEqual(JSON.parse(init.body), { p_user_id: user, p_session_id: session, p_business_id: business, p_attachment_id: attachment });
      resolutions++;
      return Response.json(options.denied || (options.revoked && resolutions > 1) ? [] : [{ ...location, ...options.location }]);
    }
    assert.equal(url, `https://fixture.invalid/storage/v1/object/authenticated/${location.bucket_id}/${location.object_path}`);
    if (options.stream) return new Response(options.stream());
    if (options.storageError) return Response.json(options.storageError, { status: options.storageStatus ?? 400 });
    return new Response(options.bytes ?? bytes, { status: options.storageStatus ?? 200, headers: options.storageHeaders });
  });
  return { handler, calls };
}

test('verified bytes, trusted headers, server-only Storage authorization, two live checks', async () => {
  const { handler, calls } = harness();
  const response = await handler(request({ headers: { Origin: 'https://app.invalid' } }));
  assert.equal(response.status, 200);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
  assert.equal(response.headers.get('x-content-sha256'), hash);
  assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0');
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="unsafe___.pdf"');
  assert.equal(response.headers.get('access-control-allow-origin'), 'https://app.invalid');
  assert.equal(calls.filter(call => call.url.includes('/rpc/')).length, 2);
  assert.ok(!JSON.stringify([...response.headers]).includes(config.serviceKey));
});
for (const [name, options, expected] of [
  ['no bearer', { headers: { Authorization: '' } }, 401],
  ['API key bearer', { token: 'sb_secret_no' }, 401],
  ['body path injection', { body: { business_id: business, attachment_id: attachment, path: '../elsewhere' } }, 400],
  ['body user injection', { body: { business_id: business, attachment_id: attachment, user_id: user } }, 400],
  ['oversized request', { raw: 'a'.repeat(1025) }, 400],
  ['malformed JSON', { raw: '{' }, 400],
  ['foreign origin', { headers: { Origin: 'https://foreign.invalid' } }, 403],
  ['range prohibited', { headers: { Range: 'bytes=0-1' } }, 400],
  ['query prohibited', { query: '?path=abc' }, 400],
  ['GET prohibited', { method: 'GET' }, 405],
]) test(name, async () => {
  const { handler, calls } = harness();
  const response = await handler(request(options));
  assert.equal(response.status, expected);
  assert.equal(calls.length, 0);
  assert.match(response.headers.get('cache-control'), /no-store/);
});
for (const [name, options, expected] of [
  ['Auth rejects forged signature', { authStatus: 401 }, 401],
  ['anonymous Auth user', { user: { is_anonymous: true } }, 401],
  ['session/membership/lifecycle denial', { denied: true }, 403],
  ['revoked during Storage fetch', { revoked: true }, 403],
  ['missing upload permits reconciliation', { storageStatus: 404 }, 404],
  ['Storage wrapped exact missing object permits first upload', { storageError: { statusCode: '404', error: 'not_found' } }, 404],
  ['Storage wrapped numeric missing status permits first upload', { storageError: { statusCode: 404, error: 'not_found' } }, 404],
  ['Storage auth failure cannot become missing object', { storageError: { statusCode: '403', error: 'not_found' } }, 502],
  ['Storage nonmissing failure cannot become missing object', { storageError: { statusCode: '404', error: 'AccessDenied' } }, 502],
  ['Storage oversized error stays upstream failure', { storageError: { statusCode: '404', error: 'not_found', message: 'x'.repeat(32769) } }, 502],
  ['Storage fails', { storageStatus: 503 }, 502],
  ['same size corrupted hash', { bytes: new Uint8Array(bytes.length) }, 502],
  ['short object', { bytes: bytes.slice(1) }, 502],
  ['oversized object', { bytes: new Uint8Array(bytes.length + 1) }, 502],
  ['false huge content length', { storageHeaders: { 'Content-Length': '999999999' } }, 502],
  ['hostile metadata bucket', { location: { bucket_id: '../foreign' } }, 502],
  ['hostile metadata path', { location: { object_path: '../foreign' } }, 502],
  ['unsupported MIME', { location: { mime_type: 'text/html' } }, 502],
]) test(name, async () => {
  const { handler } = harness(options);
  const response = await handler(request());
  assert.equal(response.status, expected);
  assert.equal(response.headers.get('content-type'), 'application/json');
  assert.ok(!await response.text().then(text => text.includes('%PDF')));
});
for (const [name, claims] of [
  ['expired token', { exp: 1 }], ['missing session', { session_id: null }],
  ['subject differs from verified Auth user', { sub: session }], ['service role token', { role: 'service_role' }],
]) test(name, async () => {
  const { handler, calls } = harness();
  assert.equal((await handler(request({ token: token(claims) }))).status, 401);
  assert.equal(calls.length, 1);
});
test('chunked excess cancels upstream reader before any bytes escape', async () => {
  let cancelled = false;
  const { handler } = harness({ stream: () => new ReadableStream({
    start(controller) { controller.enqueue(bytes); controller.enqueue(new Uint8Array(1)); },
    cancel() { cancelled = true; },
  }) });
  assert.equal((await handler(request())).status, 502);
  assert.equal(cancelled, true);
});
test('allowed preflight is empty and performs no auth or service work', async () => {
  const { handler, calls } = harness();
  assert.equal((await handler(request({ method: 'OPTIONS', headers: { Origin: 'https://app.invalid' } }))).status, 204);
  assert.equal(calls.length, 0);
});
test('client abort cancels a stalled upload body instead of hanging', async () => {
  let cancelled = false;
  const aborter = new AbortController();
  const incoming = new Request('https://fixture.invalid/functions/v1/download-private-attachment', {
    method: 'POST', headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
    body: new ReadableStream({ cancel() { cancelled = true; } }), duplex: 'half', signal: aborter.signal,
  });
  const { handler, calls } = harness();
  const pending = handler(incoming);
  aborter.abort();
  assert.equal((await pending).status, 400);
  assert.equal(cancelled, true);
  assert.equal(calls.length, 0);
});
