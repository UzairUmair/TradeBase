/// <reference types="jest" />
import { createProductionAdapter, type PreparedSyncCommand } from '../productionAdapter';
import type { OutboxCommand } from '../types';

const scope = { accountId: 'owner', projectUrl: 'https://synthetic.test' };
const operationId = '00000000-0000-4000-8000-000000000001';
const accountId = '00000000-0000-4000-8000-000000000002';
const otherId = '00000000-0000-4000-8000-000000000003';
const device = { deviceId: '00000000-0000-4000-8000-000000000004', deviceGeneration: 1 };
const row = { ...scope, operationId, businessId: 'business', commandType: 'account.create',
  payloadVersion: 1, payloadHash: 'a'.repeat(64) } as OutboxCommand;
const bindings = [
  { role: 'account', entityType: 'financial_account', localId: 'local-bank' },
  { role: 'operation', entityType: 'operation', localId: operationId },
];
const envelope = { ...device, schemaVersion: 1, accountId: scope.accountId, businessId: row.businessId,
  operationId, payloadHash: row.payloadHash, localCommandType: row.commandType, bindings };
const payload = { name: 'Fixture bank', account_type: 'bank' };
const fields = { ...payload, ledger_key: 'cash', archived_at: null };
const prepared: PreparedSyncCommand = { command: 'account_create', payload, envelope,
  bindings: bindings.map(binding => ({ ...binding, operationId })),
  expectedEffects: [{ role: 'account', values: fields }], coveredOperationIds: [] };
const account = { ...fields, id: accountId, business_id: row.businessId };
const result = { id: accountId, operation_id: operationId, command: prepared.command, total_minor: 0 };
const sealed = { receiptVersion: 1, serverRevision: operationId, accountId: scope.accountId, businessId: row.businessId,
  operationId, command: prepared.command, payload, envelope, result, effects: prepared.expectedEffects,
  identities: [{ role: 'account', entityType: 'financial_account', serverId: accountId },
    { role: 'operation', entityType: 'operation', serverId: operationId }],
  records: [{ table: 'financial_accounts', row: account }] };
const adapter = createProductionAdapter({ scope, assertCurrent() {}, device: async () => device,
  loadPrepared: async () => prepared, evidence: jest.fn(), descendants: jest.fn(), savePrepared: jest.fn(), resolve: jest.fn() });
const validate = (receipt: unknown) => adapter.validate(row, receipt, new AbortController().signal);

test('maps a financial account only when its receipt identities and scoped record agree', async () => {
  await expect(validate(sealed)).resolves.toMatchObject({
    entityMappings: expect.arrayContaining([{ ...bindings[0], operationId, cloudId: accountId }]),
  });
  await expect(validate({ ...sealed, result: { ...result, id: otherId } })).rejects.toMatchObject({ code: 'integrity' });
  await expect(validate({ ...sealed, records: [{ table: 'financial_accounts', row: { ...account, id: otherId } }] }))
    .rejects.toMatchObject({ code: 'integrity' });
  await expect(validate({ ...sealed, records: [{ table: 'financial_accounts', row: { ...account, business_id: 'different-business' } }] }))
    .rejects.toMatchObject({ code: 'integrity' });
});
