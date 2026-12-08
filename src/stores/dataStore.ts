import { create } from 'zustand';

import { createEmptyDataset, seedDatasets } from '@/mock';
import type { Business, Dataset, ID } from '@/types';

/** Keys of `Dataset` that hold arrays of records with an `id`. */
export type CollectionKey = {
  [K in keyof Dataset]-?: Dataset[K] extends { id: ID }[] ? K : never;
}[keyof Dataset];
export type RecordOf<K extends CollectionKey> = Dataset[K] extends (infer R)[] ? R : never;

interface DataState {
  datasets: Record<ID, Dataset>;
  order: ID[];
  add: <K extends CollectionKey>(businessId: ID, key: K, record: RecordOf<K>) => void;
  update: <K extends CollectionKey>(businessId: ID, key: K, id: ID, patch: Partial<RecordOf<K>>) => void;
  remove: <K extends CollectionKey>(businessId: ID, key: K, id: ID) => void;
  patchBusiness: (businessId: ID, patch: Partial<Business>) => void;
  addBusiness: (business: Business) => void;
  replaceAll: (datasets: Record<ID, Dataset>, order: ID[]) => void;
  replaceDataset: (businessId: ID, dataset: Dataset) => void;
  /** Discards every temporary change made during the session. */
  reset: () => void;
}

const clone = (): Record<ID, Dataset> => structuredCloneSafe(seedDatasets);

function structuredCloneSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Authorized local data only. Regression fixtures are confined to the test runner. */
export const useDataStore = create<DataState>((set) => ({
  datasets: process.env.NODE_ENV === 'test' ? clone() : {},
  order: process.env.NODE_ENV === 'test' ? Object.keys(seedDatasets) : [],
  add: (businessId, key, record) =>
    set((s) => {
      const db = s.datasets[businessId];
      if (!db) return s;
      const list = db[key] as RecordOf<typeof key>[];
      return { datasets: { ...s.datasets, [businessId]: { ...db, [key]: [record, ...list] } } };
    }),
  update: (businessId, key, id, patch) =>
    set((s) => {
      const db = s.datasets[businessId];
      if (!db) return s;
      const list = (db[key] as { id: ID }[]).map((r) => (r.id === id ? { ...r, ...patch } : r));
      return { datasets: { ...s.datasets, [businessId]: { ...db, [key]: list } } };
    }),
  remove: (businessId, key, id) =>
    set((s) => {
      const db = s.datasets[businessId];
      if (!db) return s;
      const list = (db[key] as { id: ID }[]).filter((r) => r.id !== id);
      return { datasets: { ...s.datasets, [businessId]: { ...db, [key]: list } } };
    }),
  patchBusiness: (businessId, patch) =>
    set((s) => {
      const db = s.datasets[businessId];
      if (!db) return s;
      return { datasets: { ...s.datasets, [businessId]: { ...db, business: { ...db.business, ...patch } } } };
    }),
  addBusiness: (business) =>
    set((s) => ({
      datasets: { ...s.datasets, [business.id]: createEmptyDataset(business) },
      order: [...s.order, business.id],
    })),
  replaceAll: (datasets, order) => set({ datasets, order }),
  replaceDataset: (businessId, dataset) => set((s) => ({ datasets: { ...s.datasets, [businessId]: dataset }, order: s.order.includes(businessId) ? s.order : [...s.order, businessId] })),
  reset: () => {
    const isolatedDemo = typeof __DEV__ !== 'undefined' && __DEV__ && process.env.EXPO_PUBLIC_ISOLATED_DEMO === 'true';
    if (process.env.NODE_ENV !== 'test' && !isolatedDemo) throw new Error('Demo reset is unavailable in a business session.');
    set({ datasets: clone(), order: Object.keys(seedDatasets) });
  },
}));
