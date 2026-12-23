import { cloudApiOrigin, type CloudConfig } from './config';
import type { CredentialStorage } from './storage';
import { oauthCode, type OAuthPKCE } from './oauth';
import type { ExternalAuthProvider } from './externalAuth';
import { AuthFlowError, authDiagnostic } from './authDiagnostics';
import { canonicalJson, utf8Bytes } from '@/sync/canonical';

export type CloudUser = { id: string; email?: string; fullName?: string; providers?: string[]; emailConfirmedAt?: string };
export type CloudBusiness = { id: string; name: string; currencyCode: string; ownerUserId: string; role: 'owner' | 'admin' | 'member'; archivedAt: string | null; version: number };
export type CloudErrorCategory = 'network' | 'credentials' | 'rate-limited' | 'cancelled' | 'unknown';
export function cloudErrorCategory(error: unknown): CloudErrorCategory {
  if (error instanceof AuthError) return error.status === 0 ? 'network' : error.status === 429 ? 'rate-limited' : [400, 401, 403, 422].includes(error.status) ? 'credentials' : 'unknown';
  return error instanceof Error && /cancelled/i.test(error.message) ? 'cancelled' : 'unknown';
}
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
export class AuthError extends Error {
  constructor(public status: number) { super(status === 0 ? 'Could not reach cloud authentication. Check your connection.' : status === 429 ? 'Cloud request rate limited. Try again later.' : 'Cloud request failed. Check your credentials, email confirmation and connection.'); }
}
function verifiedUser(user: Json): CloudUser {
  if (typeof user.id !== 'string' || !user.id) throw new Error('Cloud user could not be verified.');
  const metadata = user.user_metadata && typeof user.user_metadata === 'object' ? user.user_metadata as Json : {};
  const app = user.app_metadata && typeof user.app_metadata === 'object' ? user.app_metadata as Json : {};
  return { id: user.id, ...(typeof user.email === 'string' ? { email: user.email } : {}),
    ...(typeof metadata.full_name === 'string' ? { fullName: metadata.full_name } : {}),
    ...(Array.isArray(app.providers) ? { providers: app.providers.filter((p): p is string => typeof p === 'string') } : {}),
    ...(typeof user.email_confirmed_at === 'string' ? { emailConfirmedAt: user.email_confirmed_at } : {}) };
}

// Keep the public authorized transport limited to the attachment module's exact
// endpoints. Never resolve caller paths with URL(): normalization can hide traversal.
const attachmentUuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const attachmentUpload = new RegExp(`^/storage/v1/object/tradebase-attachments-gateway/v1/${attachmentUuid}/${attachmentUuid}$`);
const attachmentMetadata = new RegExp(`^/rest/v1/attachment_metadata\\?business_id=eq\\.${attachmentUuid}&id=eq\\.${attachmentUuid}&select=\\*$`);
const syncRpcs = ['sync_post_command', 'sync_post_reserved_document_v1', 'sync_command_receipt',
  'reserve_sync_document_numbers_v1', 'sync_document_numbering_status_v1', 'sync_pilot_eligibility_v1',
  'sync_pilot_enroll_device_proof_v1', 'sync_pilot_begin_rebind_v1', 'sync_pilot_finish_rebind_v1',
  'sync_pilot_enrollment_status_v1', 'register_sync_device', 'transfer_sync_device', 'sync_changes', 'sync_snapshot'] as const;

export class CloudAuthClient {
  private session: Session | null = null;
  private sessionRevision = 0;
  private state: CloudStatus = { optedIn: false, user: null };
  private generation = 0;
  private recoveryGeneration = 0;
  private recoveryProof: { email: string; verifier: string; expires: number; generation: number } | null = null;
  private recoverySendBusy = false;
  private refreshFlight: Promise<void> | null = null;
  private storageQueue: Promise<void> = Promise.resolve();
  private listeners = new Set<() => void>();
  private activeRequests = new Set<AbortController>();
  private abortRequests() { this.activeRequests.forEach(controller => controller.abort()); this.activeRequests.clear(); }
  private oauthProof: { verifier: string; generation: number; expires: number } | null = null;
  private oauthRevision = 0;
  private oauthPending = false;
  private discardGoogleSignIn() { this.oauthProof = null; this.oauthPending = false; ++this.oauthRevision; }
  // Keep the browser implementation unbound. Passing `fetch` directly as a
  // callback makes some browser implementations reject the call because the
  // function receives the wrong receiver when invoked as `this.transport(...)`.
  constructor(
    private config: CloudConfig,
    private storage: CredentialStorage,
    private transport: CloudTransport = (input, init) => fetch(input, init),
    private pkce?: RecoveryPKCE,
    private oauth?: OAuthPKCE,
    private external?: ExternalAuthProvider,
    private syncTransport: CloudTransport = transport,
  ) {
    external?.subscribeSignedOut?.(() => { if (!this.session && !this.state.user) return; ++this.generation; this.abortRequests(); this.session = null; this.refreshFlight = null; this.publish(null); });
  }
  getStatus = (): CloudStatus => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(user: CloudUser | null) { this.state = { ...this.state, user }; this.listeners.forEach((listener) => listener()); }
  private requireConfig() {
    if (!this.config.enabled || !this.state.optedIn) throw new Error('Cloud is off. Continue using your local workspace.');
    if (this.config.workerUrl && !this.external) throw new Error('Firebase authentication is required for the TradeBase Worker.');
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
    const controller = new AbortController();
    this.activeRequests.add(controller);
    try {
      let response: Response;
      try { response = await this.transport(`${cloudApiOrigin(config)}${rest ? '/rest/v1' : '/auth/v1'}${path}`, {
        method, headers: { apikey: config.key, 'Content-Type': 'application/json', ...(access ? { Authorization: `Bearer ${access}` } : {}) },
        signal: controller.signal,
        credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
        ...(body ? { body: JSON.stringify(body) } : {}),
      }); } catch { if (controller.signal.aborted) throw new Error('Cloud operation cancelled.'); throw new AuthError(0); }
      // Never expose server bodies, tokens, request URLs or transport errors in UI/logs.
      if (!response.ok) throw new AuthError(response.status);
      if (response.status === 204) return {};
      try { return await response.json(); } catch { if (controller.signal.aborted) throw new Error('Cloud operation cancelled.'); throw new Error('Cloud returned an invalid response.'); }
    } finally { this.activeRequests.delete(controller); }
  }
  private async accept(data: Json, generation: number, guard?: () => void, expectedEmail?: string, retainRotatedRefresh = false) {
    const check = () => { this.check(generation); guard?.(); };
    check();
    data = record(data);
    if (typeof data.access_token !== 'string' || !data.access_token || typeof data.refresh_token !== 'string' || !data.refresh_token || typeof data.expires_in !== 'number' || !Number.isFinite(data.expires_in) || data.expires_in <= 0) throw new Error('Cloud did not return a valid session.');
    const session: Session = { access: data.access_token, refresh: data.refresh_token, expires: Date.now() + data.expires_in * 1000 };
    let user: Json;
    try { authDiagnostic({ stage: 'supabase_session', state: 'started' }); user = record(await this.request('/user', 'GET', undefined, session.access)); authDiagnostic({ stage: 'supabase_session', state: 'succeeded' }); }
    catch (error) {
      if (retainRotatedRefresh && error instanceof AuthError && error.status === 0) {
        check();
        const config = this.requireConfig();
        await this.persist(async () => { check(); await this.storage.write(JSON.stringify({ url: config.url, refresh: session.refresh })); });
        check();
      }
      throw error;
    }
    check();
    if (typeof user.id !== 'string' || !user.id) throw new Error('Cloud user could not be verified.');
    if (this.external && record(data.user).id !== user.id) throw new Error('Cloud session account does not match the verified identity.');
    if (expectedEmail && (typeof user.email !== 'string' || user.email.toLowerCase() !== expectedEmail.toLowerCase())) throw new Error('Cloud confirmation account could not be verified.');
    const config = this.requireConfig();
    await this.persist(async () => {
      check();
      if (!this.external) await this.storage.write(JSON.stringify({ url: config.url, refresh: session.refresh }));
    });
    check();
    this.session = session;
    this.sessionRevision++;
    this.publish(this.external ? this.external.profile(verifiedUser(user)) : verifiedUser(user));
  }
  async optIn() {
    if (!this.config.enabled) throw new Error(this.config.reason);
    this.state = { ...this.state, optedIn: true };
    this.publish(null);
  }
  async restore() {
    const config = this.requireConfig();
    this.discardGoogleSignIn();
    this.discardPasswordRecovery();
    const generation = ++this.generation;
    if (this.external) {
      this.session = null; this.publish(null);
      try {
        const data = await this.external.restore();
        this.check(generation);
        if (data) await this.accept(data, generation);
      } catch (error) {
        if (generation === this.generation && error instanceof AuthError && [400, 401, 403, 404].includes(error.status)) await this.external.signOut();
        throw error;
      }
      return;
    }
    await this.persist(() => Promise.resolve());
    const saved = await this.storage.read();
    this.check(generation);
    if (!saved) return;
    let credential: Json;
    try { credential = record(JSON.parse(saved)); } catch { await this.persist(() => this.storage.clear()); throw new Error('Saved cloud credential is invalid. Sign in again.'); }
    if (credential.url !== config.url || typeof credential.refresh !== 'string') throw new Error('Sign in to the configured cloud project.');
    try { await this.accept(await this.request('/token?grant_type=refresh_token', 'POST', { refresh_token: credential.refresh }) as Json, generation, undefined, undefined, true); }
    catch (error) { if (generation === this.generation) { this.session = null; this.publish(null); if (!(error instanceof AuthError && (error.status === 0 || error.status >= 500 || error.status === 429))) await this.persist(() => this.storage.clear()); } throw error; }
  }
  async authenticate(email: string, password: string, signup = false, fullName?: string, legacy?: { email: string; password: string }): Promise<'signed-in' | 'confirmation-required'> {
    const config = this.requireConfig();
    if (!email.trim() || !password) throw new Error('Enter an email and password.');
    if (legacy && (!this.external || config.workerUrl)) throw new Error('Legacy password linking is unavailable.');
    this.discardGoogleSignIn();
    this.discardPasswordRecovery();
    const generation = ++this.generation;
    this.session = null;
    this.publish(null);
    await this.persist(() => this.storage.clear());
    this.check(generation);
    const result = this.external ? await this.external.authenticate(email.trim(), password, signup, fullName, legacy)
      : await this.request(signup ? '/signup' : '/token?grant_type=password', 'POST', { email: email.trim(), password, ...(signup && fullName?.trim() ? { data: { full_name: fullName.trim().slice(0, 200) } } : {}) });
    this.check(generation);
    if (this.external && result === null) throw new AuthFlowError('accountSetupFailed', 'canonical_identity', 'session_required');
    const data = record(result);
    this.check(generation);
    if (signup && !data.access_token && (typeof data.id === 'string' || (data.user && typeof data.user === 'object'))) return 'confirmation-required';
    try {
      try { await this.accept(data, generation); }
      catch (error) {
        this.check(generation);
        if (!this.external || !(error instanceof AuthError) || (error.status !== 0 && error.status < 500)) throw error;
        await this.accept(data, generation);
      }
    }
    catch (error) {
      if (!this.external) throw error;
      this.check(generation);
      throw error instanceof AuthFlowError ? error : new AuthFlowError('accountSetupFailed', 'canonical_identity', 'canonical_session_rejected', error instanceof AuthError ? error.status : undefined);
    }
    return 'signed-in';
  }
  cancelGoogleSignIn = (): Promise<void> => {
    this.oauthProof = null;
    ++this.oauthRevision;
    if (!this.oauthPending) return Promise.resolve();
    this.oauthPending = false;
    ++this.generation;
    this.session = null;
    this.publish(null);
    // Queue deletion behind a possibly in-progress acceptance write.
    return Promise.all([this.external?.signOut(), this.persist(() => this.storage.clear())]).then(() => undefined);
  };
  async beginGoogleSignIn(): Promise<string> {
    const config = this.requireConfig();
    if (this.external) {
      await this.cancelGoogleSignIn();
      this.discardPasswordRecovery();
      const generation = ++this.generation;
      this.oauthPending = true; this.session = null; this.publish(null);
      const url = await this.external.beginGoogleSignIn();
      this.check(generation);
      return url;
    }
    if (!this.oauth) throw new Error('Google sign-in is not configured in this build.');
    await this.cancelGoogleSignIn();
    this.discardPasswordRecovery();
    const revision = this.oauthRevision;
    this.oauthPending = true;
    const generation = ++this.generation;
    this.refreshFlight = null;
    this.session = null;
    this.publish(null);
    await this.persist(() => this.storage.clear());
    let proof: { verifier: string; challenge: string };
    try { proof = await this.oauth.createProof(); } catch { throw new Error('Secure Google sign-in could not start on this device.'); }
    this.check(generation);
    if (revision !== this.oauthRevision) throw new Error('Google sign-in cancelled.');
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(proof.verifier) || !/^[A-Za-z0-9_-]{43}$/.test(proof.challenge)) throw new Error('Secure Google sign-in proof is invalid.');
    this.oauthProof = { verifier: proof.verifier, generation, expires: Date.now() + 5 * 60 * 1000 };
    return `${cloudApiOrigin(config)}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(this.oauth.callback)}&code_challenge=${proof.challenge}&code_challenge_method=s256`;
  }
  async resumeGoogleSignIn(): Promise<boolean> {
    this.requireConfig();
    if (!this.external?.resumeGoogleSignIn || !await this.external.resumeGoogleSignIn()) return false;
    this.discardPasswordRecovery();
    ++this.generation;
    this.oauthProof = null;
    this.oauthPending = true;
    this.refreshFlight = null;
    this.session = null;
    this.publish(null);
    return true;
  }
  async completeGoogleSignIn(callback: string, legacy?: { email: string; password: string }): Promise<void> {
    this.requireConfig();
    if (this.external) {
      if (!this.oauthPending) throw new Error('Start Google sign-in again.');
      const generation = this.generation;
      try { await this.accept(await this.external.completeGoogleSignIn(callback, legacy), generation); }
      finally { if (generation === this.generation) this.oauthPending = false; }
      return;
    }
    const proof = this.oauthProof;
    if (!this.oauth || !proof || proof.expires <= Date.now() || proof.generation !== this.generation) {
      this.oauthProof = null;
      throw new Error('Start Google sign-in again in the original app or tab.');
    }
    const code = oauthCode(this.oauth.callback, callback);
    this.oauthProof = null; // Consume before exchange; uncertain HTTP results are never replayed.
    const revision = this.oauthRevision;
    const check = () => { this.check(proof.generation); if (revision !== this.oauthRevision) throw new Error('Google sign-in cancelled.'); };
    try {
      const data = record(await this.request('/token?grant_type=pkce', 'POST', { auth_code: code, code_verifier: proof.verifier }));
      check();
      await this.accept(data, proof.generation, check);
    } finally { if (revision === this.oauthRevision) this.oauthPending = false; }
  }
  prepareGoogleSignIn(): void {
    if (!this.external?.prepareGoogleSignIn) return;
    this.requireConfig();
    this.oauthPending = true;
    this.external.prepareGoogleSignIn();
  }
  async signInWithGoogle(): Promise<void> {
    if (this.external) {
      this.requireConfig();
      if (this.oauth && !this.external.subscribeSignedOut) {
        const url = await this.beginGoogleSignIn();
        const generation = this.generation;
        const result = await this.oauth.open(url, this.oauth.callback);
        this.check(generation);
        if (result.type !== 'success' || !result.url) { await this.cancelGoogleSignIn(); throw new Error('Google sign-in cancelled.'); }
        await this.completeGoogleSignIn(result.url);
        return;
      }
      const generation = ++this.generation;
      this.session = null; this.publish(null);
      this.oauthPending = true;
      try { await this.accept(await this.external.signInWithGoogle(), generation); }
      finally { if (generation === this.generation) this.oauthPending = false; }
      return;
    }
    const url = await this.beginGoogleSignIn();
    const proof = this.oauthProof;
    let result: { type: string; url?: string };
    try { result = await this.oauth!.open(url, this.oauth!.callback); }
    catch { if (this.oauthProof === proof) await this.cancelGoogleSignIn(); throw new Error('Google sign-in browser could not open. Try again.'); }
    if (this.oauthProof !== proof) throw new Error('Google sign-in cancelled.');
    if (result.type !== 'success' || !result.url) { await this.cancelGoogleSignIn(); throw new Error('Google sign-in cancelled.'); }
    await this.completeGoogleSignIn(result.url);
  }
  startGoogle = (): Promise<void> => this.signInWithGoogle();
  completeGoogle = (callback: string, legacy?: { email: string; password: string }): Promise<void> => this.completeGoogleSignIn(callback, legacy);
  completeGoogleOAuth = (callback: string): Promise<void> => this.completeGoogleSignIn(callback);
  cancelGoogleOAuth = (): Promise<void> => this.cancelGoogleSignIn();
  async updateProfile(fullName: string): Promise<CloudUser> {
    if (!fullName.trim() || fullName.trim().length > 200) throw new Error('Enter a name of at most 200 characters.');
    const scope = this.captureAccount();
    await this.getUser();
    this.assertAccount(scope);
    if (this.external) { await this.external.updateProfile(fullName.trim()); this.assertAccount(scope); return this.getUser(); }
    await this.request('/user', 'PUT', { data: { full_name: fullName.trim() } }, this.session!.access);
    this.assertAccount(scope);
    return this.getUser();
  }
  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    if (!currentPassword || newPassword.length < 8) throw new Error('Enter your current password and a new password of at least eight characters.');
    const scope = this.captureAccount();
    if (this.external) { await this.external.changePassword(currentPassword, newPassword); this.assertAccount(scope); return; }
    const user = await this.getUser();
    this.assertAccount(scope);
    if (!user.email) throw new Error('A verified account email is required.');
    const config = this.requireConfig();
    let reauth: Json | null = null;
    try {
      reauth = record(await this.request('/token?grant_type=password', 'POST', { email: user.email, password: currentPassword }));
      this.assertAccount(scope);
      if (typeof reauth.access_token !== 'string' || !reauth.access_token || typeof reauth.expires_in !== 'number' || reauth.expires_in <= 0) throw new Error('Cloud did not return a valid session.');
      const checked = verifiedUser(record(await this.request('/user', 'GET', undefined, reauth.access_token)));
      this.assertAccount(scope);
      if (checked.id !== scope.userId) throw new Error('Cloud account could not be verified.');
      const updated = record(await this.request('/user', 'PUT', { password: newPassword }, reauth.access_token));
      this.assertAccount(scope);
      if (updated.id !== scope.userId) throw new Error('Password update could not be confirmed.');
    } finally {
      if (typeof reauth?.access_token === 'string' && reauth.access_token) await this.revokeRecoverySession(config, reauth.access_token);
    }
  }
  async listBusinesses(): Promise<CloudBusiness[]> {
    const scope = this.captureAccount();
    await this.getUser();
    this.assertAccount(scope);
    // Query only the actor's active memberships; PostgREST embeds the exact FK
    // business row and both tables still enforce their SELECT RLS policies.
    const rows = await this.request(`/business_members?user_id=eq.${encodeURIComponent(scope.userId)}&active=eq.true&select=role,businesses(id,name,currency_code,owner_user_id,archived_at,version)&order=business_id.asc`, 'GET', undefined, this.session!.access, true);
    this.assertAccount(scope);
    if (!Array.isArray(rows)) throw new Error('Cloud returned an invalid business list.');
    return rows.map((row) => {
      const membership = record(row);
      const business = record(membership.businesses);
      if (!['owner', 'admin', 'member'].includes(String(membership.role)) || typeof business.id !== 'string' || typeof business.name !== 'string' || typeof business.currency_code !== 'string' || typeof business.owner_user_id !== 'string' || !(business.archived_at === null || typeof business.archived_at === 'string') || !Number.isSafeInteger(business.version) || (business.version as number) < 1) throw new Error('Cloud returned an invalid business list.');
      return { id: business.id, name: business.name, currencyCode: business.currency_code, ownerUserId: business.owner_user_id, role: membership.role as CloudBusiness['role'], archivedAt: business.archived_at as string | null, version: business.version as number };
    });
  }
  async setBusinessArchived(businessId: string, archived: boolean, expectedVersion: number, reason: string): Promise<number> {
    if (!new RegExp(`^${attachmentUuid}$`).test(businessId) || typeof archived !== 'boolean' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1 || !reason.trim() || reason.trim().length > 1000) throw new Error('Enter a business, version and reason.');
    const scope = this.captureAccount();
    await this.getUser();
    this.assertAccount(scope);
    const version = await this.request('/rpc/set_business_archived', 'POST', { p_business_id: businessId, p_archived: archived, p_expected_version: expectedVersion, p_reason: reason.trim() }, this.session!.access, true);
    this.assertAccount(scope);
    if (!Number.isSafeInteger(version) || (version as number) < expectedVersion) throw new Error('Cloud returned an invalid business version. Refresh the business list.');
    return version as number;
  }
  async requestPasswordRecovery(email: string): Promise<void> {
    this.requireConfig();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) throw new Error('Enter a valid cloud email.');
    this.discardPasswordRecovery();
    const generation = this.generation;
    if (this.external) await this.external.requestPasswordRecovery(email.trim());
    else await this.request('/recover', 'POST', { email: email.trim() });
    this.check(generation);
  }
  async checkEmailConfirmation(): Promise<void> {
    this.requireConfig();
    if (!this.external) { await this.restore(); return; }
    const generation = this.generation;
    await this.accept(await this.external.checkEmailConfirmation(), generation);
  }
  async completeEmailVerification(proof: string): Promise<void> {
    this.requireConfig();
    if (!this.external) throw new Error('Firebase verification is not enabled.');
    const generation = this.generation;
    await this.accept(await this.external.completeEmailVerification(proof), generation);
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
    if (this.external) await this.external.requestSignupConfirmation(email.trim());
    else await this.request('/resend', 'POST', { email: email.trim(), type: 'signup' });
    this.check(generation);
  }
  async confirmSignup(email: string, code: string): Promise<void> {
    this.requireConfig();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || !/^\d{6}$/.test(code)) throw new Error('Enter your cloud email and six-digit signup confirmation code.');
    this.discardGoogleSignIn();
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
    if (this.external) {
      this.requireConfig();
      if (this.state.user || this.session) throw new Error('Sign out before resetting a password.');
      await this.external.completePasswordRecovery(email, code, password);
      return;
    }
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
  private async revokeRecoverySession(config: Pick<Extract<CloudConfig, { enabled: true }>, 'url' | 'key' | 'workerUrl'>, access: string): Promise<'revoked' | 'unconfirmed'> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        (async (): Promise<'revoked' | 'unconfirmed'> => {
          try {
            const response = await this.transport(`${cloudApiOrigin(config)}/auth/v1/logout?scope=local`, {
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
  /** Narrow financial transport. Auth refresh never changes the captured account.
    * Caller must supply an accepted command adapter and server device boundary.
    * This method itself does not authorize enabling synchronization.
    * Caller aborts the attempt signal in finally, including after consuming bodies.
   */
  async requestSyncCommand(scope: CloudAccountScope, input: { businessId: string; operationId: string; command?: string; payload?: Record<string, unknown> }, signal: AbortSignal): Promise<Response> {
    const account = { ...scope };
    this.assertAccount(account);
    if (!new RegExp(`^${attachmentUuid}$`).test(input.businessId) || !new RegExp(`^${attachmentUuid}$`).test(input.operationId) || signal.aborted) throw new Error('Invalid synchronization request.');
    const allowed = ['setup','owner_contribution','owner_withdrawal','account_create','account_transfer','account_transfer_reverse','purchase','invoice','cash_sale','receipt','supplier_payment','payment_allocation','advance_application','refund','expense','sales_return','purchase_return','opening','opening_stock','opening_settlement','stock_adjust','stock_reconcile','stock_transfer','period_close','period_reopen','correct'];
    const write = input.command !== undefined;
    if (write && (!allowed.includes(input.command!) || !input.payload)) throw new Error('Unsupported synchronization command.');
    if (!write && input.payload !== undefined) throw new Error('Receipt reads cannot contain a payload.');
    const body = write ? canonicalJson({ business_id: input.businessId, operation_id: input.operationId, command: input.command, payload: input.payload }) : undefined;
    if (body && utf8Bytes(body) > 256 * 1024) throw new Error('Synchronization request exceeds the supported size.');
    const path = write ? '/rest/v1/rpc/post_command' : `/rest/v1/operations?business_id=eq.${input.businessId}&id=eq.${input.operationId}&select=id,command,payload,result,actor_user_id`;
    if (this.session!.expires <= Date.now() + 30000) await this.refresh();
    this.assertAccount(account);
    if (signal.aborted) throw new Error('Synchronization cancelled.');
    const config = this.requireConfig();
    const controller = new AbortController();
    const release = () => { this.activeRequests.delete(controller); signal.removeEventListener('abort', abort); };
    const abort = () => { controller.abort(); release(); };
    signal.addEventListener('abort', abort, { once: true });
    this.activeRequests.add(controller);
    try {
      const response = await this.transport(`${cloudApiOrigin(config)}${path}`, { method: write ? 'POST' : 'GET',
        headers: { apikey: config.key, Authorization: `Bearer ${this.session!.access}`, 'Content-Type': 'application/json' },
        body, signal: controller.signal, credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer' });
      this.assertAccount(account);
      if (signal.aborted) throw new Error('Synchronization cancelled.');
      return response;
    } catch { release(); this.assertAccount(account); throw new AuthError(0); }
    // Fetch resolves at headers. Keep abort linked while the bounded worker reads
    // the body; its attempt signal is always aborted when the attempt settles.
  }
  /** Renew before checking a pilot grant, keeping the cached decision scoped to the exchanged session. */
  async preparePilotSession(scope: CloudAccountScope): Promise<number> {
    this.assertAccount(scope);
    if (this.session!.expires <= Date.now() + 60_000) await this.refresh();
    this.assertAccount(scope);
    return this.sessionRevision;
  }
  assertBillingSession(scope: CloudAccountScope, revision: number) {
    this.assertAccount(scope);
    if (this.sessionRevision !== revision || this.session!.expires <= Date.now()) throw new Error('Billing session changed.');
  }
  /** Fixed versioned RPC boundary; never accepts a caller-controlled REST path. */
  async requestSyncRpc(scope: CloudAccountScope, rpc: typeof syncRpcs[number], input: Record<string, unknown>, signal: AbortSignal): Promise<Response> {
    if (!syncRpcs.includes(rpc)) throw new Error('Invalid synchronization RPC.');
    return this.requestSyncPost(scope, `/rest/v1/rpc/${rpc}`, input, signal);
  }
  requestInvoiceTemplate(scope: CloudAccountScope, input: Record<string, unknown>, signal: AbortSignal): Promise<Response> {
    if (!this.requireConfig().workerUrl) throw new Error('Invoice template sync requires the TradeBase Worker.');
    return this.requestSyncPost(scope, '/settings/v1/invoice-template', input, signal);
  }
  requestBillingRecoveryPreview(scope: CloudAccountScope, input: { businessId: string; snapshotId: string },
    signal: AbortSignal, sessionRevision: number): Promise<Response> {
    this.assertBillingSession(scope, sessionRevision);
    return this.requestSyncPost(scope, '/recovery/v2/billing-preview', input, signal, sessionRevision);
  }
  async requestBillingReplacement(scope: CloudAccountScope, input: {
    operationId: string; businessId: string; deviceId: string; snapshotId: string;
    expectedGeneration: string; expectedFrontier: string; confirmedPreviousDevice: string; deviceKey: string;
  }, signal: AbortSignal, sessionRevision: number): Promise<Response> {
    if (!this.requireConfig().workerUrl || !Number.isSafeInteger(sessionRevision) || sessionRevision < 1) {
      throw new Error('Billing transfer requires a verified Worker session.');
    }
    return this.requestSyncPost(scope, '/recovery/v2/replace-billing', input, signal, sessionRevision);
  }
  requestRecoverySnapshot(scope: CloudAccountScope, input: Record<string, unknown>, signal: AbortSignal, sessionRevision: number): Promise<Response> {
    if (!this.requireConfig().workerUrl) throw new Error('Cloud recovery requires the TradeBase Worker.');
    return this.requestSyncPost(scope, '/recovery/v1/snapshot', input, signal, sessionRevision);
  }
  private async requestSyncPost(scope: CloudAccountScope, path: string, input: Record<string, unknown>, signal: AbortSignal, expectedSessionRevision?: number): Promise<Response> {
    const account = { ...scope };
    this.assertAccount(account);
    if (signal.aborted) throw new Error('Synchronization cancelled.');
    const body = canonicalJson(input);
    if (utf8Bytes(body) > 256 * 1024) throw new Error('Synchronization request exceeds the supported size.');
    if (this.session!.expires <= Date.now() + 30000) await this.refresh();
    this.assertAccount(account);
    if (expectedSessionRevision !== undefined && expectedSessionRevision !== this.sessionRevision) {
      throw new Error('Cloud session changed. Retry recovery.');
    }
    if (signal.aborted) throw new Error('Synchronization cancelled.');
    const config = this.requireConfig();
    const controller = new AbortController();
    const release = () => { this.activeRequests.delete(controller); signal.removeEventListener('abort', abort); };
    const abort = () => { controller.abort(); release(); };
    signal.addEventListener('abort', abort, { once: true });
    this.activeRequests.add(controller);
    try {
      const response = await this.syncTransport(`${cloudApiOrigin(config)}${path}`, {
        method: 'POST', body, signal: controller.signal,
        headers: { apikey: config.key, Authorization: `Bearer ${this.session!.access}`, 'Content-Type': 'application/json' },
        credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
      });
      this.assertAccount(account);
      if (signal.aborted) throw new Error('Synchronization cancelled.');
      return response;
    } catch { release(); this.assertAccount(account); throw new AuthError(0); }
    // The bounded caller aborts in finally after consuming response bytes.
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
    const config = this.requireConfig();
    const permittedHeaders = ['accept', 'content-type', 'prefer', 'x-upsert'];
    if (config.workerUrl && method === 'POST') permittedHeaders.push('x-tradebase-device-id', 'x-tradebase-device-generation');
    let forbidden = false;
    headers.forEach((_value, name) => { if (!permittedHeaders.includes(name.toLowerCase())) forbidden = true; });
    const deviceId = headers.get('x-tradebase-device-id');
    const deviceGeneration = headers.get('x-tradebase-device-generation');
    if (forbidden || (upload && headers.get('x-upsert') !== 'false') || (!upload && headers.has('x-upsert')) ||
      ((deviceId !== null || deviceGeneration !== null) &&
        (!deviceId || !new RegExp(`^${attachmentUuid}$`).test(deviceId) ||
          !deviceGeneration || !/^[1-9][0-9]*$/.test(deviceGeneration) || !Number.isSafeInteger(Number(deviceGeneration)))) ||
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
    headers.set('apikey', config.key);
    headers.set('Authorization', `Bearer ${this.session!.access}`);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    this.activeRequests.add(controller);
    let response: Response;
    try {
      response = await this.transport(`${cloudApiOrigin(config)}${path}`, {
        method, headers, body, signal: controller.signal, credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
      });
    } catch {
      this.assertAccount(account);
      throw new Error(signal?.aborted ? 'Cloud attachment request cancelled.' : 'Cloud attachment transfer failed. Check your connection.');
    } finally { this.activeRequests.delete(controller); signal?.removeEventListener('abort', abort); }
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
      try { await this.accept(this.external ? await this.external.refresh() : await this.request('/token?grant_type=refresh_token', 'POST', { refresh_token: session.refresh }) as Json, generation, undefined, undefined, !this.external); }
      catch (error) {
        const transient = (error instanceof AuthError && (error.status === 0 || error.status >= 500 || error.status === 429)) ||
          (error instanceof AuthFlowError && (['networkFailure', 'rateLimited'].includes(error.issue) || (error.status !== undefined && error.status >= 500)));
        if (generation === this.generation && !transient) {
          this.session = null; this.publish(null);
          await Promise.all([this.external?.signOut(), this.persist(() => this.storage.clear())]);
        }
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
      const verified = this.external ? this.external.profile(verifiedUser(user)) : verifiedUser(user);
      this.publish(verified);
      return verified;
    } catch (error) {
      if (generation === this.generation && error instanceof AuthError && [401, 403].includes(error.status)) {
        this.session = null;
        this.publish(null);
        await Promise.all([this.external?.signOut(), this.persist(() => this.storage.clear())]);
      }
      throw error;
    }
  }
  async signOut() {
    this.discardGoogleSignIn();
    this.discardPasswordRecovery();
    const access = this.session?.access;
    const canRequest = this.config.enabled && this.state.optedIn;
    const config = this.config.enabled ? this.config : null;
    ++this.generation;
    this.abortRequests();
    this.refreshFlight = null;
    this.session = null;
    this.publish(null);
    const cleanup = await Promise.allSettled([
      this.external?.signOut(),
      this.persist(() => this.storage.clear()),
      canRequest && access && config ? this.revokeRecoverySession(config, access).then(result => { if (result !== 'revoked') throw new AuthError(0); }) : Promise.resolve(),
    ]);
    const failure = cleanup.find(result => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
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
