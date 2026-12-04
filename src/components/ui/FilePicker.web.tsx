import { useId, useRef, useState } from 'react';
import { colors, radius, spacing, typography } from '@/theme';
import type { FilePickerProps } from './FilePicker.types';

/** Visible browser control supports keyboard users, native file selection and assistive tools. */
export function FilePicker({ label, maxBytes, accept, disabled, onPickStart, onPick, onError }: FilePickerProps) {
  const id = useId();
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  return <div style={{ display: 'flex', flexDirection: 'column', gap: spacing.sm, color: colors.textPrimary }}>
    <label htmlFor={id} style={{ fontSize: typography.body.fontSize }}>{label}</label>
    <input id={id} type="file" accept={accept} disabled={disabled || pending} aria-busy={pending}
      style={{ boxSizing: 'border-box', width: '100%', minHeight: 44, padding: spacing.sm, border: `1px solid ${colors.border}`, borderRadius: radius.md, color: colors.textPrimary, backgroundColor: colors.surface }}
      onChange={async event => {
        const file = event.currentTarget.files?.[0];
        // Allow selecting the same file again after a rejected preview or changed contents.
        event.currentTarget.value = '';
        if (!file || lock.current) return;
        lock.current = true; setPending(true);
        try {
          onPickStart?.();
          if (file.size > maxBytes) throw new Error('Selected file is too large.');
          const bytes = new Uint8Array(await file.arrayBuffer());
          if (bytes.length > maxBytes) throw new Error('Selected file is too large.');
          await onPick({ name: file.name, bytes });
        } catch (cause) { onError(cause instanceof Error ? cause : new Error('File selection failed.')); }
        finally { lock.current = false; setPending(false); }
      }}/>
  </div>;
}
