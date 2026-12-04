import type { CloudAccountScope, CloudAuthClient } from './client';

export type BusinessCreation = {
  version: 1; url: string; userId: string; operationId: string;
  name: string; currency: string; createdAt: string;
  status: 'pending' | 'confirmed'; businessId?: string;
};
export interface BusinessCreationStorage {
  read(scope: CloudAccountScope): Promise<BusinessCreation | null>;
  update(scope: CloudAccountScope, change: (previous: BusinessCreation | null) => BusinessCreation): Promise<BusinessCreation>;
}
export const businessOperationKey = (scope: Pick<CloudAccountScope, 'url' | 'userId'>) => `cloud_business_creation.v1:${JSON.stringify([scope.url, scope.userId])}`;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function validateBusinessCreation(value: unknown, scope: CloudAccountScope): BusinessCreation {
  const v = value as BusinessCreation;
  if (!v || v.version !== 1 || v.url !== scope.url || v.userId !== scope.userId || !uuid.test(v.operationId) || typeof v.name !== 'string' || !v.name.trim() || v.name.length > 200 || !/^[A-Z]{3}$/.test(v.currency) || typeof v.createdAt !== 'string' || !Number.isFinite(Date.parse(v.createdAt)) || !['pending', 'confirmed'].includes(v.status) || (v.status === 'confirmed' && (typeof v.businessId !== 'string' || !/^[0-9a-f-]{36}$/i.test(v.businessId)))) throw new Error('Saved cloud business operation is invalid. Resolve it before creating another.');
  // Copy only known non-secret fields, even when reading a malformed local record.
  return { version: 1, url: v.url, userId: v.userId, operationId: v.operationId, name: v.name, currency: v.currency, createdAt: v.createdAt, status: v.status, ...(v.status === 'confirmed' ? { businessId: v.businessId } : {}) };
}

export class BusinessCreationService {
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private auth: Pick<CloudAuthClient, 'captureAccount' | 'assertAccount' | 'createSyntheticBusiness'>, private storage: BusinessCreationStorage, private newId: () => string) {}
  async load(): Promise<BusinessCreation | null> {
    const scope = this.auth.captureAccount();
    const saved = await this.storage.read(scope);
    this.auth.assertAccount(scope);
    return saved ? validateBusinessCreation(saved, scope) : null;
  }
  create(name: string, currency: string, explicitlyStartNew = false): Promise<BusinessCreation> {
    const scope = this.auth.captureAccount();
    const work = this.tail.then(() => this.perform(scope, name.trim(), currency.trim().toUpperCase(), explicitlyStartNew));
    this.tail = work.catch(() => undefined);
    return work;
  }
  private async perform(scope: CloudAccountScope, name: string, currency: string, startNew: boolean): Promise<BusinessCreation> {
    this.auth.assertAccount(scope);
    if (!name || name.length > 200 || !/^[A-Z]{3}$/.test(currency)) throw new Error('Enter a test business name and valid currency.');
    // Commit the immutable payload BEFORE HTTP. A lost response keeps this ID for retry.
    const operation = await this.storage.update(scope, (saved) => {
      this.auth.assertAccount(scope);
      const previous = saved ? validateBusinessCreation(saved, scope) : null;
      if (previous && (!startNew || previous.status === 'pending')) {
        if (startNew || previous.name !== name || previous.currency !== currency) throw new Error('Resolve the saved operation first. New details require an explicit new operation after confirmation.');
        return previous;
      }
      return validateBusinessCreation({ version: 1, url: scope.url, userId: scope.userId, operationId: this.newId(), name, currency, createdAt: new Date().toISOString(), status: 'pending' }, scope);
    });
    this.auth.assertAccount(scope);
    if (operation.status === 'confirmed') return operation;
    const businessId = await this.auth.createSyntheticBusiness(operation.name, operation.currency, operation.operationId, scope.userId);
    this.auth.assertAccount(scope);
    return this.storage.update(scope, (saved) => {
      this.auth.assertAccount(scope);
      if (!saved || saved.operationId !== operation.operationId) throw new Error('Saved operation changed. Resolve it before continuing.');
      return validateBusinessCreation({ ...operation, status: 'confirmed', businessId }, scope);
    });
  }
}
