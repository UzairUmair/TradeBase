import { parseMinorUnits } from '@/domain/money';

export type PaymentChoice = 'paid' | 'partial' | 'later';
export class PaymentPlanError extends Error {
  constructor(readonly code: 'positiveTotal' | 'namedCustomer' | 'partialAmount' | 'cashAccount', message: string) { super(message); }
}

/** Validate before posting any document so an invalid receipt cannot leave a new bill behind. */
export function invoicePaymentPlan(choice: PaymentChoice, totalMinor: number, partial: string, customerId: string | null, cashAccountId?: string) {
  if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0) throw new PaymentPlanError('positiveTotal', 'Add items with a positive total.');
  if (choice !== 'paid' && !customerId) throw new PaymentPlanError('namedCustomer', 'Choose a customer for an unpaid balance. Walk-in bills must be paid in full.');
  const receivedMinor = choice === 'paid' ? totalMinor : choice === 'later' ? 0 : parseMinorUnits(partial);
  if (choice === 'partial' && (receivedMinor <= 0 || receivedMinor >= totalMinor)) throw new PaymentPlanError('partialAmount', 'Part payment must be greater than zero and less than the bill total.');
  if (receivedMinor > 0 && !cashAccountId) throw new PaymentPlanError('cashAccount', 'A cash account is required to record payment.');
  return { receivedMinor, balanceMinor: totalMinor - receivedMinor, cashAccountId: choice === 'paid' ? cashAccountId : undefined };
}

/** Never show a settled balance for an incomplete or invalid cash entry. */
export function previewPayment(...args: Parameters<typeof invoicePaymentPlan>) {
  try {
    return invoicePaymentPlan(...args);
  } catch (error) {
    return { error: error instanceof PaymentPlanError ? error.code : 'partialAmount' as const };
  }
}

/** Keep completed stages when a later stage fails; callers own stable operation IDs. */
export interface SaveProgress<T> { document?: T; paymentDone?: boolean }
export async function saveDocumentStages<T>(progress: SaveProgress<T>, saveDocument: () => Promise<T>, savePayment: (document: T) => Promise<void>, refresh: () => Promise<void>): Promise<T> {
  if (!progress.document) progress.document = await saveDocument();
  if (!progress.paymentDone) { await savePayment(progress.document); progress.paymentDone = true; }
  await refresh();
  return progress.document;
}
