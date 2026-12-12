/** Server-only administrative orchestration. No public handler or Firebase-token
 * logout: callers must already hold administrative authority. Never log input.
 * The committed app fence is authoritative even when Auth cleanup is unavailable.
 */
export type RevocationConfig = { supabaseUrl: string; serviceKey: string };
export type RevocationResult = { fenced: true; authLogout: 'confirmed' | 'unconfirmed' | 'unavailable' | 'not_applicable' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
async function boundedJson(response: Response): Promise<unknown> {
  if (!response.body) throw new Error('invalid_response');
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.byteLength; if (size > 32768) throw new Error('body_limit'); chunks.push(part.value);
    }
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder().decode(bytes));
}

export async function revokeFirebaseIdentity(config: RevocationConfig,
  input: { subject: string; supabaseAccessToken?: string }, transport: typeof fetch = fetch): Promise<RevocationResult> {
  if (config.supabaseUrl !== 'https://rkwkthhdjbxkmypsvbic.supabase.co' || !config.serviceKey
    || typeof input.subject !== 'string' || input.subject.length < 1 || input.subject.length > 128) throw new Error('invalid_revocation');
  const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(),15000);
  const identity = { p_project_id: 'tradebase-5a52c', p_subject: input.subject };
  const call = async (path: string, body?: unknown, bearer = config.serviceKey) => {
    const response = await transport(`${config.supabaseUrl}${path}`, {
      method: body === undefined ? 'GET' : 'POST', signal: controller.signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
      headers: { apikey: config.serviceKey, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) { await response.body?.cancel(); throw new Error('revocation_upstream_failed'); }
    return response;
  };
  try {
    // This request must commit before any Auth request. A failed/ambiguous fence
    // throws; its caller may retry exactly the same identity, never undo the fence.
    const canonical = await boundedJson(await call('/rest/v1/rpc/fence_firebase_identity',identity));
    if (canonical === null) return { fenced: true, authLogout: 'not_applicable' };
    if (typeof canonical !== 'string' || !UUID.test(canonical)) throw new Error('invalid_revocation_response');
    const token = input.supabaseAccessToken;
    // Admin signOut requires a valid target Supabase JWT, not a Firebase ID token,
    // UUID, refresh credential, or the service JWT. No such credential is stored.
    if (!token) return { fenced: true, authLogout: 'unavailable' };
    try {
      if (token.length > 16384 || !JWT.test(token)) throw new Error('invalid_token');
      const user = await boundedJson(await call('/auth/v1/user',undefined,token));
      if (!user || typeof user !== 'object' || !('id' in user) || user.id !== canonical) throw new Error('wrong_user');
      // Official auth.admin.signOut(jwt,'global') uses this exact REST endpoint.
      const logout = await call('/auth/v1/logout?scope=global',{},token);
      await logout.body?.cancel();
      const confirmation = await call('/rest/v1/rpc/confirm_firebase_auth_logout',{ ...identity, p_user_id: canonical });
      await confirmation.body?.cancel();
      return { fenced: true, authLogout: 'confirmed' };
    } catch { return { fenced: true, authLogout: 'unconfirmed' }; }
  } finally { clearTimeout(timeout); }
}
