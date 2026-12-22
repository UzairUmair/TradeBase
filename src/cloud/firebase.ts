import { AuthError, type CloudUser, type CloudTransport } from './client';
import type { ExternalAuthProvider } from './externalAuth';
import type { CredentialStorage } from './storage';
import { AuthFlowError, authDiagnostic } from './authDiagnostics';

type Config = { apiKey: string; projectId: string; supabaseUrl: string; supabaseKey: string; googleCallback?: string; workerBackend?: boolean };
type FirebaseSession = { idToken: string; refreshToken: string; uid: string };
type GoogleSignIn = {
  getIdToken(): Promise<string>;
  clearCredentialState(): Promise<void>;
};
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid authentication response.');
  return value as Record<string, unknown>;
};

export class FirebaseAuthProvider implements ExternalAuthProvider {
  private session: FirebaseSession | null = null;
  private user: { email: string; name?: string; providers: string[]; verified: boolean } | null = null;
  private revision = 0;
  private writes: Promise<unknown> = Promise.resolve();
  private controllers = new Set<AbortController>();
  private googleProof: { sessionId: string; state: string; url: string; revision: number; expires: number } | null = null;
  constructor(private config: Config, private storage: CredentialStorage, private google?: GoogleSignIn,
    private transport: CloudTransport = (url, init) => fetch(url, init), private googleTransactionStorage?: CredentialStorage) {}
  private check(revision: number) { if (revision !== this.revision) throw new Error('Authentication cancelled.'); }
  private invalidate() {
    ++this.revision;
    this.controllers.forEach(c => c.abort()); this.controllers.clear();
    this.session = null; this.user = null;
    this.googleProof = null;
    return this.revision;
  }
  private persist(work: () => Promise<void>) {
    const result = this.writes.then(work);
    this.writes = result.catch(() => {});
    return result;
  }
  private async call(url: string, body: Record<string, unknown>, bearer?: string, form = false) {
    const controller = new AbortController();
    this.controllers.add(controller);
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      let response: Response;
      try {
        response = await this.transport(url, {
          method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer', signal: controller.signal,
          headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json',
            ...(url.startsWith(`${this.config.supabaseUrl}/`) ? { apikey: this.config.supabaseKey } : {}),
            ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
          body: form ? new URLSearchParams(body as Record<string, string>).toString() : JSON.stringify(body),
        });
      } catch { throw new AuthError(0); }
      if (!response.ok) { await response.body?.cancel(); throw new AuthError(response.status); }
      return object(await response.json());
    } finally { clearTimeout(timer); this.controllers.delete(controller); }
  }
  private endpoint(name: string) { return `https://identitytoolkit.googleapis.com/v1/accounts:${name}?key=${encodeURIComponent(this.config.apiKey)}`; }
  private async readIdentity(endpoint: 'signInWithPassword' | 'lookup', body: Record<string, unknown>, revision: number) {
    this.check(revision);
    const url = this.endpoint(endpoint);
    try {
      return await this.call(url, body);
    } catch (error) {
      if (!(error instanceof AuthError) || ![0, 500, 502, 503, 504].includes(error.status)) throw error;
      await new Promise(resolve => setTimeout(resolve, 500));
      this.check(revision);
      return this.call(url, body);
    }
  }
  private async saveCredential(revision: number) {
    this.check(revision);
    const current = this.session;
    if (!current) throw new AuthError(401);
    await this.persist(async () => { this.check(revision); await this.storage.write(JSON.stringify({ project: this.config.projectId, refresh: current.refreshToken, uid: current.uid })); });
    this.check(revision);
  }
  private async clearGoogleTransaction() { await this.googleTransactionStorage?.clear(); this.googleProof = null; }
  private validGoogleTransaction(value: unknown, revision: number) {
    const record = object(value);
    if (typeof record.sessionId !== 'string' || !record.sessionId || typeof record.state !== 'string' || !record.state
      || typeof record.url !== 'string' || typeof record.expires !== 'number' || !Number.isFinite(record.expires) || record.expires <= Date.now()) throw new Error('Google sign-in expired. Start again.');
    const url = new URL(record.url);
    if (url.origin !== 'https://accounts.google.com' || !['/o/oauth2/auth', '/o/oauth2/v2/auth'].includes(url.pathname)
      || url.searchParams.get('redirect_uri') !== this.config.googleCallback || url.searchParams.get('response_type') !== 'code'
      || url.searchParams.get('state') !== record.state || !url.searchParams.get('client_id')?.endsWith('.apps.googleusercontent.com')) throw new Error('Google sign-in could not be verified. Start again.');
    return { sessionId: record.sessionId, state: record.state, url: record.url, revision, expires: record.expires };
  }
  async resumeGoogleSignIn() {
    if (!this.googleTransactionStorage) return false;
    const saved = await this.googleTransactionStorage.read();
    if (!saved) return false;
    try { this.googleProof = this.validGoogleTransaction(JSON.parse(saved), this.revision); return true; }
    catch { await this.clearGoogleTransaction(); return false; }
  }
  private async accept(data: Record<string, unknown>, revision: number, save = true) {
    this.check(revision);
    const idToken = data.idToken ?? data.id_token, refreshToken = data.refreshToken ?? data.refresh_token, uid = data.localId ?? data.user_id;
    if (typeof idToken !== 'string' || !idToken || typeof refreshToken !== 'string' || !refreshToken || typeof uid !== 'string' || !uid) throw new Error('Invalid authentication session.');
    const result = await this.readIdentity('lookup', { idToken }, revision);
    this.check(revision);
    if (!Array.isArray(result.users) || result.users.length !== 1) throw new Error('Account verification failed.');
    const user = object(result.users[0]);
    if (user.localId !== uid || user.disabled === true || typeof user.email !== 'string') throw new AuthError(401);
    this.session = { idToken, refreshToken, uid };
    this.user = { email: user.email, name: typeof user.displayName === 'string' ? user.displayName : undefined,
      verified: user.emailVerified === true,
      providers: Array.isArray(user.providerUserInfo) ? user.providerUserInfo.map(p => object(p).providerId).filter((p): p is string => typeof p === 'string') : [] };
    if (save) await this.saveCredential(revision);
    this.check(revision);
    return this.user.verified;
  }
  private async exchange(revision: number) {
    this.check(revision);
    if (!this.session || !this.user) throw new AuthError(401);
    const data = await this.call(`${this.config.supabaseUrl}/functions/v1/firebase-session`, { action: 'exchange' }, this.session.idToken);
    this.check(revision);
    return data;
  }
  private async exchangeInteractive(revision: number) {
    authDiagnostic({ stage: 'canonical_identity', state: 'started' });
    try {
      let session;
      try {
        session = await this.exchange(revision);
      } catch (error) {
        this.check(revision);
        if (!(error instanceof AuthError) || (error.status !== 0 && error.status < 500)) throw error;
        session = await this.exchange(revision);
      }
      authDiagnostic({ stage: 'canonical_identity', state: 'succeeded' });
      return session;
    } catch (error) {
      this.check(revision);
      const status = error instanceof AuthError ? error.status : undefined;
      authDiagnostic({ stage: 'canonical_identity', state: 'failed', code: 'firebase_bridge_failed', status });
      throw new AuthFlowError('accountSetupFailed', 'canonical_identity', 'firebase_bridge_failed', status);
    }
  }
  async authenticate(email: string, password: string, signup: boolean, fullName?: string, legacy?: { email: string; password: string }) {
    const revision = this.invalidate();
    await this.persist(() => this.storage.clear()); await this.clearGoogleTransaction(); this.check(revision);
    const credentials = { email, password, returnSecureToken: true };
    const data = signup
      ? await this.call(this.endpoint('signUp'), credentials)
      : await this.readIdentity('signInWithPassword', credentials, revision);
    const verified = await this.accept(data, revision, !legacy);
    this.check(revision);
    if (signup && fullName?.trim()) await this.updateProfile(fullName.trim());
    this.check(revision);
    if (!verified && legacy) {
      // Do not retain a refresh credential that could later auto-provision a new
      // UUID when the user explicitly requested their previous account instead.
      await this.signOut(); throw new Error('Confirm your Firebase email, then sign in again to connect your previous account.');
    }
    if (legacy) {
      try { return await this.linkExistingAccount(legacy.email, legacy.password); }
      catch (error) { if (revision === this.revision) await this.signOut(); throw error; }
    }
    return this.exchangeInteractive(revision);
  }
  async restore() {
    const revision = this.invalidate();
    await this.writes; this.check(revision);
    const saved = await this.storage.read(); this.check(revision);
    if (!saved) return null;
    let record: Record<string, unknown>;
    try { record = object(JSON.parse(saved)); } catch { await this.signOut(); throw new AuthError(401); }
    if (record.project !== this.config.projectId || typeof record.refresh !== 'string' || typeof record.uid !== 'string') { await this.signOut(); throw new AuthError(401); }
    this.session = { idToken: '', refreshToken: record.refresh, uid: record.uid };
    return this.refresh();
  }
  async refresh() {
    const revision = this.revision;
    if (!this.session) throw new AuthError(401);
    const uid = this.session.uid;
    try {
      const data = await this.call(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(this.config.apiKey)}`, { grant_type: 'refresh_token', refresh_token: this.session.refreshToken }, undefined, true);
      this.check(revision);
      if (data.user_id !== uid) throw new AuthError(401);
      await this.accept(data, revision);
      return await this.exchange(revision);
    } catch (error) {
      if (revision === this.revision && error instanceof AuthError && [400, 401, 403, 404].includes(error.status)) await this.signOut();
      throw error;
    }
  }
  profile(canonical: CloudUser): CloudUser {
    if (!this.user) throw new AuthError(401);
    return { ...canonical, email: this.user.email, fullName: this.user.name, providers: this.user.providers,
      emailConfirmedAt: this.user.verified ? canonical.emailConfirmedAt ?? 'verified' : undefined };
  }
  async signOut() {
    this.invalidate();
    await Promise.all([this.persist(() => this.storage.clear()), this.clearGoogleTransaction()]);
    if (this.google) {
      // Local sign-out has completed even when Android's credential provider
      // is unavailable. Never return native provider details to the UI.
      void this.google.clearCredentialState().catch(() =>
        authDiagnostic({ stage: 'google_provider', state: 'failed', code: 'clear_credential_state_failed' }));
    }
  }
  async updateProfile(name: string) {
    const revision = this.revision;
    if (!this.session || !this.user) throw new AuthError(401);
    await this.call(this.endpoint('update'), { idToken: this.session.idToken, displayName: name, returnSecureToken: false });
    this.check(revision); this.user = { ...this.user!, name };
  }
  async changePassword(current: string, next: string) {
    const revision = this.revision;
    if (!this.user || !this.session) throw new AuthError(401);
    const uid = this.session.uid;
    const proof = await this.call(this.endpoint('signInWithPassword'), { email: this.user.email, password: current, returnSecureToken: true });
    this.check(revision);
    if (proof.localId !== uid || typeof proof.idToken !== 'string') throw new AuthError(401);
    const changed = await this.call(this.endpoint('update'), { idToken: proof.idToken, password: next, returnSecureToken: true });
    this.check(revision);
    await this.accept(changed, revision);
  }
  async requestPasswordRecovery(email: string) {
    try { await this.call(this.endpoint('sendOobCode'), { requestType: 'PASSWORD_RESET', email }); }
    catch (error) { if (!(error instanceof AuthError && [400, 404].includes(error.status))) throw error; }
  }
  async requestSignupConfirmation(email: string) {
    if (!this.session || this.user?.email.toLowerCase() !== email.toLowerCase()) throw new AuthError(401);
    await this.call(this.endpoint('sendOobCode'), { requestType: 'VERIFY_EMAIL', idToken: this.session.idToken });
  }
  async signInWithGoogle() {
    if (!this.google) throw new AuthFlowError('providerUnavailable', 'google_provider', 'native_google_unavailable');
    const revision = this.invalidate();
    await this.persist(() => this.storage.clear()); await this.clearGoogleTransaction(); this.check(revision);
    const token = await this.google.getIdToken();
    this.check(revision);
    const result = await this.call(this.endpoint('signInWithIdp'), {
      requestUri: `https://${this.config.projectId}.firebaseapp.com/__/auth/handler`,
      postBody: new URLSearchParams({ id_token: token, providerId: 'google.com' }).toString(),
      returnSecureToken: true,
      returnIdpCredential: false,
    });
    this.check(revision);
    if (result.providerId !== 'google.com' || result.needConfirmation === true) {
      throw new AuthFlowError('invalidCredentials', 'firebase_result', 'google_identity_rejected');
    }
    await this.accept(result, revision);
    return this.exchangeInteractive(revision);
  }
  async beginGoogleSignIn() {
    const callback = this.config.googleCallback;
    if (!callback) throw new Error('Google callback is not configured.');
    const revision = this.invalidate();
    await this.persist(() => this.storage.clear()); await this.clearGoogleTransaction(); this.check(revision);
    const data = await this.call(this.endpoint('createAuthUri'), { providerId: 'google.com', continueUri: callback,
      authFlowType: 'CODE_FLOW', oauthScope: 'openid email profile', customParameter: { prompt: 'select_account' } });
    this.check(revision);
    if (typeof data.authUri !== 'string' || data.authUri.length > 16384 || typeof data.sessionId !== 'string' || !data.sessionId || data.providerId !== 'google.com') throw new Error('Invalid Google sign-in response.');
    const url = new URL(data.authUri);
    const state = url.searchParams.get('state');
    if (url.origin !== 'https://accounts.google.com' || !['/o/oauth2/auth', '/o/oauth2/v2/auth'].includes(url.pathname)
      || url.username || url.password || url.hash || url.searchParams.get('redirect_uri') !== callback
      || url.searchParams.get('response_type') !== 'code' || !state
      || !url.searchParams.get('client_id')?.endsWith('.apps.googleusercontent.com')) throw new Error('Invalid Google authorization address.');
    this.googleProof = { sessionId: data.sessionId, state, url: data.authUri, revision, expires: Date.now() + 300000 };
    await this.googleTransactionStorage?.write(JSON.stringify({ sessionId: data.sessionId, state, url: data.authUri, expires: this.googleProof.expires }));
    this.check(revision);
    return data.authUri;
  }
  validateGoogleUrl(url: string) {
    if (!this.googleProof || this.googleProof.revision !== this.revision || this.googleProof.expires <= Date.now() || url !== this.googleProof.url) throw new Error('Start Google sign-in again.');
  }
  async completeGoogleSignIn(callback: string, legacy?: { email: string; password: string }) {
    let proof = this.googleProof;
    if ((!proof || proof.revision !== this.revision) && this.googleTransactionStorage) {
      const saved = await this.googleTransactionStorage.read();
      if (saved) { try { proof = this.validGoogleTransaction(JSON.parse(saved), this.revision); this.googleProof = proof; } catch { await this.clearGoogleTransaction(); } }
    }
    if (!proof || proof.revision !== this.revision || proof.expires <= Date.now() || !this.config.googleCallback) throw new Error('Start Google sign-in again.');
    const expected = new URL(this.config.googleCallback);
    let returned: URL;
    try { returned = new URL(callback); } catch { throw new Error('Use the Google callback address.'); }
    if (callback.length > 8192 || returned.origin !== expected.origin || returned.pathname !== expected.pathname
      || returned.username || returned.password || returned.hash || !callback.startsWith(`${this.config.googleCallback}?`)
      || [...returned.searchParams.keys()].some((key, index, keys) => keys.indexOf(key) !== index || !['state', 'code', 'scope', 'authuser', 'prompt', 'error', 'error_description'].includes(key))
      || returned.searchParams.get('state') !== proof.state) throw new Error('Google callback does not match this sign-in.');
    if (returned.searchParams.has('error')) { await this.clearGoogleTransaction(); throw new Error('Google sign-in cancelled.'); }
    if (!returned.searchParams.get('code')) throw new Error('Google authorization code is missing.');
    await this.clearGoogleTransaction();
    const data = await this.call(this.endpoint('signInWithIdp'), { requestUri: callback, sessionId: proof.sessionId, returnSecureToken: true, returnIdpCredential: false });
    this.check(proof.revision);
    if (data.providerId !== 'google.com' || data.needConfirmation === true || data.errorMessage) throw new AuthError(401);
    await this.accept(data, proof.revision, !legacy);
    if (legacy) {
      try { return await this.linkExistingAccount(legacy.email, legacy.password); }
      catch (error) { if (proof.revision === this.revision) await this.signOut(); throw error; }
    }
    return this.exchange(proof.revision);
  }
  async checkEmailConfirmation() {
    const revision = this.revision;
    if (!this.session) throw new AuthError(401);
    const uid = this.session.uid;
    const data = await this.call(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(this.config.apiKey)}`, { grant_type: 'refresh_token', refresh_token: this.session.refreshToken }, undefined, true);
    this.check(revision);
    if (data.user_id !== uid) throw new AuthError(401);
    if (!await this.accept(data, revision)) throw new Error('Confirm your email before continuing.');
    return this.exchange(revision);
  }
  private actionCode(proof: string, mode: 'resetPassword' | 'verifyEmail') {
    let code = proof.trim();
    if (code.startsWith('https://')) {
      const url = new URL(code);
      if (url.origin !== `https://${this.config.projectId}.firebaseapp.com` || url.pathname !== '/__/auth/action'
        || url.username || url.password || url.hash || url.searchParams.get('mode') !== mode
        || url.searchParams.get('apiKey') !== this.config.apiKey
        || [...url.searchParams.keys()].some((key, index, keys) => keys.indexOf(key) !== index)) throw new Error('Use the account action link from Firebase.');
      code = url.searchParams.get('oobCode') ?? '';
    }
    if (!/^[A-Za-z0-9_-]{16,1024}$/.test(code)) throw new Error('Use a valid account action link or code.');
    return code;
  }
  async completeEmailVerification(proof: string) {
    const revision = this.revision;
    if (!this.session || !this.user) throw new AuthError(401);
    const email = this.user.email;
    const verified = await this.call(this.endpoint('update'), { oobCode: this.actionCode(proof, 'verifyEmail') });
    this.check(revision);
    if (typeof verified.email !== 'string' || verified.email.toLowerCase() !== email.toLowerCase()) throw new Error('Verification email does not match this account.');
    return this.checkEmailConfirmation();
  }
  async completePasswordRecovery(email: string, proof: string, password: string) {
    const revision = this.revision;
    if (password.length < 8) throw new Error('Use a password of at least eight characters.');
    const code = this.actionCode(proof, 'resetPassword');
    const checked = await this.call(this.endpoint('resetPassword'), { oobCode: code });
    this.check(revision);
    if (checked.requestType !== 'PASSWORD_RESET' || typeof checked.email !== 'string' || checked.email.toLowerCase() !== email.trim().toLowerCase()) throw new Error('Recovery email does not match.');
    const updated = await this.call(this.endpoint('resetPassword'), { oobCode: code, newPassword: password });
    this.check(revision);
    if (typeof updated.email !== 'string' || updated.email.toLowerCase() !== email.trim().toLowerCase()) throw new Error('Password reset could not be confirmed.');
    await this.signOut();
  }
  async linkExistingAccount(email: string, password: string) {
    if (this.config.workerBackend) throw new AuthFlowError('providerUnavailable', 'canonical_identity', 'legacy_link_unavailable');
    const revision = this.revision;
    if (!this.session || !this.user?.verified) throw new AuthError(401);
    const proof = await this.call(`${this.config.supabaseUrl}/auth/v1/token?grant_type=password`, { email, password });
    if (typeof proof.access_token !== 'string' || !proof.access_token) throw new AuthError(401);
    try {
      this.check(revision);
      const linked = await this.call(`${this.config.supabaseUrl}/functions/v1/firebase-session`, { action: 'link', supabaseAccessToken: proof.access_token }, this.session.idToken);
      this.check(revision);
      await this.saveCredential(revision);
      return linked;
    } finally {
      try { await this.call(`${this.config.supabaseUrl}/auth/v1/logout?scope=local`, {}, proof.access_token); } catch { /* Do not retain the temporary linking session. */ }
    }
  }
}
