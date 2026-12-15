import type { CloudAccountScope, CloudAuthClient } from './client';
import { MAX_BUSINESS_LOGO_BYTES, validateOptimizedBusinessLogo } from '@/services/businessLogoPolicy';
import { encodeBase64 } from '@/services/businessLogoBase64';

export type BusinessCreation = {
  version: 1; url: string; userId: string; operationId: string;
  name: string; currency: string; createdAt: string;
  status: 'pending' | 'confirmed'; businessId?: string;
  logoBase64?: string;
};
export interface BusinessCreationStorage {
  read(scope: CloudAccountScope): Promise<BusinessCreation | null>;
  update(scope: CloudAccountScope, change: (previous: BusinessCreation | null) => BusinessCreation): Promise<BusinessCreation>;
}
export const businessOperationKey = (scope: Pick<CloudAccountScope, 'url' | 'userId'>, backend?: string) =>
  `cloud_business_creation.v1:${JSON.stringify(backend ? [scope.url, scope.userId, backend] : [scope.url, scope.userId])}`;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function validateBusinessCreation(value: unknown, scope: CloudAccountScope): BusinessCreation {
  const v = value as BusinessCreation;
  if (!v || v.version !== 1 || v.url !== scope.url || v.userId !== scope.userId || !uuid.test(v.operationId) || typeof v.name !== 'string' || !v.name.trim() || v.name.length > 200 || !/^[A-Z]{3}$/.test(v.currency) || typeof v.createdAt !== 'string' || !Number.isFinite(Date.parse(v.createdAt)) || !['pending', 'confirmed'].includes(v.status) || (v.status === 'confirmed' && (typeof v.businessId !== 'string' || !/^[0-9a-f-]{36}$/i.test(v.businessId)))) throw new Error('Saved cloud business operation is invalid. Resolve it before creating another.');
  if (v.logoBase64 !== undefined && (typeof v.logoBase64 !== 'string' || !v.logoBase64 || v.logoBase64.length > Math.ceil(MAX_BUSINESS_LOGO_BYTES / 3) * 4)) throw new Error('Saved business logo is invalid.');
  // Copy only known non-secret fields, even when reading a malformed local record.
  return { version: 1, url: v.url, userId: v.userId, operationId: v.operationId, name: v.name, currency: v.currency, createdAt: v.createdAt, status: v.status,
    ...(v.status === 'confirmed' ? { businessId: v.businessId } : {}), ...(v.logoBase64 ? { logoBase64: v.logoBase64 } : {}) };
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
  create(name: string, currency: string, explicitlyStartNew = false, logoBytes?: Uint8Array): Promise<BusinessCreation> {
    const scope = this.auth.captureAccount();
    // Snapshot optional branding before writing the durable intent.
    const logoBase64 = logoBytes ? encodeBase64(validateLogo(logoBytes)) : undefined;
    const work = this.tail.then(() => this.perform(scope, name.trim(), currency.trim().toUpperCase(), explicitlyStartNew, logoBase64));
    this.tail = work.catch(() => undefined);
    return work;
  }
  private async perform(scope: CloudAccountScope, name: string, currency: string, startNew: boolean, logoBase64?: string): Promise<BusinessCreation> {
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
      return validateBusinessCreation({ version: 1, url: scope.url, userId: scope.userId, operationId: this.newId(), name, currency, createdAt: new Date().toISOString(), status: 'pending', logoBase64 }, scope);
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

function validateLogo(bytes: Uint8Array): Uint8Array {
  validateOptimizedBusinessLogo(bytes);
  return bytes;
}

export function originalBusinessLogo(operation: BusinessCreation): Uint8Array | undefined {
  return operation.logoBase64 ? validateLogo(Uint8Array.from(atob(operation.logoBase64), character => character.charCodeAt(0))) : undefined;
}
