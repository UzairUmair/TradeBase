import { File } from 'expo-file-system';
import { defaultDatabaseDirectory } from 'expo-sqlite';

export interface LegacyWorkspaceMetadata {
  status: 'present' | 'absent' | 'unknown';
  locked: true;
  bytes?: number;
}

/** Existence/size only: never opens SQLite, assigns an owner, or reads business rows. */
export async function inspectLegacyWorkspaceMetadata(): Promise<LegacyWorkspaceMetadata> {
  if (!defaultDatabaseDirectory) return { status: 'unknown', locked: true };
  try {
    const file = new File(defaultDatabaseDirectory, 'tradebase.db');
    return file.exists ? { status: 'present', locked: true, bytes: file.size } : { status: 'absent', locked: true };
  } catch { return { status: 'unknown', locked: true }; }
}
