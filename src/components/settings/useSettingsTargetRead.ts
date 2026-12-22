import { useCallback, useEffect, useRef, useState } from 'react';

type Result<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'failed'; message: string };

export function useSettingsTargetRead<T>(key: string | null, load: () => Promise<T>) {
  const generation = useRef(0);
  const [snapshot, setSnapshot] = useState<{ key: string; result: Result<T> }>();
  const reload = useCallback(async () => {
    if (!key) return false;
    const request = ++generation.current;
    setSnapshot({ key, result: { status: 'loading' } });
    try {
      const data = await load();
      if (request !== generation.current) return false;
      setSnapshot({ key, result: { status: 'ready', data } });
      return true;
    } catch (cause) {
      if (request === generation.current) {
        const message = cause instanceof Error && cause.message || 'Could not load records. Please retry.';
        setSnapshot({ key, result: { status: 'failed', message } });
      }
      return false;
    }
  }, [key, load]);
  const invalidate = useCallback(() => { generation.current++; }, []);
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => { if (active) void reload(); });
    return () => { active = false; invalidate(); };
  }, [reload, invalidate]);
  const result = !key ? { status: 'invalid' as const } : snapshot?.key === key ? snapshot.result : { status: 'loading' as const };
  return { result, reload };
}
