/** Browser OPFS releases its exclusive file handle shortly after an old page unloads. */
export function isWorkspaceBusy(error: unknown): boolean {
  return error instanceof Error && /createSyncAccessHandle|another open Access Handle/i.test(error.message);
}

/** Retry only failed opens, before loading or posting business records. Never retry other errors. */
export async function openWithBusyRetry<T>(open: () => Promise<T>, active: () => boolean, wait: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms))): Promise<T> {
  const delays = [150, 400, 900];
  for (let attempt = 0; ; attempt++) {
    if (!active()) throw new Error('Workspace startup cancelled.');
    try { return await open(); }
    catch (error) {
      if (!isWorkspaceBusy(error) || attempt === delays.length || !active()) throw error;
      await wait(delays[attempt]);
    }
  }
}
