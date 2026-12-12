import { getAccountScope, inWriteTransaction, type DatabaseTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { DomainError } from '@/domain/errors';
import { SyncFailure, type SyncScope } from './types';

export type ReservedDocumentKind = 'invoice' | 'purchase';
export type NumberReservationRpc = 'sync_document_numbering_status_v1' | 'reserve_sync_document_numbers_v1';
type Request = (rpc: NumberReservationRpc, args: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>;
type Device = { device_id: string; generation: number };
const kinds = ['invoice', 'purchase'] as const;
const lowWatermark = 15;
const batch = 64;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SyncFailure('integrity');
  return value as Record<string, unknown>;
}

function positiveDecimal(value: unknown): number {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,15}$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new SyncFailure('integrity');
  }
  return Number(value);
}

async function activeDevice(tx: DatabaseTransaction, scope: SyncScope, businessId: string): Promise<Device> {
  const found = await tx.getFirstAsync<Device>(
    `SELECT d.device_id,d.generation FROM sync_device_authority d
      WHERE d.business_id=? AND d.account_id=? AND d.project_url=? AND d.state='active'
        AND NOT EXISTS(SELECT 1 FROM sync_business_state g WHERE g.business_id=d.business_id)`,
    businessId, scope.accountId, scope.projectUrl,
  );
  if (!found || !uuid.test(found.device_id) || !Number.isSafeInteger(found.generation) || found.generation < 1) {
    throw new SyncFailure('authorization');
  }
  return found;
}

export function createDocumentNumberReservations(scope: SyncScope, request: Request) {
  const opened = getAccountScope();
  function check(signal?: AbortSignal) {
    if (signal?.aborted) throw new SyncFailure('network');
    const current = getAccountScope();
    if (!opened || !current || current.generation !== opened.generation ||
      current.userId !== scope.accountId || current.projectUrl !== scope.projectUrl) throw new SyncFailure('authorization');
  }
  return {
    /** Called only by approved enrollment. Historical businesses require reconciliation. */
    async beginCutover(businessId: string, signal = new AbortController().signal): Promise<void> {
      check(signal);
      await inWriteTransaction(async tx => {
        check(signal);
        await activeDevice(tx, scope, businessId);
        if (await tx.getFirstAsync('SELECT 1 FROM sync_document_number_authority WHERE business_id=? AND account_id=? AND project_url=?',
          businessId, scope.accountId, scope.projectUrl)) return;
        const historical = await tx.getFirstAsync(
          `SELECT 1 FROM invoices WHERE business_id=?
            UNION ALL SELECT 1 FROM purchases WHERE business_id=?
            UNION ALL SELECT 1 FROM operations WHERE business_id=? AND operation_type IN ('invoice.post','purchase.post')
            LIMIT 1`, businessId, businessId, businessId,
        );
        const sequences = await tx.getAllAsync<{ document_type: string; next_number: number; prefix: string; width: number }>(
          "SELECT document_type,next_number,prefix,width FROM document_sequences WHERE business_id=? AND document_type IN ('invoice','purchase')", businessId,
        );
        if (historical || sequences.length !== 2 || sequences.some(row => row.next_number !== 1 || row.width !== 6 ||
          !/^[A-Z0-9-]{1,12}$/.test(row.prefix))) {
          throw new DomainError('DOCUMENT_NUMBER_AUTHORITY_REQUIRED', 'Existing document numbers and preferences must be verified before enabling cloud numbering.');
        }
        await tx.runAsync('INSERT INTO sync_document_number_authority(business_id,account_id,project_url) VALUES(?,?,?)',
          businessId, scope.accountId, scope.projectUrl);
      });
    },
    /** Called by the existing sync pump for accepted businesses. Returns without
     * an RPC when both ranges have enough numbers or enrollment is absent. */
    async replenish(businessId: string, signal: AbortSignal): Promise<void> {
      check(signal);
      const approval = await inWriteTransaction(async tx => {
        check(signal);
        const mode = await tx.getFirstAsync<{ verified: number }>('SELECT verified FROM sync_document_number_authority WHERE business_id=? AND account_id=? AND project_url=?',
          businessId, scope.accountId, scope.projectUrl);
        if (!mode) return null;
        return { verified: mode.verified === 1, device: await activeDevice(tx, scope, businessId) };
      });
      if (!approval) return;
      if (!approval.verified) {
        const { device } = approval;
        const status = object(await request('sync_document_numbering_status_v1', {
          business_id: businessId, device_id: device.device_id, device_generation: device.generation,
        }, signal));
        if (status.schemaVersion !== 1 || status.businessId !== businessId || status.deviceId !== device.device_id ||
          status.generation !== String(device.generation) || typeof status.enabled !== 'boolean') throw new SyncFailure('integrity');
        if (!status.enabled) throw new SyncFailure('authorization');
        await inWriteTransaction(async tx => {
          check(signal);
          const current = await activeDevice(tx, scope, businessId);
          if (current.device_id !== device.device_id || current.generation !== device.generation) throw new SyncFailure('authorization');
          await tx.runAsync('UPDATE sync_document_number_authority SET verified=1 WHERE business_id=? AND account_id=? AND project_url=?',
            businessId, scope.accountId, scope.projectUrl);
        });
      }
      for (const kind of kinds) {
        const pending = await inWriteTransaction(async tx => {
          check(signal);
          if (!await tx.getFirstAsync('SELECT 1 FROM sync_document_number_authority WHERE verified=1 AND business_id=? AND account_id=? AND project_url=?',
            businessId, scope.accountId, scope.projectUrl)) return null;
          const device = await activeDevice(tx, scope, businessId);
          const available = await tx.getFirstAsync<{ remaining: number }>(
            `SELECT coalesce(sum(next_unreserved-next_number),0) AS remaining FROM sync_document_number_reservations
              WHERE business_id=? AND document_type=? AND device_id=? AND device_generation=?`,
            businessId, kind, device.device_id, device.generation,
          );
          if (available && available.remaining > lowWatermark) return null;
          const prior = await tx.getFirstAsync<{ reservation_id: string; batch_size: number }>(
            `SELECT reservation_id,batch_size FROM sync_document_number_reservations
              WHERE business_id=? AND document_type=? AND device_id=? AND device_generation=? AND first_number IS NULL`,
            businessId, kind, device.device_id, device.generation,
          );
          if (prior) return { device, id: prior.reservation_id, size: prior.batch_size };
          const id = newUuid();
          await tx.runAsync(
            `INSERT INTO sync_document_number_reservations(business_id,reservation_id,document_type,device_id,device_generation,batch_size)
              VALUES(?,?,?,?,?,?)`, businessId, id, kind, device.device_id, device.generation, batch,
          );
          return { device, id, size: batch };
        });
        if (!pending) continue;
        const { device, id, size } = pending;
        const response = object(await request('reserve_sync_document_numbers_v1', {
          business_id: businessId, device_id: device.device_id, device_generation: device.generation,
          request_id: id, document_type: kind, batch_size: size,
        }, signal));
        check(signal);
        const first = positiveDecimal(response.firstNumber);
        const end = positiveDecimal(response.nextUnreserved);
        const prefix = response.prefix;
        if (response.schemaVersion !== 1 || response.businessId !== businessId || response.deviceId !== device.device_id ||
          response.generation !== String(device.generation) || response.reservationId !== id || response.documentType !== kind ||
          response.width !== 6 || typeof prefix !== 'string' || !/^[A-Z0-9-]{1,12}$/.test(prefix) || end - first !== size) {
          throw new SyncFailure('integrity');
        }
        await inWriteTransaction(async tx => {
          check(signal);
          const current = await activeDevice(tx, scope, businessId);
          if (current.device_id !== device.device_id || current.generation !== device.generation) throw new SyncFailure('authorization');
          if (await tx.getFirstAsync(
            `SELECT 1 FROM sync_document_number_reservations
              WHERE business_id=? AND reservation_id<>? AND first_number<? AND next_unreserved>?`, businessId, id, end, first,
          )) throw new SyncFailure('integrity');
          const previous = await tx.getFirstAsync(
            `SELECT 1 FROM sync_document_number_reservations
              WHERE business_id=? AND document_type=? AND first_number IS NOT NULL`, businessId, kind,
          );
          if (!previous && !await tx.getFirstAsync(
            `SELECT 1 FROM document_sequences WHERE business_id=? AND document_type=? AND prefix=? AND width=6`,
            businessId, kind, prefix,
          )) throw new SyncFailure('integrity');
          const result = await tx.runAsync(
            `UPDATE sync_document_number_reservations SET prefix=?,first_number=?,next_unreserved=?,next_number=?
              WHERE business_id=? AND reservation_id=? AND first_number IS NULL`, prefix, first, end, first, businessId, id,
          );
          if (result.changes !== 1 && !await tx.getFirstAsync(
            `SELECT 1 FROM sync_document_number_reservations
              WHERE business_id=? AND reservation_id=? AND prefix=? AND first_number=? AND next_unreserved=?`,
            businessId, id, prefix, first, end,
          )) throw new SyncFailure('integrity');
        });
      }
    },
  };
}
