import { invoicePaymentPlan, previewPayment, saveDocumentStages, type SaveProgress } from '../paymentPlan';

test('walk-in cash is fully paid and never leaves a receivable', () => {
  expect(invoicePaymentPlan('paid', 15000, '', null, 'cash')).toEqual({ receivedMinor: 15000, balanceMinor: 0, cashAccountId: 'cash' });
  for (const choice of ['partial', 'later'] as const) expect(() => invoicePaymentPlan(choice, 15000, '50', null, 'cash')).toThrow('Choose a customer');
});

test('partial payments use exact minor units and reject invalid amounts before posting', () => {
  expect(invoicePaymentPlan('partial', 15000, '50.25', 'customer', 'cash')).toEqual({ receivedMinor: 5025, balanceMinor: 9975, cashAccountId: undefined });
  for (const amount of ['0', '-1', '150', '151', '1.001', 'abc']) expect(() => invoicePaymentPlan('partial', 15000, amount, 'customer', 'cash')).toThrow();
  expect(() => invoicePaymentPlan('paid', 15000, '', 'customer')).toThrow('cash account');
  expect(invoicePaymentPlan('later', 15000, '', 'customer').balanceMinor).toBe(15000);
});

test('payment failure retries payment against the original saved bill', async () => {
  const progress: SaveProgress<{ id: string }> = {};
  const save = jest.fn(async () => ({ id: 'invoice' }));
  const payment = jest.fn<Promise<void>, [{ id: string }]>().mockRejectedValueOnce(new Error('payment failed')).mockResolvedValue(undefined);
  const refresh = jest.fn(async () => {});
  await expect(saveDocumentStages(progress, save, payment, refresh)).rejects.toThrow('payment failed');
  await saveDocumentStages(progress, save, payment, refresh);
  expect(save).toHaveBeenCalledTimes(1);
  expect(payment).toHaveBeenNthCalledWith(2, { id: 'invoice' });
  expect(refresh).toHaveBeenCalledTimes(1);
});

test('reload failure repeats neither document nor receipt posting', async () => {
  const progress: SaveProgress<{ id: string }> = {};
  const save = jest.fn(async () => ({ id: 'invoice' }));
  const payment = jest.fn(async () => {});
  const refresh = jest.fn().mockRejectedValueOnce(new Error('reload failed')).mockResolvedValue(undefined);
  await expect(saveDocumentStages(progress, save, payment, refresh)).rejects.toThrow('reload failed');
  await saveDocumentStages(progress, save, payment, refresh);
  expect(save).toHaveBeenCalledTimes(1);
  expect(payment).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(2);
});

test('preview uses posting amounts and never clamps invalid cash to a paid balance', () => {
  expect(previewPayment('partial', 1001, '9.99', 'customer', 'cash')).toMatchObject({ receivedMinor: 999, balanceMinor: 2 });
  for (const amount of ['', '10.01', '10.02', '1.234', '1e0']) {
    expect(previewPayment('partial', 1001, amount, 'customer', 'cash')).toEqual({ error: 'partialAmount' });
  }
  expect(previewPayment('later', 1001, '', null)).toEqual({ error: 'namedCustomer' });
  expect(previewPayment('paid', 1001, '', null)).toEqual({ error: 'cashAccount' });
});
