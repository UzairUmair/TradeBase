let revision = 0;

/** Invalidated synchronously before navigation or asynchronous session cleanup. */
export const invalidateAccountAccess = () => ++revision;
export const captureAccountAccess = () => revision;
export function assertAccountAccess(expected: number): void {
  if (revision !== expected) throw new Error('Account access changed.');
}
