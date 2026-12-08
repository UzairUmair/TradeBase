/** Storage identity only. The caller must verify the session before attaching it. */
export interface AccountScope {
  readonly projectUrl: string;
  readonly projectNamespace: string;
  readonly userId: string;
  readonly storageKey: string;
  readonly databaseName: string;
  readonly generation: number;
}

export function validatedAccountIdentity(projectUrl: string, userId: string): { projectUrl: string; userId: string } {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
    throw new Error('A valid authenticated account UUID is required.');
  }
  if (!/^https:\/\/[^/\\?#\s]+\/?$/i.test(projectUrl)) throw new Error('A project HTTPS origin is required.');
  let url: URL;
  try { url = new URL(projectUrl); } catch { throw new Error('A valid project URL is required.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('The project must be an HTTPS origin without credentials, paths, or query parameters.');
  }
  return { projectUrl: url.origin, userId: userId.toLowerCase() };
}

export async function createAccountScope(
  projectUrl: string, userId: string, generation: number,
  hash: (text: string) => Promise<string>,
  compactDatabaseName = false,
): Promise<AccountScope> {
  const identity = validatedAccountIdentity(projectUrl, userId);
  const projectNamespace = await hash(identity.projectUrl);
  if (!/^[a-f0-9]{64}$/.test(projectNamespace)) throw new Error('Invalid project namespace digest.');
  const storageKey = `${projectNamespace}-${identity.userId}`;
  // Expo SQLite's web VFS advertises mxPathname=64. Keep the filename within
  // that bound while retaining the full project + account identity entropy.
  const digest = await hash(`${projectNamespace}:${identity.userId}`);
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error('Invalid account database digest.');
  // A 40-character base-36 digest keeps >200 bits of identity entropy while
  // leaving room for SQLite's journal/WAL suffixes under the web VFS's 64-byte cap.
  // Native keeps its existing filename so previously saved work remains reachable.
  const databaseName = compactDatabaseName ? BigInt(`0x${digest}`).toString(36).slice(0, 40) : `tradebase-account-${storageKey}.db`;
  return Object.freeze({ ...identity, projectNamespace, storageKey, databaseName, generation });
}

export class AccountScopeError extends Error {
  constructor() { super('The account workspace is locked or changed. Verify the account and try again.'); this.name = 'AccountScopeError'; }
}

/** The legacy fallback is exclusively for existing isolated regression adapters. */
export function permitsLegacyTestDatabase(environment: string | undefined): boolean { return environment === 'test'; }

/** Pure queue manager: production policy is also tested with injected real SQLite adapters. */
export class AccountDatabaseManager<DB extends { closeAsync(): Promise<void> }> {
  private scope: AccountScope | null = null;
  private generation = 0;
  private database: DB | null = null;
  private writeTail: Promise<void> = Promise.resolve();
  private explicitlyScoped = false;

  constructor(private readonly adapter: {
    open(name: string, scope?: AccountScope): Promise<DB>;
    hash(text: string): Promise<string>;
    allowLegacyTestDatabase: boolean;
    compactDatabaseName?: boolean;
  }) {}

  getAccountScope(): AccountScope | null { return this.scope; }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.writeTail.then(work);
    this.writeTail = result.then(() => undefined, () => undefined);
    return result;
  }

  private assertGeneration(generation: number): void {
    if (generation !== this.generation) throw new AccountScopeError();
  }

  openAccountDatabase(projectUrl: string, userId: string): Promise<AccountScope> {
    // Validate synchronously before changing the currently attached account.
    const identity = validatedAccountIdentity(projectUrl, userId);
    if (this.scope?.projectUrl === identity.projectUrl && this.scope.userId === identity.userId) return Promise.resolve(this.scope);
    const generation = ++this.generation;
    this.explicitlyScoped = true;
    this.scope = null;
    return this.enqueue(async () => {
      await this.closePrevious();
      this.assertGeneration(generation);
      const scope = await createAccountScope(identity.projectUrl, identity.userId, generation, this.adapter.hash, this.adapter.compactDatabaseName);
      this.assertGeneration(generation);
      const db = await this.adapter.open(scope.databaseName, scope);
      if (generation !== this.generation) { await db.closeAsync(); throw new AccountScopeError(); }
      this.database = db;
      this.scope = scope;
      return scope;
    });
  }

  detachAccountDatabase(): Promise<void> {
    ++this.generation;
    this.explicitlyScoped = true;
    this.scope = null;
    return this.enqueue(() => this.closePrevious());
  }

  private async closePrevious(): Promise<void> {
    const previous = this.database;
    this.database = null;
    if (previous) await previous.closeAsync();
  }

  private async connection(generation: number): Promise<DB> {
    this.assertGeneration(generation);
    if (this.scope && this.database) return this.database;
    if (!this.explicitlyScoped && this.adapter.allowLegacyTestDatabase) {
      if (!this.database) this.database = await this.adapter.open('tradebase.db');
      this.assertGeneration(generation);
      return this.database;
    }
    throw new AccountScopeError();
  }

  getDatabase(): Promise<DB> {
    const generation = this.generation;
    const authorized = Boolean(this.scope) || (!this.explicitlyScoped && this.adapter.allowLegacyTestDatabase);
    return this.enqueue(async () => {
      if (!authorized) throw new AccountScopeError();
      const db = await this.connection(generation);
      this.assertGeneration(generation);
      return db;
    });
  }

  withQueuedConnection<T>(work: (db: DB) => Promise<T>): Promise<T> {
    const generation = this.generation;
    // Calls scheduled while locked must never inherit an attachment made later.
    const authorized = Boolean(this.scope) || (!this.explicitlyScoped && this.adapter.allowLegacyTestDatabase);
    return this.enqueue(async () => {
      if (!authorized) throw new AccountScopeError();
      const db = await this.connection(generation);
      this.assertGeneration(generation);
      const result = await work(db);
      this.assertGeneration(generation);
      return result;
    });
  }
}
