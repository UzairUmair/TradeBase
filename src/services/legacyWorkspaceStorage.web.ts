export interface LegacyWorkspaceMetadata {
  status: 'present' | 'absent' | 'unknown';
  locked: true;
  bytes?: number;
}

/** Web SQLite backing storage is implementation-specific. Do not open it to inspect rows. */
export async function inspectLegacyWorkspaceMetadata(): Promise<LegacyWorkspaceMetadata> {
  return { status: 'unknown', locked: true };
}
