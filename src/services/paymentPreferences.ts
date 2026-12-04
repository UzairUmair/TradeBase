import type { DatabaseTransaction } from '@/database/client';

export const storedPaymentMethods = ['cash', 'bank', 'card', 'cheque', 'easypaisa', 'jazzcash', 'other'] as const;
export type StoredPaymentMethod = typeof storedPaymentMethods[number];

export async function readDefaultPaymentMethod(tx: DatabaseTransaction, businessId: string): Promise<StoredPaymentMethod> {
  const row = await tx.getFirstAsync<{ value: string }>("SELECT value_json AS value FROM business_settings WHERE business_id=? AND key='default_payment_method'", businessId);
  if (!row) return 'cash';
  let value: unknown;
  try { value = JSON.parse(row.value); } catch { throw new Error('The saved default payment method is invalid. Update payment preferences.'); }
  if (!storedPaymentMethods.includes(value as StoredPaymentMethod)) throw new Error('The saved default payment method is unsupported. Update payment preferences.');
  return value as StoredPaymentMethod;
}
