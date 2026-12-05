import type { CloudConfig } from './config';
import type { CredentialStorage } from './storage';

export type CloudUser = { id: string; email?: string };
export type CloudStatus = { optedIn: boolean; user: CloudUser | null };
export type CloudAccountScope = { url: string; userId: string; revision: number };
type Session = { access: string; refresh: string; expires: number };
type Json = Record<string, unknown>;
export type CloudTransport = (url: string, init?: RequestInit) => Promise<Response>;
export type RecoveryPKCE = { callback: string; createProof: () => Promise<{ verifier: string; challenge: string }> };

// Deployment-owned exact URLs only; never derive an allowlist from an incoming URL.
export function recoveryCallback(callback?: string, allowlist?: string, development = false): string | null {
  if (!callback || !allowlist?.split(',').includes(callback)) return null;
  try {
    const url = new URL(callback);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.href !== callback || url.username || url.password || url.search || url.hash || url.pathname !== '/cloud/recovery' ||
      !(url.protocol === 'https:' || (development && loopback && url.protocol === 'http:'))) return null;
    return callback;
  } catch { return null; }
}
function record(value: unknown): Json {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Cloud returned an invalid response.');
  return value as Json;
}
class AuthError extends Error {
  constructor(public status: number) { super(status === 429 ? 'Cloud request rate limited. Try again later.' : 'Cloud request failed. Check your credentials, email confirmation and connection.'); }
}

// Keep the public authorized transport limited to the attachment module's exact
// endpoints. Never resolve caller paths with URL(): normalization can hide traversal.
const attachmentUuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const attachmentUpload = new RegExp(`^/storage/v1/object/tradebase-attachments-gateway/v1/${attachmentUuid}/${attachmentUuid}$`);
const attachmentMetadata = new RegExp(`^/rest/v1/attachment_metadata\\?business_id=eq\\.${attachmentUuid}&id=eq\\.${attachmentUuid}&select=\\*$`);

export class CloudAuthClient {
  private session: Session | null = null;
  private state: CloudStatus = { optedIn: false, user: null };
  private generation = 0;
  private recoveryGeneration = 0;
  private recoveryProof: { email: string; verifier: string; expires: number; generation: number } | null = null;
  private recoverySendBusy = false;
  private refreshFlight: Promise<void> | null = null;
  private storageQueue: Promise<void> = Promise.resolve();
  private listeners = new Set<() => void>();
  constructor(private config: CloudConfig, private storage: CredentialStorage, private transport: CloudTransport = fetch, private pkce?: RecoveryPKCE) {}
  getStatus = (): CloudStatus => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(user: CloudUser | null) { this.state = { ...this.state, user }; this.listeners.forEach((listener) => listener()); }
  private requireConfig() {
    if (!this.config.enabled || !this.state.optedIn) throw new Error('Cloud is off. Continue using your local workspace.');
    return this.config;
  }
  private check(generation: number) { if (generation !== this.generation) throw new Error('Cloud operation cancelled.'); }
  private persist(action: () => Promise<void>) {
    const pending = this.storageQueue.then(action);
    this.storageQueue = pending.catch(() => undefined);
    return pending;
  }
  private async request(path: string, method: string, body?: Json, access?: string, rest = false): Promise<unknown> {
    const config = this.requireConfig();
    let response: Response;
    try {
      response = await this.transport(`${config.url}${rest ? '/rest/v1' : '/auth/v1'}${path}`, {
        method, headers: { apikey: config.key, 'Content-Type': 'application/json', ...(access ? { Authorization: `Bearer ${access}` } : {}) },
        credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch { throw new Error('Could not reach cloud authentication. Check your connection.'); }
    // Never expose server bodies, tokens, request URLs or transport errors in UI/logs.
    if (!response.ok) throw new AuthError(response.status);
    if (response.status === 204) return {};
    try { return await response.json(); } catch { throw new Error('Cloud returned an invalid response.'); }
  }
  private async accept(data: Json, generation: number, guard?: () => void, expectedEmail?: string) {
    const check = () => { this.check(generation); guard?.(); };
    check();
    data = record(data);
    if (typeof data.access_token !== 'string' || !data.access_token || typeof data.refresh_token !== 'string' || !data.refresh_token || typeof data.expires_in !== 'number' || !Number.isFinite(data.expires_in) || data.expires_in <= 0) throw new Error('Cloud did not return a valid session.');
    const session: Session = { access: data.access_token, refresh: data.refresh_token, expires: Date.now() + data.expires_in * 1000 };
    const user = record(await this.request('/user', 'GET', undefined, session.access));
    check();
    if (typeof user.id !== 'string' || !user.id) throw new Error('Cloud user could not be verified.');
    if (expectedEmail && (typeof user.email !== 'string' || user.email.toLowerCase() !== expectedEmail.toLowerCase())) throw new Error('Cloud confirmation account could not be verified.');
    const config = this.requireConfig();
    await this.persist(async () => {
      check();
      await this.storage.write(JSON.stringify({ url: config.url, refresh: session.refresh }));
    });
    check();
    this.session = session;
    this.publish({ id: user.id, ...(typeof user.email === 'string' ? { email: user.email } : {}) });
  }
  async optIn() {
    if (!this.config.enabled) throw new Error(this.config.reason);
    this.state = { ...this.state, optedIn: true };
    this.publish(null);
  }
  async restore() {
    const config = this.requireConfig();
    this.discardPasswordRecovery();
    const generation = ++this.generation;
    await this.persist(() => Promise.resolve());
    const saved = await this.storage.read();
    this.check(generation);
    if (!saved) return;
    let credential: Json;
    try { credential = record(JSON.parse(saved)); } catch { await this.persist(() => this.storage.clear()); throw new Error('Saved cloud credential is invalid. Sign in again.'); }
    if (credential.url !== config.url || typeof credential.refresh !== 'string') throw new Error('Sign in to the configured cloud project.');
    try { await this.accept(await this.request('/token?grant_type=refresh_token', 'POST', { refresh_token: credential.refresh }) as Json, generation); }
    catch (error) { if (generation === this.generation) { this.session = null; this.publish(null); await this.persist(() => this.storage.clear()); } throw error; }
  }
  async authenticate(email: string, password: string, signup = false): Promise<'signed-in' | 'confirmation-required'> {
    this.requireConfig();
    if (!email.trim() || !password) throw new Error('Enter an email and password.');
    this.discardPasswordRecovery();
    const generation = ++this.generation;
    this.session = null;
    this.publish(null);
    await this.persist(() => this.storage.clear());
    this.check(generation);
    const data = record(await this.request(signup ? '/signup' : '/token?grant_type=password', 'POST', { email: email.trim(), password }));
    this.check(generation);
    if (signup && !data.access_token && (typeof data.id === 'string' || (data.user && typeof data.user === 'object'))) return 'confirmation-required';
    await this.accept(data, generation);
    return 'signed-in';
  }
  async requestPasswordRecovery(email: string): Promise<void> {
    this.requireConfig();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw new Error('Enter a valid cloud email.');
    this.discardPasswordRecovery();
    const generation = this.generation;
    await this.request('/recover', 'POST', { email: email.trim() });
    this.check(generation);
  }
  async requestPKCEPasswordRecovery(email: string): Promise<void> {
    this.requireConfig();
    if (!this.pkce) throw new Error('Recovery links are not configured in this build.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw new Error('Enter a valid cloud email.');
    if (this.recoverySendBusy) throw new Error('A recovery email request is already in progress.');
    this.discardPasswordRecovery();
    const generation = this.generation;
    const recovery = this.recoveryGeneration;
    const check = () => { this.check(generation); if (recovery !== this.recoveryGeneration) throw new Error('Cloud recovery cancelled. Request a new link.'); };
    this.recoverySendBusy = true;
    try {
      let proof: { verifier: string; challenge: string };
      try { proof = await this.pkce.createProof(); } catch { throw new Error('Secure recovery could not start on this device.'); }
      check();
      if (!/^[A-Za-z0-9._~-]{43,128}$/.test(proof.verifier) || !/^[A-Za-z0-9_-]{43}$/.test(proof.challenge)) throw new Error('Secure recovery proof is invalid.');
      await this.request(`/recover?redirect_to=${encodeURIComponent(this.pkce.callback)}`, 'POST', { email: email.trim(), code_challenge: proof.challenge, code_challenge_method: 's256' });
      check();
      this.recoveryProof = { email: email.trim(), verifier: proof.verifier, expires: Date.now() + 5 * 60 * 1000, generation };
    } finally { this.recoverySendBusy = false; }
  }
  discardPasswordRecovery = () => { this.cancelPasswordRecovery(); this.recoveryProof = null; };
  async completePKCEPasswordRecovery(email: string, callback: string, password: string): Promise<void> {
    const { url, key } = this.requireConfig();
    const proof = this.recoveryProof;
    if (!this.pkce || !proof || proof.expires <= Date.now() || proof.generation !== this.generation) {
      this.recoveryProof = null;
      throw new Error('Request a new recovery link in this screen. Keep this app or tab open.');
    }
    if (proof.email.toLowerCase() !== email.trim().toLowerCase() || password.length < 8) throw new Error('Use the requested cloud email and a new password of at least eight characters.');
    let code: string;
    try {
      // Strict raw matching also rejects normalization, duplicate parameters, fragments,
      // token hashes, bearer credentials and caller-controlled redirect instructions.
      const prefix = `${this.pkce.callback}?code=`;
      if (!callback.startsWith(prefix)) throw new Error();
      code = callback.slice(prefix.length);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(code)) throw new Error();
    } catch { throw new Error('Use only the recovery callback URL from the configured app address.'); }
    // Consume before HTTP. Neither duplicate taps nor uncertain exchanges replay a code.
    this.recoveryProof = null;
    const generation = this.generation;
    const recovery = ++this.recoveryGeneration;
    const check = () => { this.check(generation); if (recovery !== this.recoveryGeneration) throw new Error('Cloud recovery cancelled. Request a new link.'); };
    await this.withRecoverySession({ url, key }, '/token?grant_type=pkce', { auth_code: code, code_verifier: proof.verifier }, proof.email, password, check);
  }
  async requestSignupConfirmation(email: string): Promise<void> {
    this.requireConfig();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw new Error('Enter a valid cloud email.');
    const generation = this.generation;
    await this.request('/resend', 'POST', { email: email.trim(), type: 'signup' });
    this.check(generation);
  }
  async confirmSignup(email: string, code: string): Promise<void> {
    this.requireConfig();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || !/^\d{6}$/.test(code)) throw new Error('Enter your cloud email and six-digit signup confirmation code.');
    this.discardPasswordRecovery();
    const generation = ++this.generation;
    const confirmation = ++this.recoveryGeneration;
    this.session = null;
    this.publish(null);
    await this.persist(() => this.storage.clear());
    this.check(generation);
    const check = () => {
      this.check(generation);
      if (confirmation !== this.recoveryGeneration) throw new Error('Cloud email confirmation cancelled. Request a new code if needed.');
    };
    check();
    const data = record(await this.request('/verify', 'POST', { email: email.trim(), token: code, type: 'signup' }));
    check();
    // accept verifies GET /user and serializes persistence. Guard every asynchronous
    // acceptance boundary too, so screen blur cannot save a late signup credential.
    try { await this.accept(data, generation, check, email.trim()); }
    catch (error) {
      if (generation === this.generation) await this.persist(() => this.storage.clear());
      throw error;
    }
  }
  cancelPasswordRecovery = () => { ++this.recoveryGeneration; };
  async completePasswordRecovery(email: string, code: string, password: string): Promise<void> {
    const { url, key } = this.requireConfig();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || !/^\d{6}$/.test(code) || password.length < 8) throw new Error('Enter your email, six-digit recovery code and a new password of at least eight characters.');
    this.discardPasswordRecovery();
    const generation = this.generation;
    const recovery = ++this.recoveryGeneration;
    const check = () => { this.check(generation); if (recovery !== this.recoveryGeneration) throw new Error('Cloud recovery cancelled. Request a new code if needed.'); };
    // Recovery credentials live only in this invocation, never in normal session storage.
    await this.withRecoverySession({ url, key }, '/verify', { email: email.trim(), token: code, type: 'recovery' }, email.trim(), password, check);
  }
  private recoveryCleanupStatus: 'not-attempted' | 'revoked' | 'unconfirmed' = 'not-attempted';
  // Token-free diagnostic for the most recently settled cleanup attempt. A failed
  // cleanup must never be mistaken for verified revocation or replace the action result.
  getRecoveryCleanupStatus = () => this.recoveryCleanupStatus;
  private async withRecoverySession(config: { url: string; key: string }, path: string, body: Json, email: string, password: string, check: () => void): Promise<void> {
    let data: Json | null = null;
    try {
      data = record(await this.request(path, 'POST', body));
      check();
      await this.updateRecoveryPassword(data, email, password, check);
    } finally {
      // Enclose even the first cancellation check: a late exchange still created
      // a real server session. Use only that session's bearer and the pre-exchange
      // project snapshot, regardless of current opt-in/account/generation state.
      if (typeof data?.access_token === 'string' && data.access_token) {
        this.recoveryCleanupStatus = await this.revokeRecoverySession(config, data.access_token);
      }
    }
  }
  private async revokeRecoverySession(config: { url: string; key: string }, access: string): Promise<'revoked' | 'unconfirmed'> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        (async (): Promise<'revoked' | 'unconfirmed'> => {
          try {
            const response = await this.transport(`${config.url}/auth/v1/logout?scope=local`, {
              method: 'POST', headers: { apikey: config.key, Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
              signal: controller.signal, credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
            });
            return response.ok ? 'revoked' : 'unconfirmed';
          } catch { return 'unconfirmed'; }
        })(),
        new Promise<'unconfirmed'>((resolve) => { timer = setTimeout(() => { resolve('unconfirmed'); controller.abort(); }, 5000); }),
      ]);
    } catch { return 'unconfirmed'; }
    finally { if (timer !== undefined) clearTimeout(timer); }
    // Even confirmed refresh-session revocation does not invalidate an already
    // issued access JWT before its server expiry. Never retain either credential.
  }
  private async updateRecoveryPassword(data: Json, email: string, password: string, check: () => void): Promise<void> {
    if (typeof data.access_token !== 'string' || !data.access_token || typeof data.expires_in !== 'number' || !Number.isFinite(data.expires_in) || data.expires_in <= 0) throw new Error('Cloud did not return a valid recovery session.');
    const user = record(await this.request('/user', 'GET', undefined, data.access_token));
    check();
    if (typeof user.id !== 'string' || !user.id || typeof user.email !== 'string' || user.email.toLowerCase() !== email.trim().toLowerCase()) throw new Error('Recovery account could not be verified.');
    const updated = record(await this.request('/user', 'PUT', { password }, data.access_token));
    check();
    if (updated.id !== user.id) throw new Error('Password update could not be confirmed. Try signing in or request a new recovery code.');
  }
  captureAccount(): CloudAccountScope {
    const config = this.requireConfig();
    if (!this.state.user || !this.session) throw new Error('Sign in to cloud first.');
    return { url: config.url, userId: this.state.user.id, revision: this.generation };
  }
  assertAccount(scope: CloudAccountScope): void {
    const current = this.captureAccount();
    if (current.url !== scope.url || current.userId !== scope.userId || current.revision !== scope.revision) throw new Error('Cloud account changed. Return to the original account to resolve this operation.');
  }
  async requestAuthorized(scope: CloudAccountScope, path: string, init: RequestInit): Promise<Response> {
    const account = { ...scope };
    this.assertAccount(account);
    const denied = () => new Error('Cloud attachment request is not allowed.');
    const method = init.method?.toUpperCase() ?? 'GET';
    const upload = attachmentUpload.test(path);
    const allowed = method === 'GET' ? attachmentMetadata.test(path) : method === 'POST' && (
      upload || path === '/rest/v1/attachment_metadata?on_conflict=business_id,id' ||
      path === '/functions/v1/download-private-attachment' || path === '/rest/v1/rpc/reserve_gateway_attachment' ||
      path === '/rest/v1/rpc/finalize_attachment' || path === '/rest/v1/rpc/archive_attachment');
    if (typeof path !== 'string' || !/^[\x21-\x7e]+$/.test(path) || !allowed || (init.credentials !== undefined && init.credentials !== 'omit') || init.signal?.aborted) throw denied();
    let headers: Headers;
    try { headers = new Headers(init.headers); } catch { throw denied(); }
    let forbidden = false;
    headers.forEach((_value, name) => { if (!['accept', 'content-type', 'prefer', 'x-upsert'].includes(name.toLowerCase())) forbidden = true; });
    if (forbidden || (upload && headers.get('x-upsert') !== 'false') || (!upload && headers.has('x-upsert')) ||
      (headers.has('prefer') && (path !== '/rest/v1/attachment_metadata?on_conflict=business_id,id' || headers.get('prefer') !== 'resolution=ignore-duplicates,return=minimal'))) throw denied();
    // Copy mutable bytes before any await (including refresh); never replay writes.
    let body: BodyInit | null | undefined = init.body;
    if (body instanceof ArrayBuffer) body = body.slice(0);
    else if (body && ArrayBuffer.isView(body)) body = new Uint8Array(body.buffer, body.byteOffset, body.byteLength).slice().buffer;
    else if (body != null && typeof body !== 'string') throw denied();
    if (method === 'GET' && body != null) throw denied();
    const signal = init.signal;
    if (this.session!.expires <= Date.now() + 30000) await this.refresh();
    this.assertAccount(account);
    if (signal?.aborted) throw new Error('Cloud attachment request cancelled.');
    const config = this.requireConfig();
    headers.set('apikey', config.key);
    headers.set('Authorization', `Bearer ${this.session!.access}`);
    let response: Response;
    try {
      response = await this.transport(`${config.url}${path}`, {
        method, headers, body, signal, credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
      });
    } catch {
      this.assertAccount(account);
      throw new Error(signal?.aborted ? 'Cloud attachment request cancelled.' : 'Cloud attachment transfer failed. Check your connection.');
    }
    this.assertAccount(account);
    if (signal?.aborted) throw new Error('Cloud attachment request cancelled.');
    // Preserve the original binary body and all HTTP statuses for reconciliation.
    // In particular, a 401/403 or uncertain write is never automatically retried.
    return response;
  }
  refresh(): Promise<void> {
    this.requireConfig();
    if (this.refreshFlight) return this.refreshFlight;
    const session = this.session;
    if (!session) return Promise.reject(new Error('Sign in to cloud first.'));
    const generation = this.generation;
    const flight = (async () => {
      try { await this.accept(await this.request('/token?grant_type=refresh_token', 'POST', { refresh_token: session.refresh }) as Json, generation); }
      catch (error) {
        if (generation === this.generation) { this.session = null; this.publish(null); await this.persist(() => this.storage.clear()); }
        throw error;
      }
    })();
    this.refreshFlight = flight;
    void flight.finally(() => { if (this.refreshFlight === flight) this.refreshFlight = null; }).catch(() => undefined);
    return flight;
  }
  async getUser(): Promise<CloudUser> {
    this.requireConfig();
    const generation = this.generation;
    if (!this.session) throw new Error('Sign in to cloud first.');
    if (this.session.expires <= Date.now() + 30000) await this.refresh();
    this.check(generation);
    try {
      const user = record(await this.request('/user', 'GET', undefined, this.session!.access));
      this.check(generation);
      if (typeof user.id !== 'string' || !user.id) throw new Error('Cloud user could not be verified.');
      const verified = { id: user.id, ...(typeof user.email === 'string' ? { email: user.email } : {}) };
      this.publish(verified);
      return verified;
    } catch (error) {
      if (generation === this.generation) { this.publish(null); if (error instanceof AuthError && [401, 403].includes(error.status)) { this.session = null; await this.persist(() => this.storage.clear()); } }
      throw error;
    }
  }
  async signOut() {
    this.discardPasswordRecovery();
    const access = this.session?.access;
    const canRequest = this.config.enabled && this.state.optedIn;
    ++this.generation;
    this.refreshFlight = null;
    this.session = null;
    this.publish(null);
    await this.persist(() => this.storage.clear());
    if (canRequest && access) await this.request('/logout?scope=local', 'POST', undefined, access);
  }
  async createSyntheticBusiness(name: string, currencyCode: string, operationId: string, expectedUserId?: string): Promise<string> {
    this.requireConfig();
    if (!name.trim() || name.trim().length > 200 || !/^[A-Z]{3}$/.test(currencyCode) || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operationId)) throw new Error('Enter a test business name and valid currency.');
    const generation = this.generation;
    const user = await this.getUser();
    this.check(generation);
    if (expectedUserId && user.id !== expectedUserId) throw new Error('Cloud account changed. Resolve the operation with its original account.');
    const id = await this.request('/rpc/create_business', 'POST', { p_name: name.trim(), p_currency_code: currencyCode, p_operation_id: operationId }, this.session!.access, true);
    this.check(generation);
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Cloud did not return a business ID. Retry with the same operation.');
    return id;
  }
  async optOut() {
    try { await this.signOut(); }
    finally { this.state = { optedIn: false, user: null }; this.publish(null); }
  }
}
