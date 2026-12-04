import type { CloudConfig } from './config';
import type { CredentialStorage } from './storage';

export type CloudUser = { id: string; email?: string };
export type CloudStatus = { optedIn: boolean; user: CloudUser | null };
type Session = { access: string; refresh: string; expires: number };
type Json = Record<string, unknown>;
export type CloudTransport = (url: string, init?: RequestInit) => Promise<Response>;
function record(value: unknown): Json {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Cloud returned an invalid response.');
  return value as Json;
}
class AuthError extends Error {
  constructor(public status: number) { super(status === 429 ? 'Cloud request rate limited. Try again later.' : 'Cloud request failed. Check your credentials, email confirmation and connection.'); }
}

export class CloudAuthClient {
  private session: Session | null = null;
  private state: CloudStatus = { optedIn: false, user: null };
  private generation = 0;
  private refreshFlight: Promise<void> | null = null;
  private storageQueue: Promise<void> = Promise.resolve();
  private listeners = new Set<() => void>();
  constructor(private config: CloudConfig, private storage: CredentialStorage, private transport: CloudTransport = fetch) {}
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
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch { throw new Error('Could not reach cloud authentication. Check your connection.'); }
    // Never expose server bodies, tokens, request URLs or transport errors in UI/logs.
    if (!response.ok) throw new AuthError(response.status);
    if (response.status === 204) return {};
    try { return await response.json(); } catch { throw new Error('Cloud returned an invalid response.'); }
  }
  private async accept(data: Json, generation: number) {
    this.check(generation);
    data = record(data);
    if (typeof data.access_token !== 'string' || !data.access_token || typeof data.refresh_token !== 'string' || !data.refresh_token || typeof data.expires_in !== 'number' || !Number.isFinite(data.expires_in) || data.expires_in <= 0) throw new Error('Cloud did not return a valid session.');
    const session: Session = { access: data.access_token, refresh: data.refresh_token, expires: Date.now() + data.expires_in * 1000 };
    const user = record(await this.request('/user', 'GET', undefined, session.access));
    this.check(generation);
    if (typeof user.id !== 'string' || !user.id) throw new Error('Cloud user could not be verified.');
    const config = this.requireConfig();
    await this.persist(async () => {
      this.check(generation);
      await this.storage.write(JSON.stringify({ url: config.url, refresh: session.refresh }));
    });
    this.check(generation);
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
    const access = this.session?.access;
    const canRequest = this.config.enabled && this.state.optedIn;
    ++this.generation;
    this.refreshFlight = null;
    this.session = null;
    this.publish(null);
    await this.persist(() => this.storage.clear());
    if (canRequest && access) await this.request('/logout?scope=local', 'POST', undefined, access);
  }
  async createSyntheticBusiness(name: string, currencyCode: string, operationId: string): Promise<string> {
    this.requireConfig();
    if (!name.trim() || name.trim().length > 200 || !/^[A-Z]{3}$/.test(currencyCode) || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operationId)) throw new Error('Enter a test business name and valid currency.');
    const generation = this.generation;
    await this.getUser();
    this.check(generation);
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
