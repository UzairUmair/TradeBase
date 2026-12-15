/** Never publish a post-save snapshot until the shared dataset has caught up. */
export async function readCatalog<T>(read: () => Promise<T>, refresh?: () => Promise<unknown>) {
  const snapshot = await read();
  if (refresh) await refresh();
  return snapshot;
}
