import { OFFLINE_ACCESS_MS, validateOfflineAuthorization } from './offlineAccountPolicy';

const now = 1800000000000;
const project = 'https://example.supabase.co';
const fixture = () => ({ version: 1, project, user: { id: '11111111-1111-4111-8111-111111111111' }, verifiedAt: now - 1000, lastUsedAt: now - 500, businesses: [{ id: '22222222-2222-4222-8222-222222222222', ownerUserId: '11111111-1111-4111-8111-111111111111', name: 'Fashion Store', currencyCode: 'PKR', role: 'owner', archivedAt: null, version: 1 }] });

describe('bounded native offline authorization', () => {
  it('accepts an independently verified unexpired record and copies business metadata', () => {
    const saved = fixture();
    const accepted = validateOfflineAuthorization(saved, project, now);
    expect(accepted.businesses[0].name).toBe('Fashion Store');
    expect(accepted.businesses[0]).not.toBe(saved.businesses[0]);
  });
  it.each([
    ['different project', () => ({ ...fixture(), project: 'https://foreign.supabase.co' })],
    ['expired verification', () => ({ ...fixture(), verifiedAt: now - OFFLINE_ACCESS_MS })],
    ['clock rollback', () => ({ ...fixture(), lastUsedAt: now + 1 })],
    ['future verification', () => ({ ...fixture(), verifiedAt: now + 1 })],
    ['unverified account identifier', () => ({ ...fixture(), user: { id: 'forged' } })],
    ['invalid archived timestamp', () => { const saved = fixture(); return { ...saved, businesses: [{ ...saved.businesses[0], archivedAt: 'invalid' }] }; }],
    ['duplicate business', () => { const saved = fixture(); return { ...saved, businesses: [...saved.businesses, ...saved.businesses] }; }],
  ])('rejects %s', (_name, value) => {
    expect(() => validateOfflineAuthorization(value(), project, now)).toThrow('Online account verification is required.');
  });
});
