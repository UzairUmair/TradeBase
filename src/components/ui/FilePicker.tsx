import { useRef, useState } from 'react';
import { pickLocalFile } from '@/services/fileTransport';
import { AppButton } from './Pressables';
import type { FilePickerProps } from './FilePicker.types';

/** Native uses the system document picker; web renders a persistent file input. */
export function FilePicker({ label, maxBytes, disabled, onPickStart, onPick, onError }: FilePickerProps) {
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  return <AppButton label={label} variant="secondary" disabled={disabled || pending} loading={pending} onPress={async () => {
    if (lock.current) return;
    lock.current = true; setPending(true);
    try {
      onPickStart?.();
      const file = await pickLocalFile(maxBytes);
      if (file) await onPick(file);
    } catch (cause) { onError(cause instanceof Error ? cause : new Error('File selection failed.')); }
    finally { lock.current = false; setPending(false); }
  }}/>;
}
