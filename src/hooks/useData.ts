import { useCallback, useEffect, useMemo, useState } from 'react';

import { useAppStore } from '@/stores/appStore';
import { useDataStore, type CollectionKey, type RecordOf } from '@/stores/dataStore';
import type { Business, Dataset, ID } from '@/types';
import { formatDate, formatMoney, type MoneyOptions } from '@/utils/format';
import { listBusinesses, switchBusiness as persistSwitchBusiness, updateBusiness } from '@/services/businessService';
import { loadDataset } from '@/repositories/localDatasetRepository';
import { createCatalogCategory, createOrUpdateCatalogItem, createOrUpdateParty, createUnit, removeParty } from '@/services/masterDataService';
import type { CatalogInput, PartyInput } from '@/repositories/masterDataRepository';
import { seedDatasets } from '@/mock';
import { assertAccountAccess, captureAccountAccess } from '@/services/accountAccessEpoch';
import { openBusiness } from '@/services/accountCoordinator';

const fallbackDataset = Object.values(seedDatasets)[0]!;

/** The active business's dataset. Screens read everything through this. */
export function useData(): Dataset {
  const id = useAppStore((s) => s.activeBusinessId);
  const dataset = useDataStore((s) => s.datasets[id]);
  if (dataset) return dataset;
  if (process.env.NODE_ENV === 'test') return fallbackDataset;
  throw new Error('No authorized business is open.');
}

export function useBusiness(): Business {
  return useData().business;
}

export function useBusinesses(): Business[] {
  const datasets = useDataStore((s) => s.datasets);
  const order = useDataStore((s) => s.order);
  return useMemo(() => order.flatMap((id) => datasets[id] ? [datasets[id].business] : []), [datasets, order]);
}

/** Session-only mutations scoped to the active business. */
export function useDataActions() {
  const businessId = useAppStore((s) => s.activeBusinessId);
  const store = useDataStore;
  return useMemo(
    () => {
      const refresh = async () => {
        const epoch = captureAccountAccess();
        const business = (await listBusinesses()).find((item) => item.id === businessId);
        if (business) {
          const dataset = await loadDataset(business);
          assertAccountAccess(epoch);
          store.getState().replaceDataset(businessId, dataset);
        }
      };
      return ({
      refresh,
      add: <K extends CollectionKey>(key: K, record: RecordOf<K>) => store.getState().add(businessId, key, record),
      update: <K extends CollectionKey>(key: K, id: ID, patch: Partial<RecordOf<K>>) =>
        store.getState().update(businessId, key, id, patch),
      remove: <K extends CollectionKey>(key: K, id: ID) => store.getState().remove(businessId, key, id),
      patchBusiness: async (patch: Partial<Business>) => {
        const storedPatch = {
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.ownerName !== undefined ? { ownerName: patch.ownerName } : {}),
          ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
          ...(patch.email !== undefined ? { email: patch.email } : {}),
          ...(patch.address !== undefined ? { address: patch.address } : {}),
          ...(patch.city !== undefined ? { city: patch.city } : {}),
          ...(patch.invoicePrefix !== undefined ? { invoicePrefix: patch.invoicePrefix } : {}),
          ...(patch.defaultTaxRate !== undefined ? { defaultTaxRateBps: Math.round(patch.defaultTaxRate * 100) } : {}),
          ...(patch.financialYearStart !== undefined ? { fiscalYearStart: patch.financialYearStart } : {}),
          ...(patch.defaultNotes !== undefined ? { invoiceNotes: patch.defaultNotes } : {}),
          ...(patch.terms !== undefined ? { terms: patch.terms } : {}),
        };
        await updateBusiness(businessId, storedPatch);
        await refresh();
      },
      switchBusiness: async (id: ID) => {
        if (process.env.NODE_ENV === 'test') {
          await persistSwitchBusiness(id);
          useAppStore.getState().setActiveBusiness(id);
        } else await openBusiness(id);
      },
      saveParty: async (kind: 'customer' | 'supplier', input: PartyInput, id?: ID) => {
        const result = await createOrUpdateParty(businessId, kind, input, id);
        await refresh();
        return result;
      },
      removeParty: async (kind: 'customer' | 'supplier', id: ID) => {
        await removeParty(businessId, kind, id);
        await refresh();
      },
      saveCatalogItem: async (input: CatalogInput, id?: ID) => {
        const result = await createOrUpdateCatalogItem(businessId, input, id);
        await refresh();
        return result;
      },
      addCategory: async (kind: 'product' | 'service' | 'expense', name: string) => {
        const result = await createCatalogCategory(businessId, kind, name);
        await refresh();
        return result;
      },
      addUnit: async (name: string, shortName: string) => {
        const result = await createUnit(businessId, name, shortName);
        await refresh();
        return result;
      },
      reset: () => store.getState().reset(),
      });
    },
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
