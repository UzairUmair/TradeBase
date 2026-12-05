/// <reference types="jest" />
import { BusinessCreationService, businessOperationKey, type BusinessCreation, type BusinessCreationStorage } from './businessCreation';
import type { CloudAccountScope } from './client';

const id = '12345678-1234-4234-8234-123456789abc';
const nextId = '22345678-1234-4234-8234-123456789abc';
function fixture() {
  const records = new Map<string, BusinessCreation>();
  let actor: CloudAccountScope | null = { url: 'https://test.supabase.co', userId: 'actor-a', revision: 1 };
  const storage: BusinessCreationStorage = {
    read: async scope => records.get(businessOperationKey(scope)) ?? null,
    update: async (scope, change) => { const key = businessOperationKey(scope); const next = change(records.get(key) ?? null); records.set(key, structuredClone(next)); return next; },
  };
  const auth = {
    captureAccount: () => { if (!actor) throw new Error('Sign in'); return { ...actor }; },
    assertAccount: (scope: CloudAccountScope) => { if (JSON.stringify(actor) !== JSON.stringify(scope)) throw new Error('Cloud account changed'); },
    createSyntheticBusiness: jest.fn(async () => id),
  };
  const newId = jest.fn(() => id);
  const restart = () => new BusinessCreationService(auth, storage, newId);
  return { auth, records, storage, newId, restart, service: restart(), setActor: (next: CloudAccountScope | null) => { actor = next; } };
}

test('restart after a lost response retries the same durable ID and payload then restores confirmed result without HTTP', async () => {
  const f = fixture();
  f.auth.createSyntheticBusiness.mockRejectedValueOnce(new Error('response lost'));
  await expect(f.service.create('Synthetic', 'PKR')).rejects.toThrow('response lost');
  expect([...f.records.values()][0]).toMatchObject({ status: 'pending', operationId: id, name: 'Synthetic' });
  const result = await f.restart().create('Synthetic', 'PKR');
  expect(result).toMatchObject({ status: 'confirmed', businessId: id });
  expect(f.auth.createSyntheticBusiness.mock.calls).toEqual([['Synthetic', 'PKR', id, 'actor-a'], ['Synthetic', 'PKR', id, 'actor-a']]);
  await f.restart().create('Synthetic', 'PKR');
  expect(f.auth.createSyntheticBusiness).toHaveBeenCalledTimes(2);
  expect(f.newId).toHaveBeenCalledTimes(1);
});

test('duplicate attempts serialize and reuse confirmation; payload changes require explicit new operation after resolution', async () => {
  const f = fixture();
  await Promise.all([f.service.create('Synthetic', 'PKR'), f.service.create('Synthetic', 'PKR')]);
  expect(f.auth.createSyntheticBusiness).toHaveBeenCalledTimes(1);
  await expect(f.service.create('Changed', 'USD')).rejects.toThrow('explicit new');
  f.newId.mockReturnValue(nextId);
  expect(await f.service.create('Changed', 'USD', true)).toMatchObject({ operationId: nextId });
});

test('uncertain operation cannot be overwritten even by explicit new creation', async () => {
  const f = fixture();
  f.auth.createSyntheticBusiness.mockRejectedValueOnce(new Error('offline'));
  await expect(f.service.create('Synthetic', 'PKR')).rejects.toThrow();
  await expect(f.restart().create('Changed', 'USD', true)).rejects.toThrow('Resolve');
  expect([...f.records.values()][0]).toMatchObject({ name: 'Synthetic', currency: 'PKR', operationId: id });
  expect(f.newId).toHaveBeenCalledTimes(1);
});

test('account and project isolation prevent recovering another actor’s pending payload', async () => {
  const f = fixture();
  await f.service.create('Synthetic', 'PKR');
  for (const actor of [{ url: 'https://test.supabase.co', userId: 'actor-b', revision: 2 }, { url: 'https://other.supabase.co', userId: 'actor-a', revision: 3 }]) {
    f.setActor(actor);
    expect(await f.restart().load()).toBeNull();
  }
  expect(f.auth.createSyntheticBusiness).toHaveBeenCalledTimes(1);
});

test('logout during HTTP cannot save success for a different account; original operation remains pending for retry', async () => {
  const f = fixture();
  let resolve!: (value: string) => void;
  const started = new Promise<void>(done => {
    f.auth.createSyntheticBusiness.mockImplementationOnce(() => { done(); return new Promise<string>(finish => { resolve = finish; }); });
  });
  const pending = f.service.create('Synthetic', 'PKR');
  const rejected = expect(pending).rejects.toThrow('account changed');
  await started;
  f.setActor(null); resolve(id);
  await rejected;
  expect([...f.records.values()][0].status).toBe('pending');
  f.setActor({ url: 'https://test.supabase.co', userId: 'actor-a', revision: 3 });
  expect((await f.restart().create('Synthetic', 'PKR')).operationId).toBe(id);
});

test('persistence failure prevents HTTP and does not silently use memory', async () => {
  const f = fixture();
  f.storage.update = async () => { throw new Error('disk unavailable'); };
  await expect(f.service.create('Synthetic', 'PKR')).rejects.toThrow('disk unavailable');
  expect(f.auth.createSyntheticBusiness).not.toHaveBeenCalled();
});
