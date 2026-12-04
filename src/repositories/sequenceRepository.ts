import type { DatabaseTransaction } from '@/database/client';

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
