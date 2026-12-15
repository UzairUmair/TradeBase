/** Server-only Firebase -> canonical Supabase session exchange. Never log bodies. */
export type BridgeConfig = {
  supabaseUrl: string; publicKey: string; serviceKey: string;
  firebaseProject: string; firebaseApiKey: string; allowedOrigins: readonly string[];
  pilotAccountId?: string;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

async function boundedJson(response: Response, limit = 32768): Promise<Record<string, unknown>> {
  if (!response.body) throw new Error('invalid_response');
  const reader = response.body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > limit) throw new Error('body_limit');
      chunks.push(chunk.value);
    }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  const value = JSON.parse(new TextDecoder().decode(bytes));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_response');
  return value;
}

function claims(token: string): Record<string, unknown> {
  if (!JWT.test(token) || token.length > 16384) throw new Error('invalid_token');
  const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  const bytes = Uint8Array.from(atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=')), c => c.charCodeAt(0));
  const value = JSON.parse(new TextDecoder().decode(bytes));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_token');
  return value;
}

export function createFirebaseBridge(config: BridgeConfig, transport: typeof fetch = fetch) {
  return async (request: Request): Promise<Response> => {
    const headers = new Headers({ 'Cache-Control': 'no-store', Pragma: 'no-cache', Vary: 'Origin', 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff' });
    const reply = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers });
    const origin = request.headers.get('origin');
    if (origin && !config.allowedOrigins.includes(origin)) return reply(403, { error: 'origin_denied' });
    if (origin) {
      headers.set('Access-Control-Allow-Origin', origin);
      headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
      headers.set('Access-Control-Allow-Headers', 'authorization, content-type, apikey');
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' });
    if (config.supabaseUrl !== 'https://rkwkthhdjbxkmypsvbic.supabase.co' || config.firebaseProject !== 'tradebase-5a52c'
      || !config.publicKey || !config.serviceKey || !config.firebaseApiKey
      || (config.pilotAccountId !== undefined && !UUID.test(config.pilotAccountId))) return reply(503, { error: 'bridge_unavailable' });
    if (new URL(request.url).search || request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return reply(400, { error: 'invalid_request' });
    const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
    if (!token || !JWT.test(token) || token.length > 16384) return reply(401, { error: 'unauthorized' });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    const abort = () => controller.abort();
    request.signal.addEventListener('abort', abort, { once: true });
    if (request.signal.aborted) abort();
    const call = async (url: string, key: string, body?: unknown, bearer?: string) => {
      const response = await transport(url, {
        method: body === undefined ? 'GET' : 'POST', signal: controller.signal,
        cache: 'no-store', credentials: 'omit', redirect: 'error',
        headers: { apikey: key, 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (!response.ok) { await response.body?.cancel(); throw new Error('upstream_rejected'); }
      return boundedJson(response);
    };
    const rpc = async (name: string, body: Record<string, unknown>): Promise<unknown> => {
      // RPC scalar responses may be a string or null, unlike provider objects.
      const response = await transport(`${config.supabaseUrl}/rest/v1/rpc/${name}`, {
        method: 'POST', signal: controller.signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
        headers: { apikey: config.serviceKey, Authorization: `Bearer ${config.serviceKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) { await response.body?.cancel(); throw new Error('mapping_rejected'); }
      // Wrap inside an object to reuse bounded parsing without unbounded text().
      const envelope = new TransformStream<Uint8Array, Uint8Array>({
        start(out) { out.enqueue(new TextEncoder().encode('{"value":')); },
        transform(chunk, out) { out.enqueue(chunk); },
        flush(out) { out.enqueue(new TextEncoder().encode('}')); },
      });
      if (!response.body) throw new Error('invalid_response');
      return (await boundedJson(new Response(response.body.pipeThrough(envelope)), 1024)).value;
    };
    try {
      let body: Record<string, unknown>;
      try { body = await boundedJson(new Response(request.body), 20000); }
      catch { return reply(400, { error: 'invalid_request' }); }
      if (!['exchange', 'link'].includes(String(body.action)) || Object.keys(body).some(k => !['action', 'supabaseAccessToken'].includes(k))
        || (body.action === 'exchange' && body.supabaseAccessToken !== undefined)
        || (body.action === 'link' && (typeof body.supabaseAccessToken !== 'string' || !JWT.test(body.supabaseAccessToken) || body.supabaseAccessToken.length > 16384))) return reply(400, { error: 'invalid_request' });

      // The Firebase REST service verifies this token before any decoded claim is
      // trusted. This live lookup also catches disabled/deleted accounts.
      let account: Record<string, unknown>;
      let decoded: Record<string, unknown>;
      try {
        const result = await call(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(config.firebaseApiKey)}`, '', { idToken: token });
        const users = result.users;
        if (!Array.isArray(users) || users.length !== 1 || !users[0] || typeof users[0] !== 'object') throw new Error('invalid_user');
        account = users[0]; decoded = claims(token);
        const provider = decoded.firebase as Record<string, unknown> | undefined;
        const linkedProviders = account.providerUserInfo;
        if (account.disabled === true || typeof account.localId !== 'string'
          || account.localId.length < 1 || account.localId.length > 128 || decoded.sub !== account.localId
          || decoded.aud !== config.firebaseProject || decoded.iss !== `https://securetoken.google.com/${config.firebaseProject}`
          || typeof decoded.exp !== 'number' || decoded.exp * 1000 <= Date.now()
          || typeof decoded.auth_time !== 'number' || decoded.auth_time * 1000 > Date.now() + 30000
          || (account.validSince !== undefined && (!Number.isFinite(Number(account.validSince)) || decoded.auth_time < Number(account.validSince)))
          || !['password', 'google.com'].includes(String(provider?.sign_in_provider))
          // A trusted provider can overwrite an unverified password identity in
          // Firebase. A token from the removed provider cannot keep exchanging.
          || !Array.isArray(linkedProviders) || !linkedProviders.some(entry => entry && typeof entry === 'object'
            && entry.providerId === provider?.sign_in_provider)) throw new Error('invalid_user');
      } catch { return reply(401, { error: 'firebase_verification_required' }); }
      const identity = { p_project_id: config.firebaseProject, p_subject: account.localId };
      let userId = await rpc('resolve_firebase_identity', identity);
      if (body.action === 'link') {
        // Linking requires recent proof of BOTH identities, never matching email.
        if (account.emailVerified !== true || decoded.email_verified !== true) return reply(401, { error: 'verified_email_required_for_link' });
        const recent = (value: unknown) => typeof value === 'number' && value * 1000 <= Date.now() + 30000 && value * 1000 >= Date.now() - 300000;
        if (!recent(decoded.auth_time)) return reply(401, { error: 'reauthentication_required' });
        let existing: Record<string, unknown>;
        try {
          existing = await call(`${config.supabaseUrl}/auth/v1/user`, config.publicKey, undefined, body.supabaseAccessToken as string);
          const oldClaims = claims(body.supabaseAccessToken as string);
          const amr = oldClaims.amr;
          if (typeof existing.id !== 'string' || !UUID.test(existing.id) || existing.is_anonymous === true
            || typeof existing.email_confirmed_at !== 'string' || !Number.isFinite(Date.parse(existing.email_confirmed_at))
            || oldClaims.sub !== existing.id || oldClaims.role !== 'authenticated'
            || !Array.isArray(amr) || !amr.some(entry => entry && typeof entry === 'object' && recent(entry.timestamp)
              && ['password', 'oauth', 'otp', 'totp'].includes(entry.method))) throw new Error('invalid_user');
        } catch { return reply(401, { error: 'reauthentication_required' }); }
        if (userId !== null && userId !== existing.id) return reply(409, { error: 'identity_conflict' });
        userId = await rpc('register_firebase_identity', { ...identity, p_user_id: existing.id });
      }
      if (userId === null && body.action === 'exchange') {
        const reserved = await rpc('reserve_firebase_identity', identity);
        if (typeof reserved !== 'string' || !UUID.test(reserved)) throw new Error('invalid_reservation');
        const opaqueEmail = `${reserved}@firebase.tradebase.invalid`;
        // Use the reserved UUID for retry reconciliation; never search by email.
        try {
          await call(`${config.supabaseUrl}/auth/v1/admin/users`, config.serviceKey, {
            id: reserved, email: opaqueEmail, email_confirm: true,
            app_metadata: { tradebase_firebase_project: config.firebaseProject, tradebase_firebase_subject: account.localId },
          }, config.serviceKey);
        } catch { /* Ambiguous create may have succeeded. Verify exact UUID next. */ }
        const provisioned = await call(`${config.supabaseUrl}/auth/v1/admin/users/${reserved}`, config.serviceKey, undefined, config.serviceKey);
        const metadata = provisioned.app_metadata as Record<string, unknown> | undefined;
        if (provisioned.id !== reserved || provisioned.email !== opaqueEmail || metadata?.tradebase_firebase_project !== config.firebaseProject
          || metadata?.tradebase_firebase_subject !== account.localId) throw new Error('provisioning_conflict');
        userId = await rpc('register_firebase_identity', { ...identity, p_user_id: reserved });
      }
      if (typeof userId !== 'string' || !UUID.test(userId)) return reply(403, { error: 'identity_unavailable' });
      const canonical = await call(`${config.supabaseUrl}/auth/v1/admin/users/${userId}`, config.serviceKey, undefined, config.serviceKey);
      if (canonical.id !== userId || typeof canonical.email !== 'string' || !canonical.email || canonical.is_anonymous === true
        || (typeof canonical.banned_until === 'string' && Date.parse(canonical.banned_until) > Date.now())) return reply(403, { error: 'identity_unavailable' });
      const link = await call(`${config.supabaseUrl}/auth/v1/admin/generate_link`, config.serviceKey, { type: 'magiclink', email: canonical.email }, config.serviceKey);
      const properties = link.properties as Record<string, unknown> | undefined;
      // Admin REST flattens properties; SDK versions may expose a properties object.
      const hash = link.hashed_token ?? properties?.hashed_token;
      const linked = (link.user ?? link) as Record<string, unknown>;
      if (typeof hash !== 'string' || !hash || linked.id !== userId) throw new Error('invalid_link');
      const session = await call(`${config.supabaseUrl}/auth/v1/verify`, config.publicKey, { type: 'magiclink', token_hash: hash });
      const sessionUser = session.user as Record<string, unknown> | undefined;
      if (sessionUser?.id !== userId || typeof session.access_token !== 'string' || !JWT.test(session.access_token)
        || typeof session.refresh_token !== 'string' || !session.refresh_token || typeof session.expires_in !== 'number'
        || session.expires_in <= 0) throw new Error('invalid_session');
      const rejectSession = async () => {
        try { await call(`${config.supabaseUrl}/auth/v1/logout?scope=local`, config.publicKey, {}, session.access_token); }
        catch { /* Never return credentials when revocation cannot be confirmed. */ }
      };
      // Revocation or a conflicting link during upstream calls must not release
      // the session just created. Revoke that session before rejecting it.
      if (await rpc('resolve_firebase_identity', identity) !== userId) {
        await rejectSession();
        return reply(403, { error: 'identity_unavailable' });
      }
      if (config.pilotAccountId === userId) {
        try {
          // The access token came directly from this project's verified Auth
          // response. PostgreSQL verifies its live session/account relation.
          const issued = claims(session.access_token);
          if (issued.sub !== userId || issued.role !== 'authenticated' ||
            typeof issued.session_id !== 'string' || !UUID.test(issued.session_id) ||
            typeof issued.exp !== 'number' || !Number.isSafeInteger(issued.exp) ||
            issued.exp * 1000 <= Date.now() || issued.exp * 1000 > Date.now() + 86_400_000) {
            throw new Error('invalid_pilot_session');
          }
          if (await rpc('record_sync_pilot_firebase_session_v1', {
            ...identity, p_account_id: userId, p_session_id: issued.session_id,
            p_access_expires_at: new Date(issued.exp * 1000).toISOString(),
          }) !== true) throw new Error('unrecorded_pilot_session');
        } catch {
          await rejectSession();
          return reply(502, { error: 'pilot_session_unavailable' });
        }
      }
      // Never release a reusable Supabase refresh credential: every renewal must
      // prove Firebase identity again. The client uses this opaque marker only
      // to satisfy its common session shape, never as a provider refresh token.
      return reply(200, { access_token: session.access_token, refresh_token: 'firebase-managed', expires_in: session.expires_in, user: { id: userId } });
    } catch { return reply(502, { error: 'bridge_failed' }); }
    finally { clearTimeout(timeout); request.signal.removeEventListener('abort', abort); }
  };
}
