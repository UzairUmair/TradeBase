/// <reference types="jest" />
import { needsMembershipRefresh, prepareHistory } from './MyBusinessesScreen';
import { recoverCloudBusiness } from '@/sync/recoveredBusiness';

jest.mock('@/components/brand/SceneArt', () => ({ SceneArt: () => null }));
jest.mock('lucide-react-native', () => ({}));
jest.mock('@/sync/recoveredBusiness', () => ({ recoverCloudBusiness: jest.fn() }));
jest.mock('@/sync/recoveredBillingAction', () => ({ readRecoveredBillingAction: jest.fn() }));
jest.mock('@/services/accountCoordinator', () => ({}));
jest.mock('@/components/ui', () => ({}));
jest.mock('@/stores/appStore', () => ({}));
jest.mock('@/stores/accountSessionStore', () => ({}));
jest.mock('@/cloud/config', () => ({}));
jest.mock('@/theme', () => ({}));
jest.mock('./AccountFrame', () => ({}));
jest.mock('./AccountRetryScreen', () => ({}));
jest.mock('./useAccountAction', () => ({}));

it('only requests missing memberships in online selection phases', () => {
  expect(needsMembershipRefresh('no_businesses', true, 0)).toBe(true);
  expect(needsMembershipRefresh('business_selection', true, 0)).toBe(true);
  expect(needsMembershipRefresh('business_selection', true, 1)).toBe(false);
  expect(needsMembershipRefresh('no_businesses', false, 0)).toBe(false);
  expect(needsMembershipRefresh('opening_business', true, 0)).toBe(false);
});

it('keeps failures separate and reports successful history as view only', async () => {
  jest.mocked(recoverCloudBusiness).mockRejectedValueOnce(new Error('private')).mockResolvedValueOnce(undefined);
  const report = jest.fn();
  await prepareHistory(['a', 'b'], () => true, report);
  expect(report.mock.calls).toEqual([
    ['a', 'restoringCloudHistory'], ['a', 'cloudHistoryUnavailable'],
    ['b', 'restoringCloudHistory'], ['b', 'cloudHistoryReadOnly'],
  ]);
});

it('does not publish stale results or start another recovery after cleanup', async () => {
  let current = true;
  jest.mocked(recoverCloudBusiness).mockClear().mockImplementationOnce(async () => { current = false; });
  const report = jest.fn();
  await prepareHistory(['a', 'b'], () => current, report);
  expect(report.mock.calls).toEqual([['a', 'restoringCloudHistory']]);
  expect(recoverCloudBusiness).toHaveBeenCalledTimes(1);
});
