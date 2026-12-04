import type {
  Account, Category, Customer, Dataset, Employee, ExpenseCategory, ID, Invoice, Payment, Product, Purchase,
  ReturnDoc, Service, Supplier, Unit, Warehouse,
} from '@/types';
import { returnTotals } from '@/utils/calc';

/** Caches a selector per dataset object identity; datasets are immutable snapshots. */
export const memo = <R>(fn: (db: Dataset) => R): ((db: Dataset) => R) => {
  const cache = new WeakMap<Dataset, R>();
  return (db) => {
    if (!cache.has(db)) cache.set(db, fn(db));
    return cache.get(db)!;
  };
};

/** Same, keyed by a string argument (range, id, ...). */
export const memoBy = <R>(fn: (db: Dataset, key: string) => R): ((db: Dataset, key: string) => R) => {
  const cache = new WeakMap<Dataset, Map<string, R>>();
  return (db, key) => {
    let m = cache.get(db);
    if (!m) cache.set(db, (m = new Map()));
    if (!m.has(key)) m.set(key, fn(db, key));
    return m.get(key)!;
  };
};

const byId = <T extends { id: ID }>(items: T[]): Map<ID, T> => new Map(items.map((i) => [i.id, i]));

export const returnValue = (r: ReturnDoc): number => r.postedTotalMinor !== undefined ? r.postedTotalMinor / 100 : returnTotals(r.items, r.taxRate).total;

export interface Index {
  customers: Map<ID, Customer>;
  suppliers: Map<ID, Supplier>;
  products: Map<ID, Product>;
  services: Map<ID, Service>;
  accounts: Map<ID, Account>;
  warehouses: Map<ID, Warehouse>;
  categories: Map<ID, Category>;
  expenseCategories: Map<ID, ExpenseCategory>;
  units: Map<ID, Unit>;
  employees: Map<ID, Employee>;
  invoices: Map<ID, Invoice>;
  purchases: Map<ID, Purchase>;
  returns: Map<ID, ReturnDoc>;
  payments: Map<ID, Payment>;
  /** Completed allocations per invoice / purchase id. */
  paidByDoc: Map<ID, number>;
  paymentsByDoc: Map<ID, Payment[]>;
  /** Return value per original document, all settlements / balance-settled only. */
  returnedByDoc: Map<ID, number>;
  balanceReturnedByDoc: Map<ID, number>;
}

export const indexOf = memo((db): Index => {
  const paidByDoc = new Map<ID, number>();
  const paymentsByDoc = new Map<ID, Payment[]>();
  for (const p of db.payments) {
    for (const a of p.allocations) {
      paymentsByDoc.set(a.docId, [...(paymentsByDoc.get(a.docId) ?? []), p]);
      if (p.status === 'completed') paidByDoc.set(a.docId, (paidByDoc.get(a.docId) ?? 0) + a.amount);
    }
  }
  const returnedByDoc = new Map<ID, number>();
  const balanceReturnedByDoc = new Map<ID, number>();
  for (const r of db.returns) {
    const v = returnValue(r);
    returnedByDoc.set(r.originalId, (returnedByDoc.get(r.originalId) ?? 0) + v);
    if (r.settlement === 'balance') balanceReturnedByDoc.set(r.originalId, (balanceReturnedByDoc.get(r.originalId) ?? 0) + v);
  }
  return {
    customers: byId(db.customers),
    suppliers: byId(db.suppliers),
    products: byId(db.products),
    services: byId(db.services),
    accounts: byId(db.accounts),
    warehouses: byId(db.warehouses),
    categories: byId(db.categories),
    expenseCategories: byId(db.expenseCategories),
    units: byId(db.units),
    employees: byId(db.employees),
    invoices: byId(db.invoices),
    purchases: byId(db.purchases),
    returns: byId(db.returns),
    payments: byId(db.payments),
    paidByDoc,
    paymentsByDoc,
    returnedByDoc,
    balanceReturnedByDoc,
  };
});

export const WALK_IN_LABEL = 'Walk-in customer';
