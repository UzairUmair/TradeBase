import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { authIssue } from '@/cloud/authDiagnostics';

/** One request at a time, with safe copy and no provider response rendering. */
export function useAccountAction() {
  const { t } = useTranslation('account');
  const locked = useRef(false);
  const mounted = useRef(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const run = useCallback(async (action: () => Promise<unknown>) => {
    if (locked.current) return false;
    locked.current = true; setBusy(true); setError('');
    try { await action(); return true; }
    catch (error) { if (mounted.current) setError(t(authIssue(error))); return false; }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  }, [t]);
  return { busy, error, setError, run };
}
