import type { InvoiceTemplateId } from './invoicePresentation';

export interface CachedInvoiceDefault {
  template_id: InvoiceTemplateId | null;
  revision: number;
  pending_template_id: InvoiceTemplateId | null;
  operation_id: string | null;
  queued_template_id: InvoiceTemplateId | null;
  queued_operation_id: string | null;
  conflict: number;
}

export const invoiceDefaultSelect = 'SELECT template_id,revision,pending_template_id,operation_id,queued_template_id,queued_operation_id,conflict FROM invoice_template_defaults WHERE business_id=?';

const watchers = new Map<string, Set<() => void>>();
const wakeListeners = new Set<() => void>();
export function wakeInvoiceDefaults() { wakeListeners.forEach(listener => listener()); }
export function subscribeInvoiceDefaultWake(listener: () => void) {
  wakeListeners.add(listener);
  return () => { wakeListeners.delete(listener); };
}
export const watchedInvoiceDefaults = () => [...watchers.keys()];
export function publishInvoiceDefault(businessId: string) { watchers.get(businessId)?.forEach(listener => listener()); }
export function watchInvoiceDefault(businessId: string, listener: () => void) {
  const listeners = watchers.get(businessId) ?? new Set();
  watchers.set(businessId, listeners);
  listeners.add(listener);
  wakeInvoiceDefaults();
  return () => {
    listeners.delete(listener);
    if (!listeners.size) watchers.delete(businessId);
  };
}
