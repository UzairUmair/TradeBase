import type { Dataset } from '@/types';
import { docTotals } from '@/utils/calc';
import { invoiceBalance, invoicePaid, purchaseBalance } from '@/mock/select/documents';
import { returnValue } from '@/mock/select/core';

export type DocumentKind = 'invoice' | 'quotation' | 'purchase' | 'payment' | 'return';
export const escapeHtml = (text: unknown): string => String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function tableDocument(title: string, businessName: string, columns: readonly string[], rows: readonly (readonly (string | number)[])[], notes = '', logo?: string | null): string {
  const logoHtml = logo && /^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.test(logo)
    ? `<img alt="" style="max-width:150px;max-height:75px;object-fit:contain" src="${escapeHtml(logo)}">` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>
  @page{size:A4;margin:16mm}body{font-family:Arial,sans-serif;color:#142d25;margin:24px;font-size:12px}h1{color:#087f5b;font-size:26px;margin-bottom:8px}h2{font-size:20px}table{width:100%;border-collapse:collapse;margin:24px 0}th,td{text-align:left;padding:10px 8px;border-bottom:1px solid #dce8e1;white-space:pre-wrap;overflow-wrap:anywhere}th{background:#e8f5ee}tr{break-inside:avoid}p{white-space:pre-wrap;line-height:1.6}.footer{color:#667b71;font-size:10px;margin-top:24px}</style></head><body>${logoHtml}<h1>${escapeHtml(businessName)}</h1><h2>${escapeHtml(title)}</h2><table><thead><tr>${columns.map(c => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table><p>${escapeHtml(notes)}</p><p class="footer">TradeBase · Local records · Business and party contact details reflect their current profiles.</p></body></html>`;
}

export function businessDocument(db: Dataset, kind: DocumentKind, id: string, logo?: string | null): { name: string; html: string } {
  const money = (value: number) => `${db.business.currency} ${value.toFixed(2)}`;
  const doc = kind === 'invoice' ? db.invoices.find(d => d.id === id) : kind === 'quotation' ? db.quotations.find(d => d.id === id) : kind === 'purchase' ? db.purchases.find(d => d.id === id) : undefined;
  if (doc) {
    const party = 'supplierId' in doc ? db.suppliers.find(p => p.id === doc.supplierId) : db.customers.find(p => p.id === doc.customerId);
    const totals = docTotals(doc);
    const rows: (string | number)[][] = doc.items.map(item => [item.name, item.qty, money(item.unitPrice), `${item.discountPct}%`]);
    rows.push(['Subtotal', '', money(totals.subtotal), ''], ['Discount', '', money(totals.discount), ''], ['Tax', '', money(totals.tax), ''], ['Shipping and charges', '', money(totals.shipping + totals.otherCharges), ''], ['Total', '', money(totals.total), '']);
    if (kind === 'invoice' && 'customerId' in doc && 'state' in doc) rows.push(['Paid', '', money(invoicePaid(db, doc.id)), ''], ['Balance', '', money(invoiceBalance(db, doc)), '']);
    if ('supplierId' in doc) rows.push(['Balance', '', money(purchaseBalance(db, doc)), '']);
    const notes = [`Date: ${doc.date}`, party ? `${party.name}\n${party.address}\n${party.phone}\n${party.email}` : 'Walk-in customer', 'dueDate' in doc ? `Due: ${doc.dueDate}` : `Valid until: ${doc.validUntil}`, doc.notes, 'terms' in doc ? doc.terms : ''].filter(Boolean).join('\n\n');
    return { name: `${doc.number}.pdf`, html: tableDocument(`${kind[0]!.toUpperCase()}${kind.slice(1)} ${doc.number}`, db.business.name, ['Description', 'Quantity', 'Unit price / totals', 'Line discount'], rows, notes, logo) };
  }
  if (kind === 'payment') {
    const payment = db.payments.find(p => p.id === id);
    if (payment) {
      const party = (payment.partyType === 'supplier' || (!payment.partyType && payment.direction === 'out') ? db.suppliers : db.customers).find(p => p.id === payment.partyId);
      const rows = [['Date', payment.date], ['Party', party?.name ?? 'Walk-in customer'], ['Direction', payment.direction === 'in' ? 'Received' : 'Paid'], ['Amount', money(payment.amount)], ['Account', db.accounts.find(a => a.id === payment.accountId)?.name ?? ''], ['Status', payment.status], ...payment.allocations.map(a => ['Allocation', `${db.invoices.find(i => i.id === a.docId)?.number ?? db.purchases.find(p => p.id === a.docId)?.number ?? a.docId}: ${money(a.amount)}`])];
      return { name: `${payment.number}.pdf`, html: tableDocument(`${payment.kind === 'refund' ? 'Refund receipt' : 'Payment receipt'} ${payment.number}`, db.business.name, ['Field', 'Value'], rows, payment.note) };
    }
  }
  if (kind === 'return') {
    const returned = db.returns.find(r => r.id === id);
    if (returned) return { name: `${returned.number}.pdf`, html: tableDocument(`${returned.type === 'purchase' ? 'Supplier' : 'Customer'} credit note ${returned.number}`, db.business.name, ['Item', 'Quantity', 'Stock treatment'], [...returned.items.map(item => [item.name, item.qty, returned.type === 'purchase' ? 'Returned to supplier' : item.restock ? 'Restocked' : 'Not restocked']), ['Total credit', money(returnValue(returned)), '']], `Date: ${returned.date}\nCredit notes do not imply a cash refund. Cash settlements appear as separate refund receipts.`) };
  }
  throw new Error('Document is unavailable in this business.');
}
