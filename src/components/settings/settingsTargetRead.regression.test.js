import { beforeEach, expect, jest, test } from '@jest/globals';
import { useSettingsTargetRead as renderRead } from './useSettingsTargetRead';

let mockSnapshot;
let mockGeneration;
let mockCleanup;
let mockEffect;
jest.mock('react', () => ({
  useState: () => [mockSnapshot, value => { mockSnapshot = value; }],
  useRef: () => mockGeneration,
  useCallback: fn => fn,
  useEffect: fn => { mockEffect = fn; },
}));

beforeEach(() => {
  mockSnapshot = undefined;
  mockGeneration = { current: 0 };
  mockCleanup = undefined;
});

function switchTarget(key, load) {
  const read = renderRead(key, load);
  mockCleanup?.();
  mockCleanup = mockEffect();
  return read;
}

test('missing target skips the read and cannot report empty success', () => {
  const load = jest.fn();
  expect(switchTarget(null, load).result.status).toBe('invalid');
  expect(load).not.toHaveBeenCalled();
});

test('a failed read remains distinct from a successful empty retry', async () => {
  const load = jest.fn().mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce([]);
  const read = switchTarget('customer', load);
  expect(read.result.status).toBe('loading');
  await Promise.resolve();
  await Promise.resolve();
  expect(mockSnapshot.result).toEqual({ status: 'failed', message: 'Unavailable' });
  const retry = read.reload();
  expect(mockSnapshot.result.status).toBe('loading');
  await retry;
  expect(mockSnapshot.result).toEqual({ status: 'ready', data: [] });
});

test('changing target hides prior data immediately and ignores late reloads', async () => {
  let resolve;
  const load = jest.fn().mockResolvedValueOnce(['old']).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const first = switchTarget('invoice', load);
  await Promise.resolve();
  await Promise.resolve();
  expect(renderRead('purchase', load).result.status).toBe('loading');
  const late = first.reload();
  switchTarget('purchase', async () => ['new']);
  resolve([]);
  expect(await late).toBe(false);
  expect(mockSnapshot.result.data).toEqual(['new']);
});
