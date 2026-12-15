/// <reference types="jest" />
import { createProductionAdapter, type PreparedSyncCommand } from '../productionAdapter';
import type { OutboxCommand } from '../types';

const scope = { accountId: 'owner', projectUrl: 'https://synthetic.test' };
const operationId = '00000000-0000-4000-8000-000000000001';
const invoiceChild = '00000000-0000-4000-8000-000000000002';
const itemId = '00000000-0000-4000-8000-000000000003';
const device = { deviceId: '00000000-0000-4000-8000-000000000004', deviceGeneration: 1 };
const lineRole = 'item:' + itemId;
const row = { ...scope, operationId, businessId: 'business', commandType: 'invoice.post', payloadVersion: 1, payloadHash: 'a'.repeat(64) } as OutboxCommand;
const binding = { role: lineRole, entityType: 'document_item', localId: 'local-line' };
const envelope = { ...device, schemaVersion: 1, accountId: scope.accountId, businessId: row.businessId, operationId,
  payloadHash: row.payloadHash, localCommandType: row.commandType, bindings: [binding] };
const prepared: PreparedSyncCommand = { command: 'cash_sale', payload: {}, envelope, bindings: [{ ...binding, operationId }],
  expectedEffects: [{ role: lineRole, values: { total_minor: 123 } }], coveredOperationIds: [] };
const sealed = { receiptVersion: 1, serverRevision: operationId, accountId: scope.accountId, businessId: row.businessId,
  operationId, command: prepared.command, payload: prepared.payload, envelope, result: { invoice_operation_id: invoiceChild },
  effects: [{ role: lineRole, values: { total_minor: 123, client_line_id: null } }],
  identities: [{ role: lineRole, entityType: 'document_item', serverId: itemId },
    { role: 'invoice_operation', entityType: 'operation', serverId: invoiceChild }], records: [] };
const adapter = createProductionAdapter({ scope, assertCurrent() {}, device: async () => device, loadPrepared: async () => prepared,
  evidence: jest.fn(), descendants: jest.fn(), savePrepared: jest.fn(), resolve: jest.fn() });
const validate = (receipt: unknown) => adapter.validate(row, receipt, new AbortController().signal);

test('a sealed v1 cash sale with the 019 null column confirms the original prepared line binding', async () => {
  await expect(validate(sealed)).resolves.toMatchObject({ entityMappings: [{ ...binding, operationId, cloudId: itemId }] });
});

test.each([
  { effects: [{ role: lineRole, values: { total_minor: 124, client_line_id: null } }] },
  { effects: [{ role: lineRole, values: { total_minor: 123, client_line_id: itemId } }] },
  { result: { invoice_operation_id: itemId } },
  { identities: [...sealed.identities, { role: 'unknown', entityType: 'operation', serverId: invoiceChild }] },
])('legacy receipt checks still reject mismatched financial facts and identities', async alteration => {
  await expect(validate({ ...sealed, ...alteration })).rejects.toMatchObject({ code: 'integrity' });
});
