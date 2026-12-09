/// <reference types="jest" />
import { canonicalJson } from '../canonical';
import { createProductionAdapter, type OperationEvidence } from '../productionAdapter';
import type { OutboxCommand } from '../types';

const scope = { accountId: 'owner', projectUrl: 'https://synthetic.test' };
const id = (suffix: string) => `00000000-0000-4000-8000-00000000000${suffix}`;
const businessId = id('1');
const operationId = id('2');
const wrongId = id('3');
const device = { deviceId: id('4'), deviceGeneration: 2 };
const expected = { invoice_prefix: 'INV', purchase_prefix: 'PUR', default_tax_rate_bps: 0, default_payment_method: 'cash' };
const updated = { invoice_prefix: 'SALE-2026', purchase_prefix: 'BUY', default_tax_rate_bps: 1900, default_payment_method: 'bank' };
const row = { ...scope, businessId, operationId, commandType: 'business_preferences.update', payloadVersion: 1,
  payloadHash: 'a'.repeat(64), localResultJson: canonicalJson({ id: businessId }),
  payloadJson: canonicalJson({ prefixes: { invoice: ' sale-2026  ', purchase: 'buy', sales_return: 'SRN' },
    defaultTaxRateBps: 1900, defaultPaymentMethod: 'bank' }) } as OutboxCommand;
const tables = {
  document_preferences_before: [{ id: businessId, ...expected }],
  document_preferences_after: [{ id: businessId, ...updated }],
};

function fixture(evidence: OperationEvidence['tables'] = tables, command = row) {
  const adapter = createProductionAdapter({ scope, assertCurrent() {}, device: async () => device,
    loadPrepared: async () => null, evidence: async () => ({ tables: evidence }), descendants: async () => [],
    savePrepared: async (_row, prepared) => prepared, resolve: async () => businessId });
  const prepare = () => adapter.prepare(command);
  const validate = (receipt: unknown) => adapter.validate(command, receipt, new AbortController().signal);
  return { prepare, validate };
}

test('prepares a shared settings patch from the captured intent and leaves device-only prefixes out', async () => {
  await expect(fixture().prepare()).resolves.toMatchObject({
    command: 'document_preferences_update', payload: { expected, updated },
    expectedEffects: [{ role: 'settings', values: updated }],
    bindings: [
      { role: 'business', entityType: 'business', localId: businessId, operationId },
      { role: 'operation', entityType: 'operation', localId: operationId, operationId },
    ],
  });
  const command = { ...row, payloadJson: canonicalJson({ prefixes: { invoice: 'sale-2026' },
    defaultTaxRateBps: 1900, defaultPaymentMethod: 'bank' }) };
  const evidence = { ...tables, document_preferences_after: [{ id: businessId, ...updated, purchase_prefix: 'PUR' }] };
  await expect(fixture(evidence, command).prepare()).resolves.toMatchObject({
    payload: { updated: { purchase_prefix: 'PUR' } },
  });
});

test('keeps an older operation without the frozen profile in review and rejects changed intent', async () => {
  await expect(fixture({}).prepare()).rejects.toMatchObject({ code: 'unsupported' });
  const wrongBusiness = { ...tables, document_preferences_before: [{ id: wrongId, ...expected }] };
  await expect(fixture(wrongBusiness).prepare()).rejects.toMatchObject({ code: 'integrity' });
  const wrongIntent = { ...tables, document_preferences_after: [{ id: businessId, ...updated, purchase_prefix: 'OTHER' }] };
  await expect(fixture(wrongIntent).prepare()).rejects.toMatchObject({ code: 'integrity' });
  const effects = { ...tables, journal_lines: [{ id: id('5') }] };
  await expect(fixture(effects).prepare()).rejects.toMatchObject({ code: 'integrity' });
});

test('validates the sealed business and each of the four scoped setting rows', async () => {
  const f = fixture();
  const prepared = await f.prepare();
  const business = { id: businessId, archived_at: null };
  const settings = [
    { id: id('5'), business_id: businessId, key: 'default_payment_method', value_json: 'bank' },
    { id: id('6'), business_id: businessId, key: 'default_tax_rate_bps', value_json: 1900 },
    { id: id('7'), business_id: businessId, key: 'invoice_preferences', value_json: { prefix: 'SALE-2026', notes: 'Existing', tax_inclusive: true } },
    { id: id('8'), business_id: businessId, key: 'purchase_prefix', value_json: 'BUY' },
  ];
  const sealed = { receiptVersion: 1, serverRevision: id('9'), accountId: scope.accountId, businessId, operationId,
    command: prepared.command, envelope: prepared.envelope, payload: prepared.payload, effects: prepared.expectedEffects,
    identities: [
      { role: 'business', entityType: 'business', serverId: businessId },
      { role: 'operation', entityType: 'operation', serverId: operationId },
    ] };
  const receipt = (rows: unknown[]) => ({ ...sealed, result: { business, settings: rows },
    records: [{ table: 'businesses', row: business }, ...rows.map(setting => ({ table: 'business_settings', row: setting }))] });
  await expect(f.validate(receipt(settings))).resolves.toMatchObject({ businessId, operationId });
  for (const setting of [
    { ...settings[3], business_id: wrongId },
    { ...settings[3], value_json: 'PUR' },
    { ...settings[3], id: settings[0]!.id },
    { ...settings[3], key: 'default_tax_rate_bps', value_json: 1900 },
  ]) {
    await expect(f.validate(receipt([...settings.slice(0, 3), setting]))).rejects.toMatchObject({ code: 'integrity' });
  }
  await expect(f.validate({ ...receipt(settings), records: [] })).rejects.toMatchObject({ code: 'integrity' });
  const noPrefix = [...settings]; noPrefix[2] = { ...settings[2]!, value_json: { notes: 'Existing' } } as typeof settings[number];
  await expect(f.validate(receipt(noPrefix))).rejects.toMatchObject({ code: 'integrity' });
});
