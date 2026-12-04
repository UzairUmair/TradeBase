import { getActiveBusinessId, listBusinesses, type StoredBusiness } from './businessService';

export interface LocalBootstrap {
  businesses: StoredBusiness[];
  activeBusinessId: string | null;
}

/** Read-only startup state. It never creates demo transactions or fictional businesses. */
export async function loadLocalBootstrap(): Promise<LocalBootstrap> {
  const businesses = await listBusinesses();
  const requested = await getActiveBusinessId();
  const activeBusinessId = requested && businesses.some((business) => business.id === requested)
    ? requested
    : businesses[0]?.id ?? null;
  return { businesses, activeBusinessId };
}
