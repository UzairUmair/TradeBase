import type {
  AppNotification, AuditRecord, BackupEntry, Dataset, DeviceSession, Employee, ISODate, ISODateTime, SyncConflict,
  SyncHistoryEntry, SyncQueueItem,
} from '@/types';
import { DEMO_TODAY, addDays, diffDays, formatDayMonth, formatMoney } from '@/utils/format';
import {
  invoiceViews, lowStockProducts, outOfStockProducts, periodMetrics, purchaseViews, quotationViews,
} from '../selectors';
import { pad } from '../rng';
import { defaultDevices } from './shared';

export interface Staff {
  employees: Employee[];
  device: string;
  location: string;
}

const at = (date: ISODate, time: string): ISODateTime => `${date}T${time}:00`;
const money = (n: number) => formatMoney(n);
const dayLabel = formatDayMonth;

/**
 * Adds everything that talks about the transactions (alerts, sync state, backups, audit trail) after the
 * documents exist, so every message quotes real records and real derived numbers.
 */
export const withOps = (base: Dataset, staff: Staff): Dataset => {
  const db: Dataset = { ...base, employees: staff.employees, devices: defaultDevices(staff.device, staff.location) };
  const D = (n: number) => addDays(DEMO_TODAY, -n);
  const finals = invoiceViews(db).filter((v) => v.invoice.state === 'final');
  const overdue = finals.filter((v) => v.status === 'overdue').sort((a, b) => b.balance - a.balance);
  const open = purchaseViews(db).filter((v) => v.balance > 0 && v.purchase.state === 'final').sort((a, b) => a.purchase.dueDate.localeCompare(b.purchase.dueDate));
  const upcoming = [...open.filter((v) => v.purchase.dueDate >= DEMO_TODAY), ...open.filter((v) => v.purchase.dueDate < DEMO_TODAY)];
  const low = lowStockProducts(db);
  const out = outOfStockProducts(db);
  const expiring = quotationViews(db).filter((v) => v.status === 'sent' && v.daysLeft >= 0).sort((a, b) => a.daysLeft - b.daysLeft)[0];
  const recurring = db.expenses
    .filter((e) => e.recurring && e.recurring.nextDate >= DEMO_TODAY)
    .sort((a, b) => a.recurring!.nextDate.localeCompare(b.recurring!.nextDate))[0];
  const owner = staff.employees.find((e) => e.role === 'owner')!;
  const salesperson = staff.employees.find((e) => e.role === 'salesperson') ?? owner;
  const manager = staff.employees.find((e) => e.role === 'manager') ?? owner;
  const accountant = staff.employees.find((e) => e.role === 'accountant') ?? owner;
  const users = [owner, manager, salesperson, accountant];

  // ---------- notifications ----------
  const summaryOf = (daysAgo: number, time: string): AppNotification | null => {
    const d = D(daysAgo);
    const m = periodMetrics(db, { from: d, to: d });
    return {
      id: '', type: 'daily_summary', title: `Daily summary — ${dayLabel(d)}`, body: `${money(m.sales)} sales from ${m.invoiceCount} invoices; ${money(m.cashReceived)} received, ${money(m.expenses)} spent.`,
      at: at(d, time), read: false, route: '/reports',
    };
  };
  const overdueNote = (i: number, date: ISODate, time: string): AppNotification | null => {
    const v = overdue[i];
    return v && { id: '', type: 'overdue_invoice', title: `${v.invoice.number} is overdue`, body: `${v.customerName} owes ${money(v.balance)} — ${v.overdueDays} days past due.`, at: at(date, time), read: false, route: `/invoices/${v.invoice.id}`, refNumber: v.invoice.number };
  };
  const lowNote = (i: number, date: ISODate, time: string): AppNotification | null => {
    const v = low[i];
    return v && { id: '', type: 'low_stock', title: `Low stock: ${v.product.name}`, body: `Only ${v.stock} ${v.unit?.short ?? 'pcs'} left (alert level ${v.product.lowStockThreshold}).`, at: at(date, time), read: false, route: `/products/${v.product.id}`, refNumber: v.product.sku };
  };
  const outNote = (i: number, date: ISODate, time: string): AppNotification | null => {
    const v = out[i];
    return v && { id: '', type: 'out_of_stock', title: `Out of stock: ${v.product.name}`, body: 'No stock left in any warehouse. Reorder from your supplier.', at: at(date, time), read: false, route: `/products/${v.product.id}`, refNumber: v.product.sku };
  };
  const upcomingNote = (i: number, date: ISODate, time: string): AppNotification | null => {
    const v = upcoming[i];
    if (!v) return null;
    const days = diffDays(v.purchase.dueDate, DEMO_TODAY);
    return { id: '', type: 'upcoming_payment', title: `Payment due: ${v.supplierName}`, body: `${money(v.balance)} on ${v.purchase.number} ${days > 1 ? `is due in ${days} days` : days === 1 ? 'is due tomorrow' : days === 0 ? 'is due today' : `was due ${-days} ${days === -1 ? 'day' : 'days'} ago`}.`, at: at(date, time), read: false, route: `/purchases/${v.purchase.id}`, refNumber: v.purchase.number };
  };
  const backupCount = 8;
  const raw: (AppNotification | null)[] = [
    overdueNote(0, D(0), '09:12'),
    outNote(0, D(0), '08:30'),
    expiring && { id: '', type: 'expiring_quotation', title: `Quotation ${expiring.quotation.number} expires soon`, body: `${expiring.customerName} — ${money(expiring.totals.total)}, valid for ${expiring.daysLeft} more days.`, at: at(D(0), '08:00'), read: false, route: `/quotations/${expiring.quotation.id}`, refNumber: expiring.quotation.number },
    summaryOf(1, '18:05'),
    upcomingNote(0, D(1), '14:20'),
    lowNote(0, D(1), '10:00'),
    recurring && { id: '', type: 'recurring_expense', title: `${recurring.title} due soon`, body: `Next ${money(recurring.amount)} payment is scheduled for ${dayLabel(recurring.recurring!.nextDate)}.`, at: at(D(1), '09:00'), read: true, route: `/expenses/${recurring.id}`, refNumber: recurring.number },
    { id: '', type: 'sync_complete', title: 'Sync complete', body: `${db.invoices.length + db.payments.length} records are up to date on all devices.`, at: at(D(2), '21:15'), read: true, route: '/backup' },
    summaryOf(2, '18:05'),
    overdueNote(1, D(2), '11:30'),
    lowNote(1, D(2), '08:45'),
    summaryOf(3, '18:05'),
    outNote(1, D(3), '15:10') ?? lowNote(2, D(3), '15:10'),
    { id: '', type: 'backup_status', title: 'Backup completed', body: `Automatic cloud backup finished: ${backupCount} backups kept, latest ${dayLabel(D(3))} 03:00.`, at: at(D(3), '03:05'), read: true, route: '/backup' },
    upcomingNote(1, D(4), '17:40'),
    { id: '', type: 'sync_complete', title: 'Sync complete', body: 'Changes from the counter tablet were merged.', at: at(D(4), '09:30'), read: true, route: '/backup' },
  ];
  const notifications = raw.filter((n): n is AppNotification => !!n).map((n, i) => ({ ...n, id: `ntf-${pad(i + 1, 2)}`, read: i >= 6 }));

  // ---------- sync ----------
  const recentPayments = [...db.payments].filter((p) => p.status === 'completed').sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
  const newestCustomers = [...db.customers].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const syncQueue: SyncQueueItem[] = [
    ...finals.slice(0, 3).map((v, i): SyncQueueItem => ({ id: `sq-inv-${i + 1}`, entity: 'invoice', refNumber: v.invoice.number, summary: `${v.customerName} · ${money(v.totals.total)}`, action: 'create', queuedAt: at(DEMO_TODAY, `09:${10 + i * 7}`) })),
    ...newestCustomers.slice(0, 2).map((c, i): SyncQueueItem => ({ id: `sq-cus-${i + 1}`, entity: 'customer', refNumber: c.code, summary: i === 0 ? `New customer · ${c.name}` : `Credit terms updated · ${c.name}`, action: i === 0 ? 'create' : 'update', queuedAt: at(DEMO_TODAY, `09:${32 + i * 4}`) })),
    ...recentPayments.slice(0, 3).map((p, i): SyncQueueItem => ({ id: `sq-pay-${i + 1}`, entity: 'payment', refNumber: p.number, summary: `${p.direction === 'in' ? 'Received' : 'Paid'} ${money(p.amount)}`, action: 'create', queuedAt: at(DEMO_TODAY, `09:${44 + i * 3}`) })),
  ];

  const kinds: SyncHistoryEntry['kind'][] = ['auto_sync', 'auto_sync', 'manual_sync', 'auto_backup', 'auto_sync', 'manual_backup', 'auto_sync', 'auto_backup', 'auto_sync', 'restore', 'auto_sync', 'auto_backup'];
  const syncHistory: SyncHistoryEntry[] = kinds.map((kind, i) => {
    const day = Math.floor(i / 2);
    const result: SyncHistoryEntry['result'] = i === 4 ? 'conflicts' : i === 7 ? 'failed' : 'success';
    const backup = kind.includes('backup');
    return {
      id: `sh-${pad(i + 1, 2)}`,
      kind,
      result,
      at: at(D(day), i % 2 ? '18:20' : '08:40'),
      detail: result === 'failed' ? 'No network connection — will retry automatically.' : result === 'conflicts' ? '3 records changed on two devices.' : kind === 'restore' ? 'Restored from the latest cloud backup.' : backup ? 'Backup uploaded to cloud storage.' : 'All changes uploaded and downloaded.',
      records: result === 'failed' ? 0 : backup || kind === 'restore' ? 700 + i * 23 : 4 + (i * 5) % 17,
    };
  });

  const cust = db.customers.find((c) => c.status === 'active') ?? db.customers[0];
  const prod = db.products.find((p) => p.status === 'active');
  const invForConflict = finals.find((v) => v.customer);
  const syncConflicts: SyncConflict[] = [];
  if (cust) syncConflicts.push({ id: 'sc-1', entity: 'customer', refNumber: cust.code, field: 'Phone number', thisDevice: cust.phone, otherDevice: '+92 300 5559900', otherDeviceName: db.devices[1].device, at: at(D(1), '16:42') });
  if (prod) syncConflicts.push({ id: 'sc-2', entity: 'product', refNumber: prod.sku, field: 'Retail price', thisDevice: money(prod.retailPrice), otherDevice: money(prod.retailPrice + 30), otherDeviceName: db.devices[2].device, at: at(D(1), '12:15') });
  if (invForConflict) syncConflicts.push({ id: 'sc-3', entity: 'invoice', refNumber: invForConflict.invoice.number, field: 'Due date', thisDevice: invForConflict.invoice.dueDate, otherDevice: addDays(invForConflict.invoice.dueDate, 7), otherDeviceName: db.devices[1].device, at: at(D(0), '07:55') });

  const recordCount = db.invoices.length + db.purchases.length + db.payments.length + db.expenses.length + db.customers.length + db.products.length;
  const backups: BackupEntry[] = Array.from({ length: backupCount }, (_, i): BackupEntry => ({
    id: `bk-${pad(i + 1, 2)}`,
    at: i === 2 ? at(D(2), '19:10') : i === 6 ? at(D(8), '18:45') : at(D(i < 2 ? i + 1 : i < 6 ? i : i + 1), '03:00'),
    sizeMb: Math.round((5.8 - i * 0.12) * 10) / 10,
    kind: i === 2 || i === 6 ? 'manual' : 'auto',
    location: i === 6 ? 'device' : 'cloud',
    records: recordCount - i * 6,
  })).sort((a, b) => b.at.localeCompare(a.at));

  // ---------- audit trail ----------
  const audit: AuditRecord[] = [];
  const push = (a: Omit<AuditRecord, 'id'>) => audit.push({ ...a, id: '' });
  const who = (i: number) => users[i % users.length].id;
  finals.slice(0, 6).forEach((v, i) => push({ action: 'invoice_created', refNumber: v.invoice.number, refRoute: `/invoices/${v.invoice.id}`, userId: who(i + 2), at: at(v.invoice.date, `1${i % 6}:${10 + i * 7}`), description: `Created invoice ${v.invoice.number} for ${v.customerName} (${money(v.totals.total)}).` }));
  invoiceViews(db).filter((v) => v.invoice.state === 'cancelled').slice(0, 2).forEach((v, i) => push({ action: 'invoice_cancelled', refNumber: v.invoice.number, refRoute: `/invoices/${v.invoice.id}`, userId: manager.id, at: at(v.invoice.date, `17:${20 + i * 9}`), description: `Cancelled invoice ${v.invoice.number} — customer changed the order.` }));
  recentPayments.slice(0, 5).forEach((p, i) => push({ action: 'payment_received', refNumber: p.number, refRoute: `/payments/${p.id}`, userId: who(i + 3), at: at(p.date, `1${(i + 1) % 8}:${20 + i * 6}`), description: `${p.direction === 'in' ? 'Recorded receipt' : 'Recorded payment'} ${p.number} for ${money(p.amount)}.` }));
  purchaseViews(db).filter((v) => v.purchase.state === 'final').slice(0, 3).forEach((v, i) => push({ action: 'purchase_recorded', refNumber: v.purchase.number, refRoute: `/purchases/${v.purchase.id}`, userId: who(1 + i), at: at(v.purchase.date, `10:${15 + i * 11}`), description: `Recorded purchase ${v.purchase.number} from ${v.supplierName} (${money(v.totals.total)}).` }));
  [...db.expenses].sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number)).slice(0, 4).forEach((e, i) => push({ action: 'expense_added', refNumber: e.number, refRoute: `/expenses/${e.id}`, userId: who(i + 1), at: at(e.date, `1${3 + (i % 4)}:${5 + i * 12}`), description: `Added expense "${e.title}" for ${money(e.amount)}.` }));
  [...db.stockAdjustments].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3).forEach((a, i) => push({ action: 'stock_adjusted', refNumber: a.number, refRoute: `/products/${a.productId}`, userId: a.userId, at: at(a.date, `1${1 + i}:40`), description: `Adjusted stock by ${a.qty > 0 ? '+' : ''}${a.qty} (${a.reason.replace('_', ' ')}).`, changes: [{ field: 'Quantity', before: String(0), after: `${a.qty > 0 ? '+' : ''}${a.qty}` }] }));
  db.customers.filter((c) => c.status === 'active').slice(0, 3).forEach((c, i) => push({ action: 'customer_edited', refNumber: c.code, refRoute: `/customers/${c.id}`, userId: who(i), at: at(D(i + 1), `15:${10 + i * 15}`), description: `Edited customer ${c.name}.`, changes: i === 0 ? [{ field: 'Credit limit', before: money(Math.max(0, c.creditLimit - 100000)), after: money(c.creditLimit) }] : i === 1 ? [{ field: 'Credit days', before: `${Math.max(0, c.creditDays - 15)} days`, after: `${c.creditDays} days` }] : [{ field: 'Phone', before: '+92 300 5550000', after: c.phone }] }));
  db.products.filter((p) => p.status === 'active').slice(0, 3).forEach((p, i) => push({ action: 'product_updated', refNumber: p.sku, refRoute: `/products/${p.id}`, userId: who(i + 1), at: at(D(i + 2), `12:${20 + i * 10}`), description: `Updated product ${p.name}.`, changes: [{ field: 'Retail price', before: money(Math.round((p.retailPrice * 0.95) / 5) * 5), after: money(p.retailPrice) }] }));
  push({ action: 'settings_changed', refNumber: 'Settings', refRoute: '/settings', userId: owner.id, at: at(D(3), '09:50'), description: 'Changed invoice settings.', changes: [{ field: 'Invoice terms', before: 'Payment within 15 days', after: db.business.terms }] });
  push({ action: 'settings_changed', refNumber: 'Settings', refRoute: '/settings', userId: owner.id, at: at(D(5), '10:05'), description: 'Turned on low-stock alerts.', changes: [{ field: 'Low-stock alerts', before: 'Off', after: 'On' }] });
  audit.sort((a, b) => b.at.localeCompare(a.at));

  return { ...db, notifications, syncQueue, syncHistory, syncConflicts, backups, audit: audit.map((a, i) => ({ ...a, id: `au-${pad(i + 1, 2)}` })), };
};
