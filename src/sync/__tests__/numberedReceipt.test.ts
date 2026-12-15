/// <reference types="jest" />
import { createProductionAdapter, type DocumentNumberClaim, type PreparedSyncCommand } from '../productionAdapter';
import type { OutboxCommand } from '../types';

const scope = { accountId: 'owner', projectUrl: 'https://synthetic.test' };
const operationId = '00000000-0000-4000-8000-000000000001';
const childOperationId = '00000000-0000-4000-8000-000000000002';
const serverDocumentId = '00000000-0000-4000-8000-000000000003';
const device = { deviceId: '00000000-0000-4000-8000-000000000004', deviceGeneration: 2 };
const reservationId = '00000000-0000-4000-8000-000000000005';
const businessId = '00000000-0000-4000-8000-000000000006';
const localId = '00000000-0000-4000-8000-000000000007';
const localLine = '00000000-0000-4000-8000-000000000008';
const serverLine = '00000000-0000-4000-8000-000000000009';
const journalId = '00000000-0000-4000-8000-00000000000a';

function fixture(command: 'invoice' | 'purchase' | 'cash_sale') {
  const documentType = command === 'purchase' ? 'purchase' : 'invoice';
  const documentNumber = documentType === 'purchase' ? 'PUR-000402' : 'SALE-2026-000402';
  const numberClaim: DocumentNumberClaim = { schemaVersion: 1, reservationId, numberValue: '402', documentType, documentNumber };
  const row = { ...scope, operationId, businessId, commandType: `${documentType}.post`, payloadVersion: 1,
    payloadHash: 'a'.repeat(64), localResultJson: JSON.stringify({ id: localId, number: documentNumber }) } as OutboxCommand;
  const lineRole = `line:${localLine}`;
  const bindings = [
    { role: 'document', entityType: documentType, localId },
    { role: 'journal', entityType: 'journal', localId: journalId },
    { role: lineRole, entityType: 'document_item', localId: localLine },
    { role: 'operation', entityType: 'operation', localId: operationId },
  ];
  const envelope = { ...device, schemaVersion: 1, accountId: row.accountId, businessId, operationId,
    localCommandType: row.commandType, payloadHash: row.payloadHash, bindings };
  const prepared: PreparedSyncCommand = { command, payload: {}, envelope,
    bindings: bindings.map(binding => ({ ...binding, operationId })),
    expectedEffects: [{ role: 'document', values: { total_minor: 123 } }], coveredOperationIds: [], numberClaim };
  const document = { business_id: businessId, id: serverDocumentId, kind: documentType,
    operation_id: command === 'cash_sale' ? childOperationId : operationId, document_number: documentNumber };
  const result = { command, id: serverDocumentId, journal_id: journalId, operation_id: operationId,
    ...(command === 'cash_sale' ? { invoice_operation_id: childOperationId } : {}) };
  const sealed = { receiptVersion: 2, identityVersion: 2, serverRevision: operationId, accountId: row.accountId, businessId,
    operationId, command, payload: prepared.payload, envelope, result, effects: prepared.expectedEffects,
    identities: [
      { role: 'document', entityType: documentType, serverId: serverDocumentId },
      { role: 'journal', entityType: 'journal', serverId: journalId },
      { role: lineRole, entityType: 'document_item', serverId: serverLine },
      { role: 'operation', entityType: 'operation', serverId: operationId },
    ], records: [{ table: 'financial_documents', row: document },
      { table: 'journal_entries', row: { id: journalId, business_id: businessId, operation_id: document.operation_id } }], numberClaim };
  const request = jest.fn();
  const adapter = createProductionAdapter({ scope, request, assertCurrent() {}, device: async () => device,
    loadPrepared: async () => prepared, evidence: jest.fn(), descendants: jest.fn(), savePrepared: jest.fn(), resolve: jest.fn() });
  const signal = new AbortController().signal;
  const validate = (receipt: unknown) => adapter.validate(row, receipt, signal);
  return { request, adapter, row, prepared, sealed, document, validate, signal };
}

test.each(['invoice', 'purchase', 'cash_sale'] as const)('validates the sealed display and claim for %s', async command => {
  const f = fixture(command);
  await expect(f.validate(f.sealed)).resolves.toMatchObject({
    numberClaim: f.prepared.numberClaim, serverRecords: f.sealed.records,
  });
  const badRecord = (fields: Partial<typeof f.document>) => ({
    ...f.sealed, records: [{ table: 'financial_documents', row: { ...f.document, ...fields } }, f.sealed.records[1]],
  });
  for (const changes of [
    { document_number: 'INV-000001' }, { kind: 'unrelated' }, { id: childOperationId },
    { business_id: childOperationId }, { operation_id: command === 'cash_sale' ? operationId : childOperationId },
  ]) {
    await expect(f.validate(badRecord(changes))).rejects.toMatchObject({ code: 'integrity',
      discrepancy: { field: 'document_number', reason: 'sealed_document_mismatch' } });
  }
  for (const numberClaim of [
    undefined, { ...f.sealed.numberClaim, schemaVersion: 2 }, { ...f.sealed.numberClaim, reservationId: childOperationId },
    { ...f.sealed.numberClaim, numberValue: '403' }, { ...f.sealed.numberClaim, unexpected: true },
  ]) {
    await expect(f.validate({ ...f.sealed, numberClaim })).rejects.toMatchObject({ code: 'integrity',
      discrepancy: { field: 'document_number', reason: 'reservation_claim_mismatch' } });
  }
});

test('a failed response posts the original reserved claim once and recovers its sealed receipt by operation ID', async () => {
  const f = fixture('cash_sale');
  f.request.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce(f.sealed);
  await expect(f.adapter.upload(f.row, f.signal)).rejects.toThrow('response lost');
  await expect(f.adapter.upload(f.row, f.signal)).resolves.toEqual({ prepared: f.prepared, receipt: f.sealed });
  expect(f.request.mock.calls.map(call => call[0])).toEqual(['sync_command_receipt', 'sync_post_reserved_document_v1', 'sync_command_receipt']);
  expect(f.request.mock.calls[1]?.[1]).toEqual({
    business_id: businessId, operation_id: operationId, command: 'cash_sale', payload: f.prepared.payload,
    envelope: f.prepared.envelope, reservation_id: reservationId, number_value: '402',
  });
});

test.each(['invoice', 'purchase', 'cash_sale'] as const)('requires the exact saved due date in %s receipt records', async command => {
  const f = fixture(command);
  const due_date = '2027-01-31';
  f.prepared.payload.due_date = due_date;
  f.prepared.expectedEffects[0]!.values.due_date = due_date;
  await expect(f.validate(f.sealed)).rejects.toMatchObject({ code: 'integrity' });
  const receipt = (date: string) => ({ ...f.sealed, records: [
    { table: 'financial_documents', row: { ...f.document, due_date: date } }, f.sealed.records[1],
  ] });
  await expect(f.validate(receipt('2027-01-30'))).rejects.toMatchObject({ code: 'integrity' });
  await expect(f.validate(receipt(due_date))).resolves.toMatchObject({ numberClaim: f.prepared.numberClaim });
});
