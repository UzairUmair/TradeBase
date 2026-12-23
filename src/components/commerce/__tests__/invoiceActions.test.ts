import { canConvertQuotation, createSaveGate, hasSaleReturn } from '../invoiceActions';

describe('quotation conversion', () => {
  const quote = { date: '2026-01-31', validUntil: '2026-02-02', status: 'sent' };

  it.each(['draft', 'sent', 'accepted'])('includes both validity boundaries for %s', status => {
    const active = { ...quote, status };
    expect(canConvertQuotation(active, quote.date)).toBe(true);
    expect(canConvertQuotation(active, quote.validUntil)).toBe(true);
    expect(canConvertQuotation(active, '2026-01-30')).toBe(false);
    expect(canConvertQuotation(active, '2026-02-03')).toBe(false);
  });

  it.each(['converted', 'expired', 'rejected', 'unknown'])('blocks %s during the validity period', status => {
    expect(canConvertQuotation({ ...quote, status }, '2026-02-01')).toBe(false);
  });

  it('blocks a linked invoice even if the quotation status is stale', () => {
    expect(canConvertQuotation({ ...quote, convertedInvoiceId: 'invoice-1' }, '2026-02-01')).toBe(false);
  });
});

it('blocks repeated saves until failure, including taps during route replacement', async () => {
  const gate = createSaveGate();
  expect(gate.begin()).toBe(true);
  expect(gate.begin()).toBe(false);
  await Promise.resolve();
  expect(gate.begin()).toBe(false);
  gate.failed();
  expect(gate.begin()).toBe(true);
});

it('blocks cancellation only for a matching sales return, regardless of amount', () => {
  const returns = [{ type: 'purchase', originalId: 'a' }, { type: 'sale', originalId: 'b' }];
  expect(hasSaleReturn('a', returns)).toBe(false);
  expect(hasSaleReturn('b', returns)).toBe(true);
});
