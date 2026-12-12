// Delivery listeners run after COMMIT, never while the SQLite queue is held.
const dirty = new WeakSet<object>();
const listeners = new Set<() => void>();
export function markCommandChanged(tx: object) { dirty.add(tx); }
export function discardCommandChange(tx: object) { dirty.delete(tx); }
export function publishCommittedCommands(tx: object) {
  if (!dirty.delete(tx)) return;
  listeners.forEach(listener => { try { listener(); } catch { /* A scheduler cannot fail a saved bill. */ } });
}
export function subscribeCommittedCommands(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
