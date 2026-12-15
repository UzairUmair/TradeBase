import type { CloudBusiness, CloudUser } from '@/cloud/client';

export const OFFLINE_ACCESS_MS = 7 * 24 * 60 * 60 * 1000;
export interface OfflineAuthorization {
  version: 1;
  project: string;
  user: CloudUser;
  verifiedAt: number;
  lastUsedAt: number;
  businesses: CloudBusiness[];
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only OS-protected native storage may supply this record. Never accept a UI account ID. */
export function validateOfflineAuthorization(value: unknown, project: string, now: number): OfflineAuthorization {
  const record = value as OfflineAuthorization;
  if (!record || record.version !== 1 || record.project !== project || !record.user || !uuid.test(record.user.id) ||
    !Number.isSafeInteger(record.verifiedAt) || !Number.isSafeInteger(record.lastUsedAt) ||
    record.verifiedAt > now || record.lastUsedAt > now || record.lastUsedAt < record.verifiedAt ||
    now - record.verifiedAt >= OFFLINE_ACCESS_MS || !Array.isArray(record.businesses) || record.businesses.length > 1000) {
    throw new Error('Online account verification is required.');
  }
  const ids = new Set<string>();
  for (const business of record.businesses) {
    if (!business || !uuid.test(business.id) || ids.has(business.id) || !uuid.test(business.ownerUserId) ||
      typeof business.name !== 'string' || !business.name.trim() || business.name.length > 200 ||
      !/^[A-Z]{3}$/.test(business.currencyCode) || !['owner', 'admin', 'member'].includes(business.role) ||
      (business.archivedAt !== null && (typeof business.archivedAt !== 'string' || !Number.isFinite(Date.parse(business.archivedAt)))) ||
      !Number.isSafeInteger(business.version)) throw new Error('Online account verification is required.');
    ids.add(business.id);
  }
  return { ...record, user: { ...record.user }, businesses: record.businesses.map(business => ({ ...business })) };
}
