import { createPilotDeviceProof } from '../pilotDeviceProof';

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_: string, value: string) => value,
  getRandomBytesAsync: jest.fn(async () => new Uint8Array(32).fill(7)),
}));
jest.mock('expo-secure-store', () => {
  const keys = new Map<string, string>();
  return { getItemAsync: async (id: string) => keys.get(id) ?? null,
    setItemAsync: async (id: string, key: string) => keys.set(id, key) };
});

it('keeps replacement proof scoped to its generation and reuses it on lost enrollment response', async () => {
  const accountId = '10000000-0000-4000-8000-000000000001';
  const device = { businessId: '20000000-0000-4000-8000-000000000002',
    deviceId: '30000000-0000-4000-8000-000000000003', generation: 2 };
  const request = jest.fn().mockRejectedValueOnce(new Error('lost')).mockResolvedValue({
    schemaVersion: 1, accountId, ...device, generation: '2', bound: true,
  });
  const verify = createPilotDeviceProof({ accountId, projectUrl: 'https://example.invalid' }, request, () => {});
  const { signal } = new AbortController();
  await expect(verify(device, true, signal)).rejects.toThrow('lost');
  await verify(device, true, signal);
  expect(request.mock.calls[1][1]).toEqual(request.mock.calls[0][1]);
  expect(jest.requireMock('expo-crypto').getRandomBytesAsync).toHaveBeenCalledTimes(1);
  for (const generation of [1, 3, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    await expect(verify({ ...device, generation }, false, signal)).rejects.toThrow();
  }
  expect(request).toHaveBeenCalledTimes(2);
});
