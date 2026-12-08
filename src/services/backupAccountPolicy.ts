export interface BackupAccountOwner { version: 1; projectNamespace: string; projectUrl: string; userId: string }

/** Account binding must be checked before showing even a backup's business names. */
export function assertBackupAccountOwner(source: unknown, current: BackupAccountOwner, businessIds: readonly string[], authorizedIds: readonly string[]): void {
  const owner = source as BackupAccountOwner;
  if (!owner || owner.version !== 1 || owner.projectNamespace !== current.projectNamespace || owner.projectUrl !== current.projectUrl || owner.userId !== current.userId) throw new Error('This backup is not bound to the verified account. Use the protected legacy recovery process.');
  const allowed = new Set(authorizedIds);
  if (businessIds.some(id => !allowed.has(id))) throw new Error('This backup contains a business outside the verified account memberships.');
}
