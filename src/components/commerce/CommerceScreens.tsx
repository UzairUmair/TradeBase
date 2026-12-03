import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { AppButton, AppHeader, AppText, AppTextInput, Card, ScreenContainer, StickyFooter } from '@/components/ui';
import { useData, useDataActions, useFormatters, newId } from '@/hooks/useData';
import { customerSummary, customerLedger, invoiceView } from '@/mock';
import { docTotals, lineTotal } from '@/utils/calc';
import { DEMO_TODAY } from '@/utils/format';
import { spacing } from '@/theme';
import { DocumentPreview, InvoiceDocument, QuotationDocument, ThermalReceipt, StatementDocument, toDocBusiness, toDocLines } from '@/components/documents';
import type { Invoice, LineItem } from '@/types';

const go = (path: string) => router.push(path as Href);
function Page({ title, children, root = false, footer }: { title: string; children: ReactNode; root?: boolean; footer?: ReactNode }) {
  return <ScreenContainer header={<AppHeader title={title} variant={root ? 'root' : 'stack'} />} inTabs={root} footer={footer}>
    <AppText variant="caption" color="textSecondary">Demo workspace · changes last for this session only</AppText>{children}
  </ScreenContainer>;
}
function Row({ title, detail, onPress }: { title: string; detail?: string; onPress?: () => void }) {
  return <Card onPress={onPress} accessibilityLabel={title}><AppText variant="bodyMedium">{title}</AppText>{detail ? <AppText color="textSecondary">{detail}</AppText> : null}</Card>;
}
function Empty() { return <Row title="Nothing here yet" detail="Create a record or try a different search." />; }

export function SalesScreen() {
  const db = useData(); const { money } = useFormatters();
  const views = db.invoices.filter(i => i.state === 'final').map(i => invoiceView(db, i));
  return <Page title="Sales" root>
    <Card tone="mint"><AppText variant="h3">{money(views.reduce((s, v) => s + v.totals.total, 0))}</AppText><AppText>Finalized sales · all dates</AppText><AppText color="textSecondary">Outstanding {money(views.reduce((s, v) => s + v.balance, 0))}</AppText></Card>
    <AppButton label="Create invoice" onPress={() => go('/invoices/new')} />
    <Row title="Point of sale" detail="Build a cart and record a cash sale" onPress={() => go('/pos')} />
    <Row title="Invoices" detail={`${db.invoices.length} documents`} onPress={() => go('/invoices')} />
    <Row title="Quotations" detail={`${db.quotations.length} proposals`} onPress={() => go('/quotations')} />
    <Row title="Customers" detail={`${db.customers.length} customers and their ledgers`} onPress={() => go('/customers')} />
    <AppText variant="h3">Recent invoices</AppText>{db.invoices.slice(0, 5).map(i => <Row key={i.id} title={i.number} detail={`${invoiceView(db, i).customerName} · ${money(docTotals(i).total)}`} onPress={() => go(`/invoices/${i.id}`)} />)}
  </Page>;
}
export function DocumentList({ quotation = false }: { quotation?: boolean }) {
  const db = useData(); const { money } = useFormatters(); const [search, setSearch] = useState(''); const [filter, setFilter] = useState('all');
  const base = quotation ? '/quotations' : '/invoices';
  const docs = quotation ? db.quotations : db.invoices;
  const rows = docs.filter(d => `${d.number} ${db.customers.find(c => c.id === d.customerId)?.name ?? 'Walk-in customer'}`.toLowerCase().includes(search.toLowerCase())).filter(d => filter === 'all' || ('state' in d ? invoiceView(db, d).balance > 0 : d.status === 'draft'));
  return <Page title={quotation ? 'Quotations' : 'Invoices'}><AppButton label={quotation ? 'New quotation' : 'New invoice'} onPress={() => go(`${base}/new`)} /><AppTextInput label="Search" placeholder="Number or customer" value={search} onChangeText={setSearch} />
    <AppButton variant="secondary" label={filter === 'all' ? (quotation ? 'Show drafts' : 'Show outstanding') : 'Show all'} onPress={() => setFilter(filter === 'all' ? 'filtered' : 'all')} />
    {rows.length ? rows.map(d => <Row key={d.id} title={d.number} detail={`${db.customers.find(c => c.id === d.customerId)?.name ?? 'Walk-in customer'} · ${money(docTotals(d).total)} · ${'state' in d ? invoiceView(db, d).status : d.status}`} onPress={() => go(`${base}/${d.id}`)} />) : <Empty />}</Page>;
}
export function DocumentDetail({ quotation = false, mode = 'detail' }: { quotation?: boolean; mode?: 'detail' | 'preview' | 'activity' | 'receipt' }) {
  const { id } = useLocalSearchParams<{ id: string }>(); const db = useData(); const actions = useDataActions(); const { money, date } = useFormatters();
  const d = quotation ? db.quotations.find(q => q.id === id) : db.invoices.find(i => i.id === id);
  if(!d) return <Page title="Document not found"><Empty /><AppButton label="View invoices" onPress={() => go('/invoices')} /></Page>;
  const totals = docTotals(d); const v = 'state' in d ? invoiceView(db, d) : null;
  const documentProps = { business: toDocBusiness(db.business), customer: db.customers.find(c => c.id === d.customerId) ?? { name: 'Walk-in customer' }, number: d.number, date: d.date, lines: toDocLines(d.items), totals, notes: d.notes, terms: d.terms, currency: db.business.currency, taxRate: d.taxRate };
  const convert = () => {
    if(!('status' in d) || d.convertedInvoiceId || !db.warehouses[0]) return;
    const invoice: Invoice = { ...d, id: newId('inv'), number: `INV-${db.invoices.length + 1001}`, dueDate: d.validUntil, warehouseId: db.warehouses[0].id, state: 'final', template: 'classic', source: 'invoice' };
    actions.add('invoices', invoice); actions.update('quotations', d.id, { status: 'converted', convertedInvoiceId: invoice.id }); go(`/invoices/${invoice.id}`);
  };
  return <Page title={mode === 'receipt' ? 'Sale receipt' : d.number}>
    <Card tone="mint"><AppText variant="h3">{money(totals.total)}</AppText><AppText>{v?.customerName ?? db.customers.find(c => c.id === d.customerId)?.name}</AppText><AppText>{date(d.date)} · {v?.status ?? ('status' in d ? d.status : '')}</AppText></Card>
    {mode === 'preview' && <DocumentPreview watermark="DEMO">{'state' in d && v ? <InvoiceDocument {...documentProps} template={d.template} dueDate={d.dueDate} paid={v.paid} balance={v.balance} statusLabel={v.status} /> : 'validUntil' in d ? <QuotationDocument {...documentProps} validUntil={d.validUntil} statusLabel={d.status} /> : null}</DocumentPreview>}
    {mode === 'receipt' && v && <DocumentPreview size="thermal80"><ThermalReceipt {...documentProps} width={80} received={v.paid} change={0} method="Cash" customerName={v.customerName} footerNote="Demo receipt — no real payment processed" /></DocumentPreview>}
    {mode === 'activity' ? <><Row title="Document created" detail={`${date(d.date)} · ${d.number}`} />{db.payments.filter(p => p.allocations.some(a => a.docId === d.id)).map(p => <Row key={p.id} title={p.number} detail={`${date(p.date)} · ${money(p.amount)} · ${p.status}`} />)}</> : <>
      {d.items.map(i => <Row key={i.id} title={i.name} detail={`${i.qty} × ${money(i.unitPrice)}${i.discountPct ? ` · ${i.discountPct}% discount` : ''} = ${money(lineTotal(i))}`} />)}
      <Card><AppText>Subtotal: {money(totals.subtotal)}</AppText><AppText>Discount: {money(totals.discount)}</AppText><AppText>Tax ({d.taxRate}%): {money(totals.tax)}</AppText><AppText>Shipping and charges: {money(totals.shipping + totals.otherCharges)}</AppText><AppText variant="h3">Total: {money(totals.total)}</AppText>{v && <><AppText>Paid: {money(v.paid)}</AppText><AppText>Balance due: {money(v.balance)}</AppText></>}</Card>
      {d.notes ? <Row title="Notes" detail={d.notes} /> : null}{d.terms ? <Row title="Terms" detail={d.terms} /> : null}
    </>}
    {mode === 'detail' && <><AppButton variant="secondary" label="Document preview" onPress={() => go(`/${quotation ? 'quotations' : 'invoices'}/${d.id}/preview`)} />{!quotation && <AppButton variant="secondary" label="Activity" onPress={() => go(`/invoices/${d.id}/activity`)} />}</>}
    {'status' in d && !['converted', 'rejected', 'expired'].includes(d.status) && <AppButton label="Convert to invoice" disabled={!db.warehouses.length} onPress={convert} />}
    {'status' in d && d.convertedInvoiceId && <AppButton label="View converted invoice" onPress={() => go(`/invoices/${d.convertedInvoiceId}`)} />}
  </Page>;
}

export function DocumentComposer({ quotation = false, pos = false }: { quotation?: boolean; pos?: boolean }) {
  const db = useData(); const actions = useDataActions(); const { money } = useFormatters();
  const [choosingCustomer, setChoosingCustomer] = useState(false); const [customerSearch, setCustomerSearch] = useState('');
  const [items, setItems] = useState<LineItem[]>([]); const [customer, setCustomer] = useState<string | null>(null); const [search, setSearch] = useState('');
  const [discount, setDiscount] = useState('0'); const [tax, setTax] = useState('0'); const [notes, setNotes] = useState(''); const [error, setError] = useState(''); const [saved, setSaved] = useState(false);
  const priced = { items, discountPct: Number(discount), taxRate: Number(tax), shipping: 0, otherCharges: 0 }; const total = docTotals(priced).total;
  const add = (id: string) => { const p = db.products.find(p => p.id === id); if(!p) return; setItems(old => old.some(i => i.refId === id) ? old.map(i => i.refId === id ? { ...i, qty: i.qty + 1 } : i) : [...old, { id: newId('line'), kind: 'product', refId: p.id, name: p.name, sku: p.sku, qty: 1, unitPrice: p.retailPrice, discountPct: 0 }]); };
  const save = () => {
    if(saved) return;
    if(!items.length || !Number.isFinite(total) || total <= 0 || !discount.trim() || !tax.trim() || Number(discount) < 0 || Number(discount) > 100 || Number(tax) < 0 || Number(tax) > 100) { setError('Add items and enter tax and discount between 0 and 100.'); return; }
    if(quotation && !customer) { setError('Select a customer for this quotation.'); return; }
    if(!quotation && !db.warehouses.length) { setError('A warehouse is required to create a sale.'); return; }
    const account = db.accounts.find(a => a.type === 'cash');
    if(pos && !account) { setError('A cash account is required to record this sale.'); return; }
    const id = newId(quotation ? 'quote' : 'inv'); setSaved(true);
    if(quotation) { actions.add('quotations', { ...priced, id, number: `QUO-${db.quotations.length + 1001}`, customerId: customer!, date: DEMO_TODAY, validUntil: DEMO_TODAY, notes, terms: '', status: 'draft' }); router.replace(`/quotations/${id}` as Href); return; }
    actions.add('invoices', { ...priced, id, number: `INV-${db.invoices.length + 1001}`, customerId: customer, date: DEMO_TODAY, dueDate: DEMO_TODAY, warehouseId: db.warehouses[0].id, notes, terms: '', state: 'final', template: 'classic', source: pos ? 'pos' : 'invoice' });
    if(pos && account) actions.add('payments', { id: newId('pay'), number: `PAY-${db.payments.length + 1001}`, direction: 'in', partyId: customer, date: DEMO_TODAY, amount: total, method: 'cash', accountId: account.id, allocations: [{ docId: id, amount: total }], note: 'Demo point-of-sale payment', status: 'completed' });
    router.replace({ pathname: pos ? '/pos/receipt' : '/invoices/success', params: { id } } as Href);
  };
  return <Page title={pos ? 'Point of sale' : quotation ? 'New quotation' : 'New invoice'} footer={<StickyFooter><AppButton label={pos ? 'Complete cash sale' : quotation ? 'Save quotation' : 'Create invoice'} disabled={saved || !items.length} onPress={save} /></StickyFooter>}>
    <Row title={db.customers.find(c => c.id === customer)?.name ?? 'Walk-in customer'} detail="Tap to select a customer" onPress={() => setChoosingCustomer(!choosingCustomer)} />
    {choosingCustomer && <><AppTextInput label="Find customer" value={customerSearch} onChangeText={setCustomerSearch} /><AppButton variant="secondary" label="Walk-in customer" onPress={() => { setCustomer(null); setChoosingCustomer(false); }} />{db.customers.filter(c => c.status === 'active' && c.name.toLowerCase().includes(customerSearch.toLowerCase())).map(c => <Row key={c.id} title={c.name} detail={c.phone} onPress={() => { setCustomer(c.id); setChoosingCustomer(false); }} />)}</>}
    <AppTextInput label="Find products" value={search} onChangeText={setSearch} placeholder="Name or SKU" />
    {db.products.filter(p => p.status === 'active' && `${p.name} ${p.sku}`.toLowerCase().includes(search.toLowerCase())).slice(0, search ? 30 : 5).map(p => <Row key={p.id} title={`Add ${p.name}`} detail={money(p.retailPrice)} onPress={() => add(p.id)} />)}
    <AppText variant="caption" color="textSecondary">Search to find more products. Tap a product to add it.</AppText>
    <AppText variant="h3">Cart · {items.reduce((s, i) => s + i.qty, 0)} items</AppText>{!items.length && <Empty />}
    {items.map(i => <Card key={i.id}><AppText>{i.name} · {money(lineTotal(i))}</AppText><View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}><AppButton label="−" accessibilityLabel={`Remove one ${i.name}`} variant="secondary" size="sm" onPress={() => setItems(old => old.map(x => x.id === i.id ? { ...x, qty: x.qty - 1 } : x).filter(x => x.qty > 0))} /><AppText>{i.qty}</AppText><AppButton label="+" accessibilityLabel={`Add one ${i.name}`} variant="secondary" size="sm" onPress={() => add(i.refId)} /></View></Card>)}
    <AppTextInput label="Discount (%)" keyboardType="decimal-pad" value={discount} onChangeText={setDiscount} /><AppTextInput label="Tax (%)" keyboardType="decimal-pad" value={tax} onChangeText={setTax} /><AppTextInput label="Notes" value={notes} onChangeText={setNotes} />
    <Card tone="mint"><AppText variant="h3">Total {Number.isFinite(total) ? money(total) : '—'}</AppText><AppText>{pos ? 'Cash payment · exact amount received' : 'Payment not recorded'}</AppText></Card>{error ? <AppText color="danger">{error}</AppText> : null}
  </Page>;
}

export function CustomerList() {
  const db = useData(); const { money } = useFormatters(); const [search, setSearch] = useState(''); const rows = db.customers.filter(c => `${c.name} ${c.phone}`.toLowerCase().includes(search.toLowerCase()));
  return <Page title="Customers"><AppButton label="New customer" onPress={() => go('/customers/new')} /><AppTextInput label="Search customers" value={search} onChangeText={setSearch} />{rows.length ? rows.map(c => <Row key={c.id} title={c.name} detail={`${c.phone} · Balance ${money(customerSummary(db, c.id).outstanding)}`} onPress={() => go(`/customers/${c.id}`)} />) : <Empty />}</Page>;
}
export function CustomerForm({ edit = false }: { edit?: boolean }) {
  const { id } = useLocalSearchParams<{ id: string }>(); const db = useData(); const actions = useDataActions(); const existing = db.customers.find(c => c.id === id);
  const [name, setName] = useState(edit ? existing?.name ?? '' : ''); const [phone, setPhone] = useState(edit ? existing?.phone ?? '' : ''); const [email, setEmail] = useState(edit ? existing?.email ?? '' : ''); const [address, setAddress] = useState(edit ? existing?.address ?? '' : ''); const [error, setError] = useState('');
  const save = () => { if(!name.trim() || !phone.trim() || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) { setError('Enter a name, phone and valid email (or leave email blank).'); return; } const customerId = edit ? id : newId('customer'); const patch = { name: name.trim(), phone: phone.trim(), email: email.trim(), address: address.trim() }; if(edit) actions.update('customers', customerId, patch); else actions.add('customers', { ...patch, id: customerId, code: `CUS-${db.customers.length + 1001}`, contactPerson: '', city: '', openingBalance: 0, notes: '', status: 'active', createdAt: DEMO_TODAY, category: 'retail', creditLimit: 0, creditDays: 0 }); router.replace(`/customers/${customerId}` as Href); };
  if(edit && !existing) return <Page title="Customer not found"><Empty /></Page>;
  return <Page title={edit ? 'Edit customer' : 'New customer'} footer={<StickyFooter><AppButton label="Save customer" onPress={save} /></StickyFooter>}><AppTextInput label="Customer name" value={name} onChangeText={setName} /><AppTextInput label="Phone" keyboardType="phone-pad" value={phone} onChangeText={setPhone} /><AppTextInput label="Email (optional)" keyboardType="email-address" autoCapitalize="none" value={email} onChangeText={setEmail} /><AppTextInput label="Address" value={address} onChangeText={setAddress} />{error ? <AppText color="danger">{error}</AppText> : null}</Page>;
}
export function CustomerDetail({ mode = 'detail' }: { mode?: 'detail' | 'ledger' | 'statement' | 'payments' | 'advance' | 'credit' }) {
  const { id } = useLocalSearchParams<{ id: string }>(); const db = useData(); const { money, date } = useFormatters(); const c = db.customers.find(c => c.id === id);
  if(!c) return <Page title="Customer not found"><Empty /></Page>;
  const summary = customerSummary(db, c.id);
  const entries = customerLedger(db, id);
  return <Page title={mode === 'detail' ? c.name : `${c.name} · ${mode}`}><Card tone="mint"><AppText variant="h3">{money(summary.outstanding)}</AppText><AppText>Outstanding balance</AppText><AppText>{c.phone}</AppText></Card>
    {mode === 'detail' && <><Row title="Contact" detail={[c.email, c.address, c.city].filter(Boolean).join(' · ') || 'No additional details'} /><AppButton label="Edit customer" variant="secondary" onPress={() => go(`/customers/${id}/edit`)} />{(['ledger', 'statement', 'payments', 'advance', 'credit'] as const).map(m => <Row key={m} title={m.charAt(0).toUpperCase() + m.slice(1)} onPress={() => go(`/customers/${id}/${m}`)} />)}<AppText variant="h3">Invoices</AppText>{db.invoices.filter(i => i.customerId === id).map(i => <Row key={i.id} title={i.number} detail={money(docTotals(i).total)} onPress={() => go(`/invoices/${i.id}`)} />)}</>}
    {mode === 'statement' && <DocumentPreview watermark="DEMO"><StatementDocument partyType="customer" business={toDocBusiness(db.business)} party={c} range={{ from: entries[0]?.date ?? DEMO_TODAY, to: DEMO_TODAY }} opening={c.openingBalance} entries={entries.filter(e => e.type !== 'opening').map(e => ({ ...e, ref: e.refNumber }))} totals={{ debit: entries.filter(e => e.type !== 'opening').reduce((s, e) => s + e.debit, 0), credit: entries.filter(e => e.type !== 'opening').reduce((s, e) => s + e.credit, 0), closing: entries.at(-1)?.balance ?? c.openingBalance }} currency={db.business.currency} /></DocumentPreview>}
    {(mode === 'ledger' || mode === 'statement') && <>{customerLedger(db, id).map(e => <Row key={e.id} title={`${e.refNumber} · ${date(e.date)}`} detail={`${e.description}\nDebit ${money(e.debit)} · Credit ${money(e.credit)}\nBalance ${money(e.balance)}`} />)}</>}
    {mode === 'payments' && (db.payments.some(p => p.partyId === id && p.direction === 'in') ? db.payments.filter(p => p.partyId === id && p.direction === 'in').map(p => <Row key={p.id} title={p.number} detail={`${date(p.date)} · ${money(p.amount)} · ${p.method} · ${p.status}`} />) : <Empty />)}
    {mode === 'advance' && <Row title="Available advance credit" detail={money(summary.advanceCredit)} />}
    {mode === 'credit' && <><Row title="Credit limit" detail={money(c.creditLimit)} /><Row title="Payment terms" detail={`${c.creditDays} days`} /><Row title="Overdue" detail={money(summary.overdueAmount)} /></>}
  </Page>;
}
export function InvoiceSuccess() { const { id } = useLocalSearchParams<{ id: string }>(); return <Page title="Invoice created"><Row title="Saved to this demo session" detail="Your invoice is available in invoices and the customer ledger. No data was sent to a server." /><AppButton label="View invoice" onPress={() => router.replace(`/invoices/${id}` as Href)} /><AppButton variant="secondary" label="All invoices" onPress={() => router.replace('/invoices')} /></Page>; }
export function InvoiceTemplates() { return <Page title="Invoice templates"><Row title="Classic" detail="New invoices use the classic layout with itemized pricing, tax and balances." /><AppButton label="Create invoice" onPress={() => go('/invoices/new')} /></Page>; }
