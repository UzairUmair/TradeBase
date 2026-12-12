import { File, Paths } from 'expo-file-system';
import { newUuid } from '@/database/ids';

export async function logoSource(bytes: Uint8Array, format: string) {
  const file = new File(Paths.cache, `tradebase-logo-${newUuid()}.${format}`);
  try {
    file.create();
    await file.write(bytes);
    return { uri: file.uri, release: () => { if (file.exists) file.delete(); } };
  } catch (error) {
    if (file.exists) file.delete();
    throw error;
  }
}

export async function readRenderedLogo(uri: string): Promise<Uint8Array> {
  const file = new File(uri);
  try { return await file.bytes(); }
  finally { if (file.exists) file.delete(); }
}
