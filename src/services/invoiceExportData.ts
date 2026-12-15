import { getAccountScope, inReadTransaction, inWriteTransaction } from '@/database/client';
import { invoiceView } from '@/mock/select/documents';
import { readBusinessLogoDataUri } from '@/services/businessLogo';
import type { Dataset, Invoice } from '@/types';
import { todayLocal } from '@/utils/localDate';
import { newUuid } from '@/database/ids';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { invoiceDefaultSelect, publishInvoiceDefault, wakeInvoiceDefaults, type CachedInvoiceDefault } from './invoiceDefaultStore';
import { defaultInvoiceTemplate, invoiceTemplate, type InvoicePrintModel, type InvoiceTemplateId } from './invoicePresentation';

export function readInvoiceTemplates(businessId: string, invoiceId: string) {
  return inReadTransaction(async tx => {
    const rows = await tx.getAllAsync<{ key: string; value_json: string }>(
      'SELECT key,value_json FROM app_settings WHERE business_id=? AND key IN (?,?)',
      businessId, 'invoice_template', 'invoice_template:' + invoiceId);
    const read = (key: string) => {
      try { return invoiceTemplate(JSON.parse(rows.find(row => row.key === key)?.value_json ?? 'null')).id; }
      catch { return defaultInvoiceTemplate; }
    };
    const cached = await tx.getFirstAsync<CachedInvoiceDefault>(invoiceDefaultSelect, businessId);
    return { pending: Boolean(cached?.operation_id), conflict: Boolean(cached?.conflict),
      businessDefault: cached ? invoiceTemplate(cached.queued_template_id ?? cached.pending_template_id ?? cached.template_id).id : read('invoice_template'), override: rows.some(row => row.key === 'invoice_template:' + invoiceId) ? read('invoice_template:' + invoiceId) : null };
  });
}

export async function saveInvoiceTemplate(businessId: string, invoiceId: string | null, value: InvoiceTemplateId | null) {
  if (!invoiceId && getAccountScope()) {
    const membership = useAccountSessionStore.getState().businesses.find(b => b.id === businessId);
    if (membership && (membership.archivedAt || membership.role !== 'owner')) throw new Error('Only the business owner can set the default template.');
    const template = value ?? defaultInvoiceTemplate;
    await inWriteTransaction(tx => tx.runAsync(`INSERT INTO invoice_template_defaults(business_id,pending_template_id,operation_id)
      VALUES (?,?,?) ON CONFLICT(business_id) DO UPDATE SET pending_template_id=COALESCE(invoice_template_defaults.pending_template_id,excluded.pending_template_id),
        operation_id=COALESCE(invoice_template_defaults.operation_id,excluded.operation_id),
        queued_template_id=CASE WHEN invoice_template_defaults.operation_id IS NOT NULL THEN excluded.pending_template_id END,
        queued_operation_id=CASE WHEN invoice_template_defaults.operation_id IS NOT NULL THEN excluded.operation_id END,
        conflict=0`, businessId, template, newUuid()));
    publishInvoiceDefault(businessId);
    wakeInvoiceDefaults();
    return;
  }
  const key = invoiceId ? 'invoice_template:' + invoiceId : 'invoice_template';
  await inWriteTransaction(async tx => {
    if (value === null) await tx.runAsync('DELETE FROM app_settings WHERE business_id=? AND key=?', businessId, key);
    else await tx.runAsync(`INSERT INTO app_settings(key,business_id,value_json,updated_at) VALUES (?,?,?,?)
      ON CONFLICT(key,business_id) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at`,
      key, businessId, JSON.stringify(value), new Date().toISOString());
  });
}

type Profile = {
  name?: string; address?: string; city?: string; phone?: string; email?: string;
  registration_no?: string; ntn?: string; strn?: string;
};
type InvoiceSnapshot = {
  business_snapshot?: Profile & { profile?: Profile };
  party_snapshot?: Profile;
};

export async function localInvoicePrintModel(db: Dataset, invoice: Invoice, language: 'en' | 'ur', date: (iso: string) => string): Promise<InvoicePrintModel> {
  const business = db.business;
  const account = getAccountScope();
  const record = await inReadTransaction(async tx => ({
    captured: account && await tx.getFirstAsync<{ row_json: string }>(`SELECT s.row_json FROM sync_server_records s
      WHERE s.project_url=? AND s.account_id=? AND s.business_id=? AND s.table_name='financial_documents'
      AND json_extract(s.row_json,'$.document_number')=?
      AND s.record_key=json_object('id', COALESCE((SELECT m.cloud_entity_id FROM sync_entity_mappings m
        WHERE m.project_url=s.project_url AND m.account_id=s.account_id AND m.business_id=s.business_id
          AND m.entity_type='invoice' AND m.local_entity_id=?),?))`,
      account.projectUrl, account.userId, business.id, invoice.number, invoice.id, invoice.id),
    header: await tx.getFirstAsync<{ currency_code: string }>('SELECT currency_code FROM invoices WHERE business_id=? AND id=?', business.id, invoice.id),
    lines: await tx.getAllAsync<{ description_snapshot: string; quantity_milli: number; unit_price_minor: number; total_minor: number }>(
      'SELECT description_snapshot,quantity_milli,unit_price_minor,total_minor FROM invoice_items WHERE business_id=? AND invoice_id=? ORDER BY rowid',
      business.id, invoice.id),
  }));
  if (!record.header || record.lines.length !== invoice.items.length) throw new Error('Invoice details are unavailable. Reopen this invoice and try again.');
  const { customer, customerName, totals, paid, balance, status } = invoiceView(db, invoice);
  const details = (...parts: (string | undefined)[]) => parts.filter(Boolean).join('\n');
  const captured = record.captured ? JSON.parse(record.captured.row_json) as InvoiceSnapshot : null;
  const seller = captured?.business_snapshot;
  const sellerProfile = seller?.profile ?? seller;
  const buyer = captured?.party_snapshot;
  const logo = business.logoAttachmentId ? await readBusinessLogoDataUri(business.id, business.logoAttachmentId).catch(() => null) : business.logoUri;
  return {
    business: seller?.name || business.name,
    businessDetails: sellerProfile ? details(sellerProfile.address, sellerProfile.city, sellerProfile.phone, sellerProfile.email, sellerProfile.registration_no, sellerProfile.ntn, sellerProfile.strn)
      : details(business.address, business.city, business.phone, business.email, business.registrationNo, business.ntn, business.strn),
    customer: buyer?.name || (language === 'ur' && !invoice.customerId ? 'نقد گاہک' : customerName),
    customerDetails: buyer ? details(buyer.address, buyer.phone, buyer.email) : details(customer?.address, customer?.phone, customer?.email),
    number: invoice.number, issued: date(invoice.date), due: invoice.dueDate ? date(invoice.dueDate) : undefined,
    terms: invoice.terms, notes: invoice.notes, currency: record.header.currency_code, status,
    lines: record.lines.map(row => ({ name: row.description_snapshot, quantity: row.quantity_milli / 1000, price: row.unit_price_minor / 100, amount: row.total_minor / 100 })),
    subtotal: totals.subtotal, discount: totals.discount, tax: totals.tax, charges: totals.shipping + totals.otherCharges, total: totals.total,
    ...(invoice.state === 'final' ? { paid, balance, asOf: date(todayLocal()) } : {}),
    logo, language, brand: true, currentProfiles: !seller || Boolean(invoice.customerId && !buyer),
  };
}
