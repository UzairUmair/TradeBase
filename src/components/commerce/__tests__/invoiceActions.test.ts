import { createSaveGate, hasSaleReturn } from '../invoiceActions';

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
