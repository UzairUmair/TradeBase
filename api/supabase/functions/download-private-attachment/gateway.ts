/** Dependency-free Web API handler shared by Deno Edge and Node acceptance tests. */
type Config = { url: string; publicKey: string; serviceKey: string; allowedOrigins: string[] };
type Location = {
  bucket_id: string; object_path: string; name: string; mime_type: string;
  size_bytes: number; expected_sha256: string;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);
const MAX = 10485760;

async function bounded(response: Response, limit: number, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  if (!response.body) throw new Error('missing_body');
  const declared = response.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit)) {
    await response.body.cancel();
    throw new Error('body_limit');
  }
  const reader = response.body.getReader();
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error('body_limit');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally { signal?.removeEventListener('abort', abort); reader.releaseLock(); }
  if (signal?.aborted) throw new Error('aborted');
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

export function createGateway(config: Config, transport: typeof fetch = fetch) {
  return async (request: Request): Promise<Response> => {
    const headers = new Headers({
      'Cache-Control': 'private, no-store, max-age=0', 'Pragma': 'no-cache',
      'X-Content-Type-Options': 'nosniff', 'Vary': 'Origin',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    const origin = request.headers.get('origin');
    const error = (status: number, code: string) => {
      headers.set('Content-Type', 'application/json');
      return new Response(JSON.stringify({ error: code }), { status, headers });
    };
    if (origin && !config.allowedOrigins.includes(origin)) return error(403, 'origin_denied');
    if (origin) {
      headers.set('Access-Control-Allow-Origin', origin);
      headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
      headers.set('Access-Control-Allow-Headers', 'authorization, apikey, content-type, x-client-info');
      headers.set('Access-Control-Expose-Headers', 'Content-Length, Content-Disposition, X-Content-SHA256');
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return error(405, 'method_not_allowed');
    if (!config.url || !config.publicKey || !config.serviceKey) return error(503, 'gateway_unavailable');
    const authorization = request.headers.get('authorization') ?? '';
    if (!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization)) return error(401, 'unauthorized');
    if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return error(415, 'json_required');
    if (new URL(request.url).search || request.headers.has('range')) return error(400, 'invalid_request');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    const abort = () => controller.abort();
    request.signal.addEventListener('abort', abort, { once: true });
    if (request.signal.aborted) controller.abort();
    const call = (path: string, init: RequestInit = {}) => transport(config.url.replace(/\/$/, '') + path, {
      ...init, signal: controller.signal, redirect: 'error', cache: 'no-store',
    });
    const json = async (response: Response) => JSON.parse(new TextDecoder().decode(await bounded(response, 32768, controller.signal)));
    try {
      let body: Record<string, unknown>;
      try {
        // Bounded streaming also covers chunked request bodies without Content-Length.
        body = JSON.parse(new TextDecoder().decode(await bounded(new Response(request.body, { headers: request.headers }), 1024, controller.signal)));
      } catch { return error(400, 'invalid_request'); }
      if (!body || Array.isArray(body) || Object.keys(body).sort().join(',') !== 'attachment_id,business_id'
        || typeof body.business_id !== 'string' || !UUID.test(body.business_id)
        || typeof body.attachment_id !== 'string' || !UUID.test(body.attachment_id)) return error(400, 'invalid_request');
      // /user verifies the token with Auth. Decoding below extracts claims ONLY
      // after verification, and cannot establish identity independently.
      const userResponse = await call('/auth/v1/user', { headers: { apikey: config.publicKey, Authorization: authorization } });
      if (!userResponse.ok) { await userResponse.body?.cancel(); return error(401, 'unauthorized'); }
      const user = await json(userResponse);
      if (typeof user.id !== 'string' || !UUID.test(user.id) || user.is_anonymous === true) return error(401, 'unauthorized');
      let claims;
      try {
        const part = authorization.slice(7).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        claims = JSON.parse(atob(part));
      } catch { return error(401, 'unauthorized'); }
      if (claims.sub !== user.id || claims.role !== 'authenticated' || typeof claims.session_id !== 'string'
        || !UUID.test(claims.session_id) || !Number.isFinite(claims.exp) || claims.exp * 1000 <= Date.now()) return error(401, 'unauthorized');
      const serviceHeaders = { apikey: config.serviceKey, Authorization: `Bearer ${config.serviceKey}`, 'Content-Type': 'application/json' };
      const resolve = async (): Promise<Location | null> => {
        const response = await call('/rest/v1/rpc/resolve_private_attachment_download', {
          method: 'POST', headers: serviceHeaders,
          body: JSON.stringify({ p_user_id: user.id, p_session_id: claims.session_id, p_business_id: body.business_id, p_attachment_id: body.attachment_id }),
        });
        if (!response.ok) { await response.body?.cancel(); throw new Error('resolver'); }
        const rows = await json(response);
        if (!Array.isArray(rows) || rows.length > 1) throw new Error('resolver');
        return rows[0] ?? null;
      };
      const location = await resolve();
      if (!location) return error(403, 'attachment_unavailable');
      if (!['tradebase-attachments', 'tradebase-attachments-gateway'].includes(location.bucket_id)
        || typeof location.object_path !== 'string' || !/^[a-z0-9_/-]+$/.test(location.object_path)
        || !MIMES.has(location.mime_type) || !Number.isSafeInteger(location.size_bytes)
        || location.size_bytes < 1 || location.size_bytes > MAX || !/^[0-9a-f]{64}$/.test(location.expected_sha256)
        || typeof location.name !== 'string') throw new Error('metadata');
      const storage = await call(`/storage/v1/object/authenticated/${location.bucket_id}/${location.object_path.split('/').map(encodeURIComponent).join('/')}`, { headers: serviceHeaders });
      if (!storage.ok) {
        let missing = storage.status === 404;
        if (storage.status === 400) {
          // Storage can wrap an absent object in HTTP 400. Normalize only its
          // exact missing-object envelope; never turn auth/other faults into
          // the client's permission to reconcile an upload.
          try {
            const fault = await json(storage);
            missing = (fault?.statusCode === '404' || fault?.statusCode === 404) && fault?.error === 'not_found';
          } catch { /* malformed/oversized errors remain upstream failures */ }
        } else { await storage.body?.cancel(); }
        return error(missing ? 404 : 502, 'attachment_bytes_unavailable');
      }
      const bytes = await bounded(storage, location.size_bytes, controller.signal);
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(value => value.toString(16).padStart(2, '0')).join('');
      if (bytes.length !== location.size_bytes || digest !== location.expected_sha256) return error(502, 'attachment_integrity_failed');
      // Recheck session, role, membership, status and location after fetching;
      // bytes cannot escape on changes observed while the object is in flight.
      const current = await resolve();
      if (!current || JSON.stringify(current) !== JSON.stringify(location) || claims.exp * 1000 <= Date.now()) return error(403, 'attachment_unavailable');
      const filename = location.name.replace(/[^A-Za-z0-9._ -]/g, '_').slice(0, 180) || 'attachment';
      headers.set('Content-Type', location.mime_type);
      headers.set('Content-Disposition', `attachment; filename="${filename}"`);
      headers.set('Content-Length', String(bytes.length));
      headers.set('X-Content-SHA256', digest);
      return new Response(bytes, { status: 200, headers });
    } catch { return error(502, 'gateway_failed'); }
    finally { clearTimeout(timeout); request.signal.removeEventListener('abort', abort); }
  };
}
