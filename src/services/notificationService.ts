import { inWriteTransaction } from '@/database/client';
import type { AppNotification, Dataset } from '@/types';
import { invoiceViews, purchaseViews } from '@/mock/select/documents';
import { productViews } from '@/mock/select/inventory';
import { addDays } from '@/utils/format';
import { todayLocal } from '@/utils/localDate';

/** In-app reminders from persisted records; this does not schedule OS notifications. */
export function localNotifications(dataset: Dataset, readIds: ReadonlySet<string>): AppNotification[] {
  const today = todayLocal();
  const notifications: AppNotification[] = [];
  const add = (n: Omit<AppNotification, 'at' | 'read'>) => notifications.push({ ...n, at: `${today}T00:00:00`, read: readIds.has(n.id) });
  for (const view of invoiceViews(dataset)) if (view.balance > 0 && view.invoice.dueDate <= addDays(today, 7)) {
    add({ id: `invoice:${view.invoice.id}:${view.invoice.dueDate}`, type: view.invoice.dueDate < today ? 'overdue_invoice' : 'upcoming_payment', title: `${view.invoice.number}: ${view.invoice.dueDate < today ? 'overdue' : 'due soon'}`, body: `${view.customerName} · ${dataset.business.currency} ${view.balance.toFixed(2)} due ${view.invoice.dueDate}`, route: `/invoices/${view.invoice.id}`, refNumber: view.invoice.number });
  }
  for (const view of purchaseViews(dataset)) if (view.balance > 0 && view.purchase.dueDate <= addDays(today, 7)) {
    add({ id: `purchase:${view.purchase.id}:${view.purchase.dueDate}`, type: 'upcoming_payment', title: `${view.purchase.number}: supplier payment due`, body: `${view.supplierName} · ${dataset.business.currency} ${view.balance.toFixed(2)} due ${view.purchase.dueDate}`, route: `/purchases/${view.purchase.id}`, refNumber: view.purchase.number });
  }
  for (const view of productViews(dataset)) if (view.product.tracksInventory !== false && (view.status === 'out' || view.status === 'low')) {
    add({ id: `stock:${view.product.id}:${view.status}`, type: view.status === 'out' ? 'out_of_stock' : 'low_stock', title: `${view.product.name}: ${view.status === 'out' ? 'out of stock' : 'low stock'}`, body: `${view.stock} units on hand. Low-stock threshold: ${view.product.lowStockThreshold}.`, route: `/products/${view.product.id}` });
  }
  return notifications;
}

export async function markNotificationsRead(businessId: string, ids: readonly string[]): Promise<void> {
  await inWriteTransaction(async tx => {
    if (!await tx.getFirstAsync('SELECT id FROM businesses WHERE id=? AND archived_at IS NULL', businessId)) throw new Error('Business is unavailable.');
    const now = new Date().toISOString();
    for (const id of new Set(ids)) {
      if (!id || id.length > 200) throw new Error('Invalid notification identifier.');
      await tx.runAsync(`INSERT INTO business_settings (business_id,key,value_json,updated_at) VALUES (?,?,'true',?) ON CONFLICT(business_id,key) DO UPDATE SET value_json='true',updated_at=excluded.updated_at`, businessId, `notification.read:${id}`, now);
    }
  });
}
