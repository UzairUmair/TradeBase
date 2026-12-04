import { Directory, File, Paths } from 'expo-file-system';
import { readAttachmentBytes } from '@/services/attachmentStorage';
import { assertStorageKey, MAX_ATTACHMENT_BYTES } from '@/services/attachmentValidation';
import type { TransferFiles } from './types';

function file(key: string, staged = false) {
  assertStorageKey(key);
  const directory = new Directory(Paths.document, 'tradebase-cloud-transfers');
  directory.create({ intermediates: true, idempotent: true });
  return new File(directory, `${staged ? 'stage-' : ''}${key}`);
}
async function read(key: string, staged = false) {
  const value = file(key, staged);
  if (!value.exists || value.size < 1 || value.size > MAX_ATTACHMENT_BYTES) throw new Error('Transfer file is missing or invalid.');
  return value.bytes();
}
/** Source is read-only. All staged/active cloud bytes live in an independent directory. */
export function createTransferFiles(readSource = readAttachmentBytes): TransferFiles {
  return {
    readSource,
    stage: async (key, bytes) => {
      if (!bytes.length || bytes.length > MAX_ATTACHMENT_BYTES) throw new Error('Invalid transfer size.');
      const value = file(key, true); value.create({ overwrite: true }); await value.write(bytes);
    },
    readStage: key => read(key, true),
    activate: async key => {
      const staged = file(key, true); const active = file(key);
      if (active.exists) {
        const a = await read(key); const b = await read(key, true);
        if (a.length !== b.length || !a.every((value,i) => value === b[i])) throw new Error('Transfer file collision.');
        staged.delete();
      } else await staged.move(active);
    },
    discardStage: async key => { const value = file(key, true); if (value.exists) value.delete(); },
    readActive: key => read(key),
  };
}
