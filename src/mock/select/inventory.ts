import type { Category, Dataset, DateRange, ID, ISODate, Product, StockMovement, StockMovementType, Unit, Warehouse } from '@/types';
import { ratio, sum } from '@/utils/calc';
import { DEMO_TODAY, addDays } from '@/utils/format';
import { OPENING_DATE } from '../constants';
import { MONTHS_SHORT, addMonths, monthKey, monthStart } from '../dates';
import { indexOf, memo, memoBy } from './core';
import { inRange, periodRange } from './periods';

/** Within one day: receipts first, then internal moves, then sales and returns out. */
const RANK: Record<StockMovementType, number> = {
  opening: 0, purchase: 1, transfer_in: 2, transfer_out: 2, sale_return: 3, adjustment: 4, sale: 5, purchase_return: 6,
};

/** Chronological ledger of every stock change, derived from the source documents. */
export const stockMovementsAsc = memo((db): StockMovement[] => {
  if (db.persistedInventory) return [...db.persistedInventory.movements].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const ix = indexOf(db);
  const out: StockMovement[] = [];
  const wh = db.warehouses.find((w) => w.isDefault)?.id ?? db.warehouses[0]?.id ?? '';
  for (const p of db.products) {
    if (p.openingStock !== 0) {
      out.push({ id: `mv-open-${p.id}`, productId: p.id, warehouseId: wh, date: OPENING_DATE, type: 'opening', qty: p.openingStock, refNumber: 'Opening stock', refRoute: `/products/${p.id}`, note: 'Stock on hand at the start of the sample period.' });
    }
  }
  for (const pur of db.purchases) {
    if (pur.state !== 'final') continue;
    for (const l of pur.items) {
      if (l.kind !== 'product') continue;
      out.push({ id: `mv-${l.id}`, productId: l.refId, warehouseId: pur.warehouseId, date: pur.date, type: 'purchase', qty: l.qty, refNumber: pur.number, refRoute: `/purchases/${pur.id}`, note: `Bought from ${ix.suppliers.get(pur.supplierId)?.name ?? 'supplier'}.` });
    }
  }
  for (const inv of db.invoices) {
    if (inv.state !== 'final') continue;
    for (const l of inv.items) {
      if (l.kind !== 'product') continue;
      out.push({ id: `mv-${l.id}`, productId: l.refId, warehouseId: inv.warehouseId, date: inv.date, type: 'sale', qty: -l.qty, refNumber: inv.number, refRoute: `/invoices/${inv.id}`, note: `Sold to ${inv.customerId ? ix.customers.get(inv.customerId)?.name ?? 'customer' : 'walk-in customer'}.` });
    }
  }
  for (const r of db.returns) {
    const origin = r.type === 'sale' ? ix.invoices.get(r.originalId) : ix.purchases.get(r.originalId);
    if (!origin) continue;
    for (const it of r.items) {
      if (r.type === 'sale' && !it.restock) continue;
      out.push({
        id: `mv-${r.id}-${it.lineId}`, productId: it.productId, warehouseId: origin.warehouseId, date: r.date,
        type: r.type === 'sale' ? 'sale_return' : 'purchase_return', qty: r.type === 'sale' ? it.qty : -it.qty,
        refNumber: r.number, refRoute: `/returns/${r.id}`, note: r.type === 'sale' ? 'Returned stock put back on the shelf.' : 'Returned to supplier.',
      });
    }
  }
  for (const t of db.stockTransfers) {
    out.push({ id: `mv-${t.id}-out`, productId: t.productId, warehouseId: t.fromWarehouseId, date: t.date, type: 'transfer_out', qty: -t.qty, refNumber: t.number, refRoute: `/products/${t.productId}`, note: t.note });
    out.push({ id: `mv-${t.id}-in`, productId: t.productId, warehouseId: t.toWarehouseId, date: t.date, type: 'transfer_in', qty: t.qty, refNumber: t.number, refRoute: `/products/${t.productId}`, note: t.note });
  }
  for (const a of db.stockAdjustments) {
    out.push({ id: `mv-${a.id}`, productId: a.productId, warehouseId: a.warehouseId, date: a.date, type: 'adjustment', qty: a.qty, refNumber: a.number, refRoute: `/products/${a.productId}`, note: a.note });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || RANK[a.type] - RANK[b.type] || a.id.localeCompare(b.id));
});

/** Newest first. */
export const stockMovements = memo((db): StockMovement[] => [...stockMovementsAsc(db)].reverse());

const stockTable = memo((db) => {
  const t = new Map<ID, Map<ID, number>>();
  for (const m of stockMovementsAsc(db)) {
    const w = t.get(m.productId) ?? new Map<ID, number>();
    w.set(m.warehouseId, (w.get(m.warehouseId) ?? 0) + m.qty);
    t.set(m.productId, w);
  }
  return t;
});

export const stockOf = (db: Dataset, productId: ID): number => sum([...(stockTable(db).get(productId)?.values() ?? [])]);

export const stockLevels = memo((db): Record<ID, number> => {
  const out: Record<ID, number> = {};
  for (const p of db.products) out[p.id] = stockOf(db, p.id);
  return out;
});

export const stockByWarehouse = (db: Dataset, productId: ID): { warehouse: Warehouse; qty: number }[] =>
  db.warehouses.map((warehouse) => ({ warehouse, qty: stockTable(db).get(productId)?.get(warehouse.id) ?? 0 }));

/** Quantity per product at the end of `date`. */
export const stockLevelsAsOf = memoBy((db, date): Record<ID, number> => {
  const out: Record<ID, number> = {};
  for (const m of stockMovementsAsc(db)) if (m.date <= date) out[m.productId] = (out[m.productId] ?? 0) + m.qty;
  return out;
});

export type StockStatus = 'in' | 'low' | 'out';
export const stockStatus = (product: Pick<Product, 'lowStockThreshold'>, qty: number): StockStatus =>
  qty <= 0 ? 'out' : qty <= product.lowStockThreshold ? 'low' : 'in';

export interface ProductView {
  product: Product;
  category: Category | null;
  unit: Unit | null;
  stock: number;
  status: StockStatus;
  /** Stock at purchase cost. */
  stockValue: number;
  /** Retail minus purchase price. */
  margin: number;
  /** Margin as a percentage of the retail price. */
  marginPct: number;
}

export const productView = (db: Dataset, p: Product): ProductView => {
  const ix = indexOf(db);
  const stock = stockOf(db, p.id);
  const margin = p.retailPrice - p.purchasePrice;
  return {
    product: p,
    category: ix.categories.get(p.categoryId) ?? null,
    unit: ix.units.get(p.unitId) ?? null,
    stock,
    status: stockStatus(p, stock),
    stockValue: db.persistedInventory ? sum(db.persistedInventory.balances.filter((row) => row.productId === p.id).map((row) => row.valueMinor / 100)) : stock * p.purchasePrice,
    margin,
    marginPct: ratio(margin, p.retailPrice) * 100,
  };
};

export const productViews = memo((db): ProductView[] => db.products.map((p) => productView(db, p)));

const byUrgency = (a: ProductView, b: ProductView) => ratio(a.stock, a.product.lowStockThreshold) - ratio(b.stock, b.product.lowStockThreshold);
/** Active products with 0 < stock ≤ threshold, most urgent first. */
export const lowStockProducts = memo((db): ProductView[] => productViews(db).filter((v) => v.product.status === 'active' && v.status === 'low').sort(byUrgency));
export const outOfStockProducts = memo((db): ProductView[] => productViews(db).filter((v) => v.product.status === 'active' && v.status === 'out'));

export interface InventorySummary {
  /** At purchase cost. */
  totalValue: number;
  retailValue: number;
  productCount: number;
  inStock: number;
  lowStock: number;
  outOfStock: number;
  stockIn: number;
  stockOut: number;
  netMovement: number;
}

const isFlow = (m: StockMovement) => m.type !== 'opening' && m.type !== 'transfer_in' && m.type !== 'transfer_out';

/** Counts cover active products; value covers everything on hand. Movement range defaults to month-to-date. */
export const inventorySummary = (db: Dataset, range: DateRange = periodRange('month')): InventorySummary => {
  const views = productViews(db);
  const active = views.filter((v) => v.product.status === 'active');
  let stockIn = 0;
  let stockOut = 0;
  for (const m of stockMovementsAsc(db)) {
    if (!isFlow(m) || !inRange(m.date, range)) continue;
    if (m.qty > 0) stockIn += m.qty;
    else stockOut -= m.qty;
  }
  return {
    totalValue: sum(views.map((v) => v.stockValue)),
    retailValue: sum(views.map((v) => Math.max(0, v.stock) * v.product.retailPrice)),
    productCount: active.length,
    inStock: active.filter((v) => v.status === 'in').length,
    lowStock: active.filter((v) => v.status === 'low').length,
    outOfStock: active.filter((v) => v.status === 'out').length,
    stockIn,
    stockOut,
    netMovement: stockIn - stockOut,
  };
};

export interface StockTrendPoint { key: string; label: string; stockIn: number; stockOut: number }
const stockTrendCache = memoBy((db, months): StockTrendPoint[] => {
  const n = Number(months) || 6;
  const out: StockTrendPoint[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const start = monthStart(addMonths(DEMO_TODAY, -i));
    out.push({ key: monthKey(start), label: MONTHS_SHORT[Number(start.slice(5, 7)) - 1], stockIn: 0, stockOut: 0 });
  }
  const idx = new Map(out.map((p, i) => [p.key, i]));
  for (const m of stockMovementsAsc(db)) {
    if (!isFlow(m)) continue;
    const p = out[idx.get(monthKey(m.date)) ?? -1];
    if (!p) continue;
    if (m.qty > 0) p.stockIn += m.qty;
    else p.stockOut -= m.qty;
  }
  return out;
});
export const stockTrend = (db: Dataset, months = 6): StockTrendPoint[] => stockTrendCache(db, String(months));

/** Daily closing stock for the last `days` days ending on the demo date, oldest first. */
export const productStockHistory = (db: Dataset, productId: ID, days = 30): { date: ISODate; qty: number }[] => {
  const mine = stockMovementsAsc(db).filter((m) => m.productId === productId);
  const start = addDays(DEMO_TODAY, -(days - 1));
  let qty = sum(mine.filter((m) => m.date < start).map((m) => m.qty));
  const out: { date: ISODate; qty: number }[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(start, i);
    qty += sum(mine.filter((m) => m.date === date).map((m) => m.qty));
    out.push({ date, qty });
  }
  return out;
};

export interface WarehouseSummary {
  warehouse: Warehouse;
  /** Products with units on hand here. */
  productCount: number;
  totalUnits: number;
  /** At purchase cost. */
  stockValue: number;
  lowStock: number;
  outOfStock: number;
}
export const warehouseSummary = (db: Dataset, warehouseId: ID): WarehouseSummary | undefined => {
  const warehouse = indexOf(db).warehouses.get(warehouseId);
  if (!warehouse) return undefined;
  let productCount = 0, totalUnits = 0, stockValue = 0, lowStock = 0, outOfStock = 0;
  for (const p of db.products) {
    const qty = stockTable(db).get(p.id)?.get(warehouseId) ?? 0;
    totalUnits += qty;
    stockValue += db.persistedInventory ? sum(db.persistedInventory.balances.filter((row) => row.productId === p.id && row.warehouseId === warehouseId).map((row) => row.valueMinor / 100)) : qty * p.purchasePrice;
    if (qty > 0) productCount += 1;
    if (p.status !== 'active') continue;
    const s = stockStatus(p, qty);
    if (s === 'low') lowStock += 1;
    if (s === 'out') outOfStock += 1;
  }
  return { warehouse, productCount, totalUnits, stockValue, lowStock, outOfStock };
};
