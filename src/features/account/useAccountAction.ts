import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { authIssue } from '@/cloud/authDiagnostics';

/** One request at a time, with safe copy and no provider response rendering. */
export function useAccountAction() {
  const { t } = useTranslation('account');
  const locked = useRef(false);
  const mounted = useRef(true);
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState('');
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const run = useCallback(async (action: () => Promise<unknown>, key = "submit") => {
    if (locked.current) return false;
    locked.current = true; setPending(key); setError('');
    try { await action(); return true; }
    catch (error) { if (mounted.current) setError(t(authIssue(error))); return false; }
    finally { locked.current = false; if (mounted.current) setPending(undefined); }
  }, [t]);
  return { pending, busy: pending !== undefined, error, setError, run };
}
