import { useCallback, useEffect, useMemo, useState } from 'react';

import { useAppStore } from '@/stores/appStore';
import { useDataStore, type CollectionKey, type RecordOf } from '@/stores/dataStore';
import type { Business, Dataset, ID } from '@/types';
import { formatDate, formatMoney, type MoneyOptions } from '@/utils/format';

/** The active business's dataset. Screens read everything through this. */
export function useData(): Dataset {
  const id = useAppStore((s) => s.activeBusinessId);
  return useDataStore((s) => s.datasets[id] ?? s.datasets[s.order[0]]);
}

export function useBusiness(): Business {
  return useData().business;
}

export function useBusinesses(): Business[] {
  const datasets = useDataStore((s) => s.datasets);
  const order = useDataStore((s) => s.order);
  return useMemo(() => order.map((id) => datasets[id].business), [datasets, order]);
}

/** Session-only mutations scoped to the active business. */
export function useDataActions() {
  const businessId = useAppStore((s) => s.activeBusinessId);
  const store = useDataStore;
  return useMemo(
    () => ({
      add: <K extends CollectionKey>(key: K, record: RecordOf<K>) => store.getState().add(businessId, key, record),
      update: <K extends CollectionKey>(key: K, id: ID, patch: Partial<RecordOf<K>>) =>
        store.getState().update(businessId, key, id, patch),
      remove: <K extends CollectionKey>(key: K, id: ID) => store.getState().remove(businessId, key, id),
      patchBusiness: (patch: Partial<Business>) => store.getState().patchBusiness(businessId, patch),
      reset: () => store.getState().reset(),
    }),
    [businessId, store],
  );
}

/** Money/date formatters bound to the user's currency, precision and date-format settings. */
export function useFormatters() {
  const currency = useBusiness().currency;
  const decimals = useAppStore((s) => s.decimals);
  const dateFormat = useAppStore((s) => s.dateFormat);
  return useMemo(
    () => ({
      money: (value: number, opts?: MoneyOptions) => formatMoney(value, { currency, decimals, ...opts }),
      date: (iso: string) => formatDate(iso, dateFormat),
      currency,
      decimals,
      dateFormat,
    }),
    [currency, decimals, dateFormat],
  );
}

/**
 * Stands in for an async query so screens can show their skeleton, error and
 * retry states. `failFirst` forces one failure to demonstrate the error state.
 */
export function useSimulatedLoad(delay = 420, failFirst = false) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ attempt: number; delay: number; failFirst: boolean; status: 'ready' | 'error' } | null>(null);
  const status = result?.attempt === attempt && result.delay === delay && result.failFirst === failFirst
    ? result.status : 'loading';
  useEffect(() => {
    const t = setTimeout(() => setResult({ attempt, delay, failFirst, status: failFirst && attempt === 0 ? 'error' : 'ready' }), delay);
    return () => clearTimeout(t);
  }, [attempt, delay, failFirst]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { loading: status === 'loading', error: status === 'error', ready: status === 'ready', retry };
}

/** Pull-to-refresh that resolves after a short simulated delay. */
export function useSimulatedRefresh(delay = 700) {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setTimeout(() => setRefreshing(false), delay);
  }, [delay]);
  return { refreshing, onRefresh };
}

let seq = 0;
/** Session-unique id for records created in the prototype. */
export const newId = (prefix: string): ID => `${prefix}-new-${Date.now().toString(36)}-${++seq}`;
