import { beforeEach, expect, test } from '@jest/globals';
import { useDataStore } from '@/stores/dataStore';
import {
  stockOf,
  stockByWarehouse,
  supplierSummary,
  purchaseTotals,
} from '@/mock/selectors';
import { DEMO_TODAY } from '@/utils/format';

beforeEach(() => useDataStore.getState().reset());

test('receiving a draft updates stock and supplier payable exactly once', () => {
  const store = useDataStore.getState();
  const businessId = store.order[0];
  const db = store.datasets[businessId];
  const source = db.purchases.find((p) => p.state === 'final')!;
  const draft = {
    ...source,
    id: 'test-receipt',
    number: 'TEST-PO',
    state: 'draft' as const,
  };
  const item = draft.items[0];
  const beforeStock = stockOf(db, item.refId);
  const beforeBalance = supplierSummary(db, draft.supplierId).outstanding;
  store.add(businessId, 'purchases', draft);
  let current = useDataStore.getState().datasets[businessId];
  expect(stockOf(current, item.refId)).toBe(beforeStock);
  expect(supplierSummary(current, draft.supplierId).outstanding).toBe(
    beforeBalance,
  );
  store.update(businessId, 'purchases', draft.id, { state: 'final' });
  current = useDataStore.getState().datasets[businessId];
  const received = draft.items
    .filter((i) => i.refId === item.refId)
    .reduce((sum, i) => sum + i.qty, 0);
  expect(stockOf(current, item.refId)).toBeCloseTo(beforeStock + received);
  expect(supplierSummary(current, draft.supplierId).outstanding).toBeCloseTo(
    beforeBalance + purchaseTotals(draft).total,
  );
  store.update(businessId, 'purchases', draft.id, { state: 'final' });
  expect(
    stockOf(useDataStore.getState().datasets[businessId], item.refId),
  ).toBeCloseTo(beforeStock + received);
});

test('stock transfer conserves total quantity and adjustment changes it', () => {
  const store = useDataStore.getState();
  const businessId = store.order[0];
  const db = store.datasets[businessId];
  const product = db.products[0];
  const [from, to] = db.warehouses;
  const total = stockOf(db, product.id);
  const source = stockByWarehouse(db, product.id).find(
    (w) => w.warehouse.id === from.id,
  )!.qty;
  store.add(businessId, 'stockTransfers', {
    id: 'test-transfer',
    number: 'TEST-TR',
    productId: product.id,
    fromWarehouseId: from.id,
    toWarehouseId: to.id,
    qty: 1,
    date: DEMO_TODAY,
    note: 'Test transfer',
  });
  let current = useDataStore.getState().datasets[businessId];
  expect(stockOf(current, product.id)).toBe(total);
  expect(
    stockByWarehouse(current, product.id).find(
      (w) => w.warehouse.id === from.id,
    )!.qty,
  ).toBe(source - 1);
  store.add(businessId, 'stockAdjustments', {
    id: 'test-adjustment',
    number: 'TEST-ADJ',
    productId: product.id,
    warehouseId: to.id,
    qty: 3,
    reason: 'found',
    date: DEMO_TODAY,
    note: 'Test count',
    userId: 'demo-user',
  });
  current = useDataStore.getState().datasets[businessId];
  expect(stockOf(current, product.id)).toBe(total + 3);
});
