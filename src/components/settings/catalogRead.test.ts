import { expect, it, jest } from '@jest/globals';
import { readCatalog } from './catalogRead';

it('distinguishes a failed read from an empty catalog', async () => {
  const refresh = jest.fn<() => Promise<void>>();
  await expect(readCatalog(async () => { throw new Error('read failed'); }, refresh)).rejects.toThrow('read failed');
  expect(refresh).not.toHaveBeenCalled();
  await expect(readCatalog(async () => [])).resolves.toEqual([]);
});

it('withholds post-save records until refresh succeeds and retries with fresh data', async () => {
  const refresh = jest.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('refresh failed')).mockResolvedValueOnce(undefined);
  await expect(readCatalog(async () => ['first'], refresh)).rejects.toThrow('refresh failed');
  await expect(readCatalog(async () => ['latest'], refresh)).resolves.toEqual(['latest']);
  expect(refresh).toHaveBeenCalledTimes(2);
});
