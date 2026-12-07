import { openWithBusyRetry } from './startupRecovery';

test('a briefly held browser file recovers before presenting a startup failure', async () => {
  const open = jest.fn().mockRejectedValueOnce(new Error('createSyncAccessHandle: another open Access Handle')).mockResolvedValue('existing database');
  const wait = jest.fn().mockResolvedValue(undefined);
  await expect(openWithBusyRetry(open, () => true, wait)).resolves.toBe('existing database');
  expect(open).toHaveBeenCalledTimes(2);
  expect(wait).toHaveBeenCalledWith(150);
});

test('a persistent busy file stops after bounded retries and corruption is never retried', async () => {
  const busy = new Error('createSyncAccessHandle: another open Access Handle');
  const open = jest.fn().mockRejectedValue(busy);
  const wait = jest.fn().mockResolvedValue(undefined);
  await expect(openWithBusyRetry(open, () => true, wait)).rejects.toBe(busy);
  expect(open).toHaveBeenCalledTimes(4);
  const corrupt = jest.fn().mockRejectedValue(new Error('malformed database'));
  await expect(openWithBusyRetry(corrupt, () => true, wait)).rejects.toThrow('malformed');
  expect(corrupt).toHaveBeenCalledTimes(1);
});

test('an unmounted startup never reopens the file after a delay', async () => {
  let active = true;
  const open = jest.fn().mockRejectedValue(new Error('createSyncAccessHandle'));
  await expect(openWithBusyRetry(open, () => active, async () => { active = false; })).rejects.toThrow('cancelled');
  expect(open).toHaveBeenCalledTimes(1);
});
