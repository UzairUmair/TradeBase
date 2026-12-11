import { getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence, createUserWithEmailAndPassword, EmailAuthProvider, getAuth,
  GoogleAuthProvider, onAuthStateChanged, reauthenticateWithCredential, reload,
  sendEmailVerification, sendPasswordResetEmail, setPersistence, signInWithEmailAndPassword,
  signInWithPopup, signOut, updatePassword, updateProfile, applyActionCode,
  verifyPasswordResetCode, confirmPasswordReset, type Auth, type User, type UserCredential,
} from 'firebase/auth';
import type { CloudUser } from './client';
import type { ExternalAuthProvider } from './externalAuth';
import { AuthFlowError, authDiagnostic, type AuthStage } from './authDiagnostics';
import type { FirebaseProviderConfig } from './firebaseProvider';
import type { CredentialStorage } from './storage';

function sdkFailure(error: unknown, stage: AuthStage): AuthFlowError {
  if (error instanceof AuthFlowError) return error;
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  const issues = {
    'auth/invalid-credential': 'invalidCredentials', 'auth/invalid-email': 'invalidCredentials',
    'auth/wrong-password': 'invalidCredentials', 'auth/user-not-found': 'invalidCredentials',
    'auth/user-disabled': 'invalidCredentials', 'auth/email-already-in-use': 'invalidCredentials',
    'auth/network-request-failed': 'networkFailure', 'auth/too-many-requests': 'rateLimited',
    'auth/popup-closed-by-user': 'googleCancelled', 'auth/cancelled-popup-request': 'googleCancelled',
    'auth/popup-blocked': 'popupBlocked', 'auth/unauthorized-domain': 'providerUnavailable',
    'auth/operation-not-allowed': 'providerUnavailable', 'auth/web-storage-unsupported': 'providerUnavailable',
  } as const;
  const known = code as keyof typeof issues;
  return new AuthFlowError(issues[known] ?? 'operationFailed', stage, known in issues ? known : 'sdk_request_failed');
}

class FirebaseWebProvider implements ExternalAuthProvider {
  private auth: Auth;
  private ready: Promise<void>;
  private revision = 0;
  private controllers = new Set<AbortController>();
  private observed: User | null = null;
  private verifiedFirebaseUid: string | null = null;
  private initialized = false;
  private identityOperation: number | null = null;
  private lastIdentityOperation = 0;
  private popupFlight: { revision: number; result: Promise<UserCredential> } | null = null;
  private signedOutListeners = new Set<() => void>();
  constructor(private config: FirebaseProviderConfig) {
    authDiagnostic({ stage: 'firebase_init', state: 'started' });
    const app = getApps().find(app => app.name === 'tradebase-auth') ?? initializeApp({
      apiKey: config.apiKey, projectId: config.projectId, authDomain: config.authDomain, appId: config.appId,
    }, 'tradebase-auth');
    this.auth = getAuth(app);
    // One observer owns SDK session changes. Business authorization only occurs
    // in the coordinator, never as a second effect of this observer.
    onAuthStateChanged(this.auth, user => {
      const previous = this.observed;
      this.observed = user;
      if (previous && previous.uid !== user?.uid) {
        // The SDK publishes the selected account before its sign-in promise
        // resolves. That expected change must not cancel the same operation.
        if (this.identityOperation !== this.revision) ++this.revision;
        this.verifiedFirebaseUid = null;
        this.controllers.forEach(controller => controller.abort());
        this.signedOutListeners.forEach(listener => listener());
      }
    });
    this.ready = setPersistence(this.auth, browserLocalPersistence).then(() => this.auth.authStateReady()).then(() => {
      this.initialized = true;
      authDiagnostic({ stage: 'firebase_init', state: 'succeeded' });
    }).catch(error => { throw sdkFailure(error, 'firebase_init'); });
    void this.ready.catch(() => undefined);
  }
  subscribeSignedOut(listener: () => void) { this.signedOutListeners.add(listener); return () => { this.signedOutListeners.delete(listener); }; }
  private check(revision: number, expectedUid?: string) {
    if (revision !== this.revision || (expectedUid !== undefined && this.auth.currentUser?.uid !== expectedUid)) throw new AuthFlowError('googleCancelled', 'firebase_result', 'operation_cancelled');
  }
  private async stage<T>(stage: AuthStage, work: () => Promise<T>): Promise<T> {
    authDiagnostic({ stage, state: 'started' });
    try { const result = await work(); authDiagnostic({ stage, state: 'succeeded' }); return result; }
    catch (error) { const safe = sdkFailure(error, stage); authDiagnostic({ stage, state: 'failed', code: safe.diagnosticCode, status: safe.status }); throw safe; }
  }
  private async exchange(revision: number): Promise<Record<string, unknown> | null> {
    this.check(revision);
    const user = this.auth.currentUser;
    if (!user) return null;
    await this.stage('firebase_result', () => reload(user)); this.check(revision, user.uid);
    const token = await this.stage('firebase_token', () => user.getIdToken(true)); this.check(revision, user.uid);
    return this.stage('canonical_identity', async () => {
      const controller = new AbortController(); this.controllers.add(controller);
      const timer = setTimeout(() => controller.abort(), 20000);
      try {
        let response: Response;
        try { response = await fetch(`${this.config.supabaseUrl}/functions/v1/firebase-session`, {
          method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal,
          headers: { apikey: this.config.supabaseKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'exchange' }),
        }); } catch { this.check(revision, user.uid); throw new AuthFlowError('networkFailure', 'canonical_identity', 'bridge_unreachable'); }
        this.check(revision, user.uid);
        if (!response.ok) { await response.body?.cancel(); throw new AuthFlowError('accountSetupFailed', 'canonical_identity', 'bridge_rejected', response.status); }
        const data: unknown = await response.json(); this.check(revision, user.uid);
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new AuthFlowError('accountSetupFailed', 'canonical_identity', 'bridge_invalid_response');
        this.verifiedFirebaseUid = user.uid;
        return data as Record<string, unknown>;
      } finally { clearTimeout(timer); this.controllers.delete(controller); }
    });
  }
  async authenticate(email: string, password: string, signup: boolean, fullName?: string, legacy?: { email: string; password: string }) {
    if (legacy) throw new AuthFlowError('providerUnavailable', 'firebase_result', 'use_protected_recovery');
    await this.ready; const revision = ++this.revision;
    this.identityOperation = revision;
    this.lastIdentityOperation = revision;
    let result: UserCredential;
    try { result = await this.stage('firebase_result', () => signup ? createUserWithEmailAndPassword(this.auth, email, password) : signInWithEmailAndPassword(this.auth, email, password)); }
    finally { if (this.identityOperation === revision) this.identityOperation = null; }
    this.check(revision, result.user.uid);
    if (signup) {
      if (fullName) await this.stage('canonical_identity', async () => {
        try { await updateProfile(result.user, { displayName: fullName }); }
        catch { throw new AuthFlowError('accountSetupFailed', 'canonical_identity', 'profile_update_failed'); }
      });
      this.check(revision);
    }
    try { return await this.exchange(revision); }
    catch (error) {
      this.check(revision, result.user.uid);
      const safe = sdkFailure(error, 'canonical_identity');
      throw new AuthFlowError('accountSetupFailed', 'canonical_identity', safe.diagnosticCode, safe.status);
    }
  }
  async restore() { await this.ready; return this.exchange(this.revision); }
  async refresh() { await this.ready; const result = await this.exchange(this.revision); if (!result) throw new AuthFlowError('invalidCredentials', 'firebase_result', 'verified_session_required'); return result; }
  prepareGoogleSignIn() {
    if (this.popupFlight) return;
    if (!this.initialized) throw new AuthFlowError('providerUnavailable', 'firebase_init', 'initialization_pending');
    const revision = ++this.revision;
    this.identityOperation = revision;
    this.lastIdentityOperation = revision;
    const provider = new GoogleAuthProvider(); provider.setCustomParameters({ prompt: 'select_account' });
    const result = this.stage('google_provider', () => signInWithPopup(this.auth, provider));
    this.popupFlight = { revision, result };
    // Cleanup may still be detaching the previous database when a blocked popup
    // rejects. Keep the failure handled until signInWithGoogle consumes it.
    void result.catch(() => undefined);
  }
  async signInWithGoogle() {
    await this.ready;
    this.prepareGoogleSignIn();
    const flight = this.popupFlight!;
    try {
      const result = await flight.result;
      if (this.identityOperation === flight.revision) this.identityOperation = null;
      if (flight.revision !== this.revision && this.lastIdentityOperation === flight.revision && this.auth.currentUser === result.user) {
        // The SDK can complete after an explicit cancellation. Remove that late
        // identity only while no newer sign-in has taken ownership.
        await signOut(this.auth);
      }
      this.check(flight.revision, result.user.uid);
      authDiagnostic({ stage: 'firebase_result', state: 'succeeded' });
      const session = await this.exchange(flight.revision);
      if (!session) throw new AuthFlowError('accountSetupFailed', 'firebase_result', 'verified_session_required');
      return session;
    } finally {
      if (this.popupFlight === flight) this.popupFlight = null;
      if (this.identityOperation === flight.revision) this.identityOperation = null;
    }
  }
  profile(canonical: CloudUser): CloudUser {
    const user = this.auth.currentUser;
    if (!user || user.uid !== this.verifiedFirebaseUid) throw new AuthFlowError('invalidCredentials', 'firebase_result', 'session_required');
    return { ...canonical, email: user.email ?? undefined, fullName: user.displayName ?? undefined,
      providers: user.providerData.map(provider => provider.providerId), emailConfirmedAt: user.emailVerified ? canonical.emailConfirmedAt ?? 'verified' : undefined };
  }
  async signOut() {
    ++this.revision;
    this.identityOperation = null;
    this.popupFlight = null;
    this.verifiedFirebaseUid = null;
    this.controllers.forEach(controller => controller.abort()); this.controllers.clear();
    await this.ready.catch(() => undefined); await signOut(this.auth);
  }
  async updateProfile(name: string) { await this.stage('firebase_result', () => updateProfile(this.requireUser(), { displayName: name })); }
  async changePassword(current: string, next: string) {
    const user = this.requireUser();
    if (!user.email) throw new AuthFlowError('invalidCredentials', 'firebase_result', 'email_required');
    await this.stage('firebase_result', () => reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email!, current)));
    await this.stage('firebase_result', () => updatePassword(user, next));
  }
  async requestPasswordRecovery(email: string) { await this.ready; await this.stage('firebase_result', () => sendPasswordResetEmail(this.auth, email)); }
  async requestSignupConfirmation() { await this.stage('firebase_result', () => sendEmailVerification(this.requireUser())); }
  async checkEmailConfirmation() { return this.refresh(); }
  async completeEmailVerification(proof: string) { await applyActionCode(this.auth, proof); return this.refresh(); }
  async completePasswordRecovery(email: string, proof: string, password: string) {
    await this.ready;
    const checked = await verifyPasswordResetCode(this.auth, proof);
    if (checked.toLowerCase() !== email.trim().toLowerCase()) throw new AuthFlowError('invalidCredentials', 'firebase_result', 'recovery_account_mismatch');
    await confirmPasswordReset(this.auth, proof, password);
  }
  async linkExistingAccount(email: string, password: string) {
    if (this.config.workerBackend) throw new AuthFlowError('providerUnavailable', 'canonical_identity', 'legacy_link_unavailable');
    await this.ready;
    if (!this.requireUser().emailVerified) throw new AuthFlowError('invalidCredentials', 'canonical_identity', 'verified_email_required_for_link');
    // Explicit recovery proves both accounts. The bridge rejects a conflicting
    // established mapping; it never moves ownership based on an email match.
    const token = await this.requireUser().getIdToken();
    let legacyAccess: string | undefined;
    try {
      const proof = await fetch(`${this.config.supabaseUrl}/auth/v1/token?grant_type=password`, {
        method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
        headers: { apikey: this.config.supabaseKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
      });
      if (!proof.ok) { await proof.body?.cancel(); throw new AuthFlowError('invalidCredentials', 'canonical_identity', 'legacy_proof_rejected'); }
      const data = await proof.json();
      if (typeof data.access_token !== 'string') throw new AuthFlowError('accountSetupFailed', 'canonical_identity', 'legacy_proof_invalid');
      legacyAccess = data.access_token;
      const linked = await fetch(`${this.config.supabaseUrl}/functions/v1/firebase-session`, {
        method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
        headers: { apikey: this.config.supabaseKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'link', supabaseAccessToken: legacyAccess }),
      });
      if (!linked.ok) { await linked.body?.cancel(); throw new AuthFlowError('accountSetupFailed', 'canonical_identity', 'legacy_link_rejected', linked.status); }
      return await linked.json() as Record<string, unknown>;
    } finally {
      if (legacyAccess) await fetch(`${this.config.supabaseUrl}/auth/v1/logout?scope=local`, {
        method: 'POST', credentials: 'omit', headers: { apikey: this.config.supabaseKey, Authorization: `Bearer ${legacyAccess}` },
      }).catch(() => undefined);
    }
  }
  private requireUser() { const user = this.auth.currentUser; if (!user) throw new AuthFlowError('invalidCredentials', 'firebase_result', 'session_required'); return user; }
  async beginGoogleSignIn(): Promise<string> { throw new AuthFlowError('providerUnavailable', 'google_provider', 'sdk_popup_required'); }
  async completeGoogleSignIn(): Promise<Record<string, unknown>> { throw new AuthFlowError('providerUnavailable', 'google_provider', 'custom_callback_removed'); }
  validateGoogleUrl(): void { throw new AuthFlowError('providerUnavailable', 'google_provider', 'custom_callback_removed'); }
}

export function createFirebaseProvider(config: FirebaseProviderConfig, _storage: CredentialStorage): ExternalAuthProvider {
  return new FirebaseWebProvider(config);
}
