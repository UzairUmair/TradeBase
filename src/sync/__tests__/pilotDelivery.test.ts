/// <reference types="jest" />
import type { CloudAuthClient } from '@/cloud/client';
import { createProductionDelivery } from '../productionDelivery';
import { createPilotDelivery } from '../pilotDelivery';
import { SyncFailure, type OutboxCommand } from '../types';

jest.mock('../productionDelivery', () => ({ createProductionDelivery: jest.fn() }));

const account = { userId: 'actor', url: 'https://synthetic.test', revision: 1 };
const device = { businessId: 'business', deviceId: 'device', generation: 1, hasInitialRanges: false,
  initializationOperationId: 'initialize', initialized: false };
const initialize = { businessId: 'business', operationId: 'initialize', commandType: 'business.create' } as OutboxCommand;
const invoice = { ...initialize, operationId: 'invoice', commandType: 'invoice.post' } as OutboxCommand;

function fixture() {
  const signal = new AbortController().signal;
  const assertCurrent = jest.fn();
  const verifyPilot = jest.fn().mockResolvedValue(true);
  const upload = jest.fn().mockResolvedValue({ receipt: true });
  const replenish = jest.fn().mockResolvedValue(undefined);
  const verifyDeviceProof = jest.fn().mockResolvedValue(undefined);
  const preparePilotSession = jest.fn().mockResolvedValue(1);
  (createProductionDelivery as jest.Mock).mockReturnValue({ assertCurrent, verifyPilot, verifyDeviceProof, upload, numberReservations: { replenish } });
  const readDevices = jest.fn().mockResolvedValue([device]);
  const pilot = createPilotDelivery({ auth: { preparePilotSession } as unknown as CloudAuthClient, account, devices: [device], readDevices, assertCurrent });
  return { ...pilot, signal, verifyPilot, verifyDeviceProof, preparePilotSession, upload, replenish, readDevices };
}

test('only the exact initial operation can post before both number ranges exist', async () => {
  const f = fixture();
  await expect(f.delivery.eligibleBusinesses(f.signal)).resolves.toEqual(['business']);
  expect(f.acceptedBusinesses()).toEqual([]);
  await expect(async () => f.delivery.upload(invoice, f.signal)).rejects.toMatchObject({ code: 'authorization' });
  await expect(f.delivery.upload(initialize, f.signal)).resolves.toEqual({ receipt: true });
  expect(f.delivery.pauseBusinessAfterConfirmation?.(initialize)).toBe(true);
  expect(f.replenish).not.toHaveBeenCalled();
  f.readDevices.mockResolvedValueOnce([{ ...device, initialized: true }])
    .mockResolvedValueOnce([{ ...device, initialized: true, hasInitialRanges: true }]);
  await expect(f.delivery.eligibleBusinesses(f.signal)).resolves.toEqual(['business']);
  expect(f.acceptedBusinesses()).toEqual(['business']);
  expect(f.replenish).toHaveBeenCalledWith('business', f.signal);
  await expect(f.delivery.upload(invoice, f.signal)).resolves.toEqual({ receipt: true });
  expect(f.verifyPilot).toHaveBeenCalledTimes(1);
});

test('denied or stale server approval cannot claim, upload or replenish', async () => {
  const f = fixture();
  f.verifyPilot.mockResolvedValueOnce(false);
  await expect(f.delivery.eligibleBusinesses(f.signal)).resolves.toEqual([]);
  f.readDevices.mockResolvedValueOnce([{ ...device, generation: 2, initialized: true }]);
  await expect(f.delivery.eligibleBusinesses(f.signal)).resolves.toEqual([]);
  await expect(async () => f.delivery.upload(initialize, f.signal)).rejects.toMatchObject({ code: 'authorization' });
  expect(f.upload).not.toHaveBeenCalled();
  expect(f.replenish).not.toHaveBeenCalled();
});

test('a new cloud session must prove device possession before reusing pilot eligibility', async () => {
  const f = fixture();
  await expect(f.delivery.eligibleBusinesses(f.signal)).resolves.toEqual(['business']);
  f.preparePilotSession.mockResolvedValue(2);
  f.verifyDeviceProof.mockRejectedValueOnce(new SyncFailure('authorization'));
  await expect(f.delivery.eligibleBusinesses(f.signal)).resolves.toEqual([]);
  expect(f.verifyPilot).toHaveBeenCalledTimes(1);
  f.readDevices.mockResolvedValueOnce([{ ...device, initialized: true, hasInitialRanges: true }]);
  await expect(f.delivery.eligibleBusinesses(f.signal)).resolves.toEqual(['business']);
  expect(f.verifyPilot).toHaveBeenCalledTimes(2);
});

test('a transient grant failure schedules bounded retry without claiming the queue', async () => {
  const f = fixture();
  f.verifyPilot.mockRejectedValueOnce(new SyncFailure('rate_limited', 30_000));
  await expect(f.delivery.eligibleBusinesses(f.signal)).resolves.toEqual([]);
  expect(f.nextRetryDelay()).toBeGreaterThan(29_000);
  await expect(f.delivery.eligibleBusinesses(f.signal)).resolves.toEqual([]);
  expect(f.verifyPilot).toHaveBeenCalledTimes(1);
  f.clearApproval();
  await expect(f.delivery.eligibleBusinesses(f.signal)).resolves.toEqual(['business']);
  expect(f.verifyPilot).toHaveBeenCalledTimes(2);
});
