import type { DatabaseTransaction } from '@/database/client';
import { DomainError } from '@/domain/errors';
import type { ReservedDocumentKind } from '@/sync/documentNumberReservations';

/** The operation has already begun in the caller's financial transaction. */
export async function issueDocumentNumber(tx: DatabaseTransaction, businessId: string, kind: ReservedDocumentKind, operationId: string): Promise<string> {
  if (!await tx.getFirstAsync('SELECT 1 FROM sync_document_number_authority WHERE business_id=?', businessId)) {
    return nextDocumentNumber(tx, businessId, kind);
  }
  const reservation = await tx.getFirstAsync<{
    reservation_id: string; prefix: string; next_number: number; device_id: string; device_generation: number;
  }>(`SELECT r.reservation_id,r.prefix,r.next_number,r.device_id,r.device_generation
      FROM sync_document_number_reservations r
      JOIN sync_document_number_authority a ON a.business_id=r.business_id
      JOIN sync_device_authority d ON d.business_id=a.business_id AND d.account_id=a.account_id AND d.project_url=a.project_url
      WHERE r.business_id=? AND r.document_type=? AND a.verified=1 AND d.state='active' AND r.device_id=d.device_id
        AND r.device_generation=d.generation AND r.next_number<r.next_unreserved
      ORDER BY r.first_number LIMIT 1`, businessId, kind);
  if (!reservation) throw new DomainError('DOCUMENT_NUMBER_AUTHORITY_REQUIRED', 'Connect to the internet to get more document numbers, then try again.');
  const result = await tx.runAsync(`UPDATE sync_document_number_reservations SET next_number=next_number+1
    WHERE business_id=? AND reservation_id=? AND next_number=? AND next_number<next_unreserved`,
    businessId, reservation.reservation_id, reservation.next_number);
  if (result.changes !== 1) throw new Error('Document numbering changed during this operation.');
  const display = `${reservation.prefix}-${String(reservation.next_number).padStart(6, '0')}`;
  await tx.runAsync(
    `INSERT INTO sync_document_number_claims
      (business_id,operation_id,reservation_id,document_type,number_value,document_number,device_id,device_generation)
      VALUES(?,?,?,?,?,?,?,?)`,
    businessId, operationId, reservation.reservation_id, kind, reservation.next_number, display, reservation.device_id, reservation.device_generation,
  );
  return display;
}

/** Must run inside the caller's write transaction so rollback also restores numbering. */
export async function nextDocumentNumber(tx: DatabaseTransaction, businessId: string, documentType: string): Promise<string> {
  const sequence = await tx.getFirstAsync<{ prefix: string; nextNumber: number; width: number }>(
    'SELECT prefix,next_number AS nextNumber,width FROM document_sequences WHERE business_id=? AND document_type=?',
    businessId, documentType,
  );
  if (!sequence || !Number.isSafeInteger(sequence.nextNumber) || sequence.nextNumber >= Number.MAX_SAFE_INTEGER) {
    throw new Error('Document numbering is unavailable or exhausted.');
  }
  const result = await tx.runAsync(
    'UPDATE document_sequences SET next_number=next_number+1 WHERE business_id=? AND document_type=? AND next_number=?',
    businessId, documentType, sequence.nextNumber,
  );
  if (result.changes !== 1) throw new Error('Document numbering changed during this operation.');
  return `${sequence.prefix}-${String(sequence.nextNumber).padStart(sequence.width, '0')}`;
}
