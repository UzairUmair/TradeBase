import { itemPreview } from './itemPreview';
import { SceneArt } from '@/components/brand/SceneArt';
import { Reveal } from '@/components/brand/BrandMotion';
import { PartyList } from '@/components/commerce/PartyList';
import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, View } from 'react-native';
import { Banknote, FileText, Plus, Receipt, SlidersHorizontal, UserRound, Users } from 'lucide-react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import {
  BottomSheet, Avatar, AppButton, AppHeader, AppText, AppTextInput, Card, ChipRow,
  EmptyState, FilterChip, FinancialAmount, InvoiceCard, KeyValueRow,
  ListGroup, ListRow, NoResults, ScreenContainer, SearchBar, SectionHeader,
  SelectField, StatusBadge, StickyFooter, } from '@/components/ui';
import { QuickCatalogForm } from '@/components/inventory/QuickCatalogForm';
import { canConvertQuotation, createSaveGate, hasSaleReturn } from './invoiceActions';
import { invoicePaymentPlan, previewPayment, PaymentPlanError, saveDocumentStages, type PaymentChoice, type SaveProgress } from './paymentPlan';
import { postPayment, type PaymentInput } from '@/services/paymentService';
import { useData, useDataActions, useFormatters, newId } from '@/hooks/useData';
import { CorrectionPanel } from '@/components/finance/CorrectionPanel';
import { customerSummary, customerLedger, invoiceView } from '@/mock';
import { docTotals, lineTotal } from '@/utils/calc';
import { toast } from '@/stores/uiStore';
import { colors, spacing } from '@/theme';
import { newUuid } from '@/database/ids';
import { priceDocumentEntry } from '@/domain/money/documentEntry';
import { parseMinorUnits } from '@/domain/money';
import { mergeCatalogSelection } from '@/domain/money/catalogSelection';
import { DomainError } from '@/domain/errors';
import { ExportDocumentButton } from '@/components/documents/ExportDocumentButton';
import { ExportTableButtons } from '@/components/documents/ExportTableButtons';
import { postInvoice } from '@/services/invoiceService';
import { convertQuotation, saveQuotation } from '@/services/quotationService';
import { todayLocal } from '@/utils/localDate';
import { DocumentPreview, QuotationDocument, ThermalReceipt, StatementDocument, toDocBusiness, toDocLines } from '@/components/documents';
import type { LineItem } from '@/types';
import { InvoiceTemplateSettings, LocalInvoiceExport } from '@/components/documents/LocalInvoiceExport';

const go = (path: string) => router.push(path as Href);
function Page({ title, children, root = false, footer }: { title: string; children: ReactNode; root?: boolean; footer?: ReactNode }) {
  return <ScreenContainer header={<AppHeader title={title} variant={root ? 'root' : 'stack'} />} inTabs={root} footer={footer}>
    {children}
  </ScreenContainer>;
}
function Row({ title, detail, onPress }: { title: string; detail?: string; onPress?: () => void }) {
  return <Card onPress={onPress} accessibilityLabel={title} style={{ gap: spacing.xs }}><AppText variant="bodyMedium">{title}</AppText>{detail ? <AppText color="textSecondary">{detail}</AppText> : null}</Card>;
}

export function SalesScreen() {
  const { t } = useTranslation('commerceV2');
  const db = useData(); const { money, date } = useFormatters();
  const views = db.invoices.filter(i => i.state === 'final').map(i => invoiceView(db, i));
  const sales = views.reduce((sum, view) => sum + view.totals.total, 0);
  const due = views.reduce((sum, view) => sum + view.balance, 0);
  const recent = views.slice().sort((a, b) => b.invoice.date.localeCompare(a.invoice.date)).slice(0, 5);
  return <Page title={t('salesTitle')} root>
    <Card tone="mint" padding="xl" style={{ gap: spacing.md }}>
      <View style={{ gap: spacing.xs }}><AppText color="textSecondary">{t('salesRecorded')}</AppText><FinancialAmount value={sales} variant="amountLg" /></View>
      <KeyValueRow label={t('stillToCollect')} value={money(due)} strong />
    </Card>
    <AppButton block icon={Plus} label={t('newInvoice')} onPress={() => go('/invoices/new')} />
    <SectionHeader title={t('salesTasks')} />
    <ListGroup>
      <ListRow icon={Receipt} iconTone="brand" title={t('pointOfSale')} subtitle={t('pointOfSaleHelp')} chevron onPress={() => go('/pos')} />
      <ListRow icon={FileText} iconTone="brand" title={t('invoices')} subtitle={t('documentCount', { count: db.invoices.length })} chevron onPress={() => go('/invoices')} />
      <ListRow icon={FileText} title={t('quotations')} subtitle={t('quotationCount', { count: db.quotations.length })} chevron onPress={() => go('/quotations')} />
      <ListRow icon={Users} title={t('customers')} subtitle={t('customerCount', { count: db.customers.length })} chevron onPress={() => go('/customers')} />
    </ListGroup>
    <SectionHeader title={t('recentInvoices')} actionLabel={views.length > recent.length ? t('viewAll') : undefined} onAction={views.length > recent.length ? () => go('/invoices') : undefined} />
    {recent.length ? <ListGroup>{recent.map(view => <InvoiceCard key={view.invoice.id} number={view.invoice.number} partyName={view.customerName} date={date(view.invoice.date)} total={view.totals.total} balance={view.balance} status={view.status} onPress={() => go(`/invoices/${view.invoice.id}`)} />)}</ListGroup> : <EmptyState compact illustration="invoices" title={t('noInvoices')} message={t('noInvoicesHelp')} actionLabel={t('newInvoice')} onAction={() => go('/invoices/new')} />}
  </Page>;
}
export function DocumentList({ quotation = false, root = false }: { quotation?: boolean; root?: boolean }) {
  const { t } = useTranslation();
  const db = useData(); const { date } = useFormatters(); const [search, setSearch] = useState(''); const [filter, setFilter] = useState<'all' | 'filtered' | 'paid'>('all'); const [month,setMonth]=useState(false);
  const base = quotation ? '/quotations' : '/invoices';
  const docs = quotation ? db.quotations : db.invoices;
  const query = search.trim().toLowerCase();
  const rows = docs.filter(d => !month || d.date.slice(0,7) === todayLocal().slice(0,7)).filter(d => `${d.number} ${db.customers.find(c => c.id === d.customerId)?.name ?? t('commerceV2:walkIn')}`.toLowerCase().includes(query)).filter(d => filter === 'all' || ('state' in d ? (filter === 'paid' ? invoiceView(db,d).status === 'paid' : invoiceView(db, d).balance > 0) : d.status === 'draft'));
  const createLabel = t(quotation ? 'nav:create.newQuotation' : 'nav:create.newInvoice');
  return <Page root={root} footer={<StickyFooter><AppButton block icon={Plus} label={createLabel} onPress={() => go(base+'/new')} /></StickyFooter>} title={t(quotation ? 'nav:items.quotations' : 'nav:items.invoices')}>
    {root && <AppText variant="h1">{t('nav:tabs.sales')}</AppText>}
    <SearchBar value={search} onChangeText={setSearch} placeholder={t('commerceV2:documentSearch')} />
    <ChipRow><FilterChip label={t('commerceV2:all')} selected={filter === 'all'} count={docs.length} onPress={() => setFilter('all')} /><FilterChip label={t(quotation ? 'commerceV2:drafts' : 'common:daily.unpaid')} selected={filter === 'filtered'} onPress={() => setFilter('filtered')} />{!quotation && <FilterChip label={t('common:daily.paid')} selected={filter==='paid'} onPress={()=>setFilter('paid')} />}<FilterChip label={t('common:daily.month')} selected={month} onPress={()=>setMonth(!month)} /></ChipRow>
    {!quotation && <AppButton variant="ghost" label={t("common:invoiceDesign.design")} onPress={()=>go("/invoices/templates")} />}
    {rows.length ? <ListGroup>{rows.map(d => {
      const partyName = db.customers.find(c => c.id === d.customerId)?.name ?? t('commerceV2:walkIn');
      const view = 'state' in d ? invoiceView(db, d) : null;
      return <InvoiceCard key={d.id} number={d.number} partyName={partyName} date={date(d.date)} total={docTotals(d).total} balance={view?.balance} status={'state' in d ? view!.status : d.status} onPress={() => go(`${base}/${d.id}`)} />;
    })}</ListGroup> : month || query || filter !== 'all' ? <NoResults query={search || undefined} onClear={() => { setMonth(false); setSearch(''); setFilter('all'); }} /> : <EmptyState artwork={<SceneArt kind={quotation?"quote":"invoices"}/>} title={t(quotation ? 'commerceV2:noQuotations' : 'commerceV2:noInvoices')} message=""  />}
  </Page>;
}
export function DocumentDetail({ quotation = false, mode = 'detail' }: { quotation?: boolean; mode?: 'detail' | 'preview' | 'activity' | 'receipt' }) {
  const { id } = useLocalSearchParams<{ id: string }>(); const db = useData(); const actions = useDataActions(); const { money, date } = useFormatters();
  const { t } = useTranslation('commerceV2');
  const [breakdown,setBreakdown] = useState(false);
  const [correcting,setCorrecting] = useState(false);
  const [conversionId] = useState(newUuid); const converting = useRef(false);
  const [conversionBusy, setConversionBusy] = useState(false); const [conversionError, setConversionError] = useState('');
  const d = quotation ? db.quotations.find(q => q.id === id) : db.invoices.find(i => i.id === id);
  if(!d) return <Page title={t('missingDocument')}><EmptyState compact /><AppButton label={quotation ? t('openEstimates') : t('openBills')} onPress={() => go(quotation ? '/quotations' : '/invoices')} /></Page>;
  const totals = docTotals(d); const v = 'state' in d ? invoiceView(db, d) : null;
  const documentProps = { business: toDocBusiness(db.business), customer: db.customers.find(c => c.id === d.customerId) ?? { name: 'Walk-in customer' }, number: d.number, date: d.date, lines: toDocLines(d.items), totals, notes: d.notes, terms: d.terms, currency: db.business.currency, taxRate: d.taxRate };
  const convert = async () => {
    const transactionDate = todayLocal();
    if(!('status' in d) || !canConvertQuotation(d, transactionDate) || !db.warehouses[0]) return;
    if (converting.current) return;
    converting.current = true; setConversionBusy(true); setConversionError('');
    try {
      const invoice = await convertQuotation({ businessId: db.business.id, operationId: conversionId, quotationId: d.id, transactionDate });
      await actions.refresh(); go(`/invoices/${invoice.id}`);
    } catch (cause) { setConversionError(cause instanceof Error ? cause.message : 'Could not convert quotation.'); }
    finally { converting.current = false; setConversionBusy(false); }
  };
  if (mode === 'preview' && 'state' in d) return <Page title={d.number}><LocalInvoiceExport key={db.business.id + d.id} dataset={db} invoice={d} /></Page>;
  return <Page title={mode === 'receipt' ? 'Sale receipt' : d.number}>
    {quotation && <ExportDocumentButton kind='quotation' id={d.id}/>}
    <Card tone="mint">
      <FinancialAmount variant="amountXl" value={totals.total} />
      {'status' in d && <AppText>{t('validUntil')}: {date(d.validUntil)}</AppText>}
      <AppText>{d.customerId ? (db.customers.find(c => c.id === d.customerId)?.name ?? t('customer')) : t('walkIn')}</AppText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm }}>
        <AppText>{date(d.date)}</AppText>
        <StatusBadge status={'status' in d ? d.status : v?.status} />
      </View>
    </Card>
    {mode === 'preview' && <DocumentPreview>{'validUntil' in d ? <QuotationDocument {...documentProps} validUntil={d.validUntil} statusLabel={d.status} /> : null}</DocumentPreview>}
    {mode === 'receipt' && v && 'state' in d && d.state === 'final' && <DocumentPreview size="thermal80"><ThermalReceipt {...documentProps} width={80} received={v.paid} change={0} method="Cash" customerName={v.customerName} footerNote="Recorded locally · no electronic payment initiated" /></DocumentPreview>}
    {mode === 'activity' ? <><Row title={quotation ? t('estimateCreated') : t('billCreated')} detail={`${date(d.date)} · ${d.number}`} />{db.payments.filter(p => p.allocations.some(a => a.docId === d.id)).map(p => <Row key={p.id} title={p.number} detail={`${date(p.date)} · ${money(p.amount)} · ${p.status}`} />)}</> : mode === 'detail' ? <>
      {d.items.map(i => <Card key={i.id}>
        <KeyValueRow label={i.name} hint={`${i.qty} × ${money(i.unitPrice)}${i.discountPct ? ' − ' + i.discountPct + '%' : ''}`} value={money(lineTotal(i))} />
      </Card>)}
      <Card style={{gap:8}}>
        <KeyValueRow label={t('sumLabel')} value={money(totals.subtotal)}/>
        {(breakdown || !!totals.discount) && <KeyValueRow label={t('lessLabel')} value={money(totals.discount)}/>}
        {(breakdown || !!totals.tax) && <KeyValueRow label={t('taxLabel')} value={money(totals.tax)}/>}
        {(breakdown || !!(totals.shipping + totals.otherCharges)) && <KeyValueRow label={t('extrasLabel')} value={money(totals.shipping+totals.otherCharges)}/>}
        <KeyValueRow strong label={t('total')} value={money(totals.total)}/>
        {v && 'state' in d && d.state === 'final' && <><KeyValueRow label={t('collectedLabel')} value={money(v.paid)}/><KeyValueRow strong label={t('dueLabel')} value={money(v.balance)} valueColor="primary"/></>}
        {(!totals.discount || !totals.tax || !(totals.shipping+totals.otherCharges)) &&
          <AppButton variant="tonal" accessibilityState={{expanded:breakdown}} label={t('breakdown')} onPress={()=>setBreakdown(!breakdown)}/>}
      </Card>
      {d.notes ? <Row title={t('notes')} detail={d.notes} /> : null}{d.terms ? <Row title={t('termsLabel')} detail={d.terms} /> : null}
    </> : null}
    {mode === 'detail' && <><AppButton label={quotation ? 'Document preview' : t('viewBill')} onPress={() => go(`/${quotation ? 'quotations' : 'invoices'}/${d.id}/preview`)} />{!quotation && <AppButton variant="secondary" label={t('activity')} onPress={() => go(`/invoices/${d.id}/activity`)} />}</>}
    {conversionError ? <AppText color="danger">{conversionError}</AppText> : null}
    {!quotation && mode === 'detail' && 'state' in d && d.state === 'final' && !hasSaleReturn(d.id, db.returns) && (v?.status === 'paid' ? <AppText color="textSecondary">{t('fullyPaidHelp')}</AppText> : <><AppButton variant="ghost" label={t('corrections')} onPress={()=>setCorrecting(!correcting)} />{correcting && <CorrectionPanel key={`${db.business.id}:${d.id}`} originalType="invoice" originalId={d.id} invoiceNumber={d.number} partial={!!v?.paid} close={()=>setCorrecting(false)}/>}</>)}
    {mode === 'detail' && 'status' in d && canConvertQuotation(d, todayLocal()) && <AppButton label={t('convertEstimate')} loading={conversionBusy} disabled={!db.warehouses.length} onPress={convert} />}
    {'status' in d && d.convertedInvoiceId && <AppButton label={t('convertedBill')} onPress={() => go(`/invoices/${d.convertedInvoiceId}`)} />}
  </Page>;
}

export function DocumentComposer({ quotation = false, pos = false }: { quotation?: boolean; pos?: boolean }) {
  const db = useData(); const actions = useDataActions(); const { money } = useFormatters();
  const { t } = useTranslation();
  const [payment, setPayment] = useState<PaymentChoice>('paid'); const [received, setReceived] = useState('');
  const [advanced, setAdvanced] = useState(false); const [quickItem, setQuickItem] = useState(false);
  const [picking,setPicking]=useState(false);
  const [formBusinessId] = useState(db.business.id); const [paymentOperationId] = useState(newUuid);
  const progress = useRef<SaveProgress<{ id: string }>>({}); const paymentInput = useRef<PaymentInput | null>(null);
  const [choosingCustomer, setChoosingCustomer] = useState(false); const [customerSearch, setCustomerSearch] = useState('');
  const [items, setItems] = useState<LineItem[]>([]); const [customer, setCustomer] = useState<string | null>(null); const [search, setSearch] = useState('');
  const [discount, setDiscount] = useState('0'); const [tax, setTax] = useState(String(db.business.defaultTaxRate)); const [notes, setNotes] = useState(db.business.defaultNotes); const [error, setError] = useState(''); const [saving, setSaving] = useState(false);
  const [transactionDate, setTransactionDate] = useState(todayLocal); const [dueDate, setDueDate] = useState(todayLocal);
  const [operationId] = useState(newUuid); const [saveGate] = useState(createSaveGate);
  const [hasPosted, setHasPosted] = useState(false);
  let priced: ReturnType<typeof priceDocumentEntry> | undefined;
  try { priced = priceDocumentEntry({ items, discount, tax }); } catch { /* Input errors are shown on save. */ }
  const total = priced ? priced.totals.totalMinor / 100 : NaN;
  const catalog = [...db.products.map(p => ({ id: p.id, name: p.name, sku: p.sku, price: p.retailPrice, status: p.status, kind: 'product' as const })), ...db.services.map(s => ({ id: s.id, name: s.name, sku: s.code, price: s.rate, status: s.status, kind: 'service' as const }))];
  const showingCatalog = picking || pos;
  const query = search.trim().toLowerCase();
  const matches = showingCatalog && !quickItem ? catalog.filter(p => p.status === 'active' &&
    (p.name + ' ' + p.sku).toLowerCase().includes(query)).slice(0, query ? 30 : 5) : [];
  const summary = priced?.totals;
  const paymentReview = !quotation && summary && total > 0
    ? previewPayment(payment, summary.totalMinor, received, customer, db.accounts.find(a => a.type === 'cash')?.id)
    : null;
  const [chosen, choose] = useState<string|null>(null);
  const [quantity,setQuantity] = useState('1');
  const item = catalog.find(row => row.id === chosen && row.status === 'active');
  const preview = item && itemPreview(item,quantity);
  const add = (id: string, qty = 1) => {
    const p = catalog.find(p => p.id === id); if (!p) return;
    try {
      const selection = (item: LineItem) => ({ ...item, catalogItemId: item.refId, quantityMilli: parseMinorUnits(String(item.qty), 3), unitPriceMinor: parseMinorUnits(String(item.unitPrice)), discount: { kind: 'percentage' as const, value: parseMinorUnits(String(item.discountPct)) } });
      const next = mergeCatalogSelection(items.map(selection), selection({ id: newId('line'), kind: p.kind, refId: p.id, name: p.name, sku: p.sku, qty, unitPrice: p.price, discountPct: 0 }));
      const updated = next.map(item => ({ ...item, qty: item.quantityMilli / 1000 }));
      if (updated.some(row => parseMinorUnits(String(row.qty),3)!==row.quantityMilli)) throw new Error(t('commerceV2:invalidQuantity'));
      priceDocumentEntry({ items: updated, discount, tax });
      setItems(updated); setError(''); choose(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not add item.'); }
  };
  const invalidPayment = paymentReview && 'error' in paymentReview;
  const save = async () => {
    if (quickItem) return;
    if (db.business.id !== formBusinessId) { setError('The active business changed. Reopen this form before saving.'); return; }
    if(!progress.current.document && (!items.length || !priced || total <= 0)) { setError('Add items and enter valid tax and discount between 0 and 100, with at most two decimal places.'); return; }
    if(quotation && !customer) { setError('Select a customer for this quotation.'); return; }
    if(!quotation && !db.warehouses.length) { setError('A warehouse is required to create a sale.'); return; }
    const account = db.accounts.find(a => a.type === 'cash');
    if (!saveGate.begin()) return;
    setSaving(true); setError('');
    try {
      const result = await saveDocumentStages(progress.current, async () => {
        const plan = quotation ? null : invoicePaymentPlan(payment, priced!.totals.totalMinor, received, customer, account?.id);
        const input = { businessId: formBusinessId, operationId, transactionDate, warehouseId: db.warehouses.find(w => w.isDefault)?.id ?? db.warehouses[0]?.id, items: priced!.items, invoiceDiscountMinor: priced!.invoiceDiscountMinor, notes, terms: db.business.terms };
        const document = quotation
          ? await saveQuotation({ ...input, customerId: customer!, validUntil: dueDate })
          : await postInvoice({ ...input, customerId: customer, dueDate: payment === 'paid' ? transactionDate : dueDate, cashAccountId: plan?.cashAccountId });
        paymentInput.current = plan && payment === 'partial' ? { businessId: formBusinessId, operationId: paymentOperationId, transactionDate, direction: 'in', partyId: customer, financialAccountId: account!.id, amountMinor: plan.receivedMinor, method: 'cash', allocations: [{ documentId: document.id, amountMinor: plan.receivedMinor }] } : null;
        setHasPosted(true);
        return document;
      }, async () => { if (paymentInput.current) await postPayment(paymentInput.current); }, actions.refresh);
      toast.success('Saved on this device');
      if (quotation) router.replace(`/quotations/${result.id}` as Href);
      else router.replace({ pathname: pos ? '/pos/receipt' : '/invoices/success', params: { id: result.id } } as Href);
    } catch (cause) {
      saveGate.failed(); setSaving(false);
      if (cause instanceof DomainError && cause.code === 'DOCUMENT_NUMBER_AUTHORITY_REQUIRED') {
        setError(t('common:documentNumberUnavailable'));
      } else {
        setError(`${progress.current.document ? progress.current.paymentDone ? 'Saved on this device. Retry to reload. ' : 'Bill saved on this device. Payment still needs to be recorded; retry to finish. ' : ''}${cause instanceof PaymentPlanError ? t(`commerceV2:errors.${cause.code}`) : cause instanceof Error ? cause.message : 'Could not save document.'}`);
      }
    }

  };
  return <Page title={pos ? t('nav:items.pos') : quotation ? t('nav:create.newQuotation') : t('nav:create.newInvoice')} footer={<StickyFooter stacked style={{backgroundColor:colors.mint}} summary={<><AppText variant="caption">{t('commerceV2:total')}</AppText><AppText variant="amountLg">{Number.isFinite(total) ? money(total) : '—'}</AppText></>}><AppButton block label={hasPosted ? t('commerceV2:retrySave') : t(quotation ? 'commerceV2:saveQuotation' : 'commerceV2:saveBill')} loading={saving} disabled={saving || quickItem || (!hasPosted && (!items.length || !priced || total<=0 || !!invalidPayment || (quotation && !customer)))} onPress={save} /></StickyFooter>}>
    <View pointerEvents={saving || hasPosted ? 'none' : 'auto'} style={{ gap: spacing.md }}>
    <AppText variant="h3">{t('commerceV2:customer')}</AppText>
    <ListGroup><ListRow icon={UserRound} iconTone="brand" chevron title={db.customers.find(c => c.id === customer)?.name ?? t(quotation ? 'commerceV2:selectCustomer' : 'commerceV2:walkIn')} onPress={() => setChoosingCustomer(!choosingCustomer)} /></ListGroup>
    {choosingCustomer && <><AppTextInput label={t('commerceV2:findCustomer')} value={customerSearch} onChangeText={setCustomerSearch} />{!quotation && <AppButton variant="secondary" label={t('commerceV2:walkIn')} onPress={() => { setCustomer(null); setPayment('paid'); setChoosingCustomer(false); }} />}{db.customers.filter(c => c.status === 'active' && c.name.toLowerCase().includes(customerSearch.toLowerCase())).map(c => <Row key={c.id} title={c.name} detail={c.phone} onPress={() => { setCustomer(c.id); setChoosingCustomer(false); }} />)}</>}
    <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap'}}><AppText variant="h3">{items.length ? t('commerceV2:cart', { count: items.reduce((sum, i) => sum + parseMinorUnits(String(i.qty), 3), 0) / 1000 }) : t('commerceV2:items')}</AppText>{!pos && <AppButton variant="ghost" icon={picking ? undefined : Plus} label={t(picking?"common:actions.close":"common:daily.add")} onPress={()=>{if(!quickItem)setPicking(!picking)}} disabled={quickItem}/>}</View>
    {showingCatalog && <>
    <AppTextInput label={t('commerceV2:findItems')} value={search} onChangeText={setSearch} placeholder={t('commerceV2:itemSearch')} />
    {!quickItem && <AppButton variant="secondary" label={t('commerceV2:newItem')} onPress={() => setQuickItem(true)} />}
    {quickItem && <QuickCatalogForm onSaved={(_, name) => { setQuickItem(false); setSearch(name); }} onCancel={() => setQuickItem(false)} />}
    {matches.map(p => <Card key={p.id} onPress={() => { setQuantity('1'); choose(p.id); }} accessibilityLabel={t('commerceV2:addItem', { name: p.name })}>
      <KeyValueRow label={p.name} hint={t(p.kind === 'product' ? 'commerceV2:catalogProduct' : 'commerceV2:catalogService')} value={money(p.price)} />
    </Card>)}
    {!quickItem && <AppText variant="caption" color="textSecondary">{t(matches.length ? 'commerceV2:searchHelp' : query ? 'commerceV2:noMatches' : 'commerceV2:noCatalog')}</AppText>}
    </>}
    {!showingCatalog && !items.length && <AppText color="textSecondary">{t('commerceV2:emptyCartHelp')}</AppText>}
    {item && <BottomSheet visible onClose={()=>choose(null)} title={t('commerceV2:pickItem')}>
      <View style={{gap:16}}>
        <KeyValueRow strong label={item.name} value={money(item.price)}/>
        <View style={{flexDirection:'row',alignItems:'center',gap:8}}>
          <AppButton variant="tonal" label="−" accessibilityLabel={t('common:actions.decrease')} disabled={!preview || Number(quantity)<=1}
            onPress={()=>setQuantity(String((parseMinorUnits(quantity,3)-1000)/1000))}/>
          <AppTextInput compactLabel label={t('commerceV2:itemQty')} value={quantity} containerStyle={{flex:1}} onChangeText={setQuantity} keyboardType="decimal-pad"/>
          <AppButton variant="tonal" label="+" accessibilityLabel={t('common:actions.increase')} disabled={!preview}
            onPress={()=>setQuantity(String((parseMinorUnits(quantity,3)+1000)/1000))}/>
        </View>
        {!preview ? <AppText color="danger">{t('commerceV2:invalidQuantity')}</AppText> :
          <KeyValueRow strong label={t('commerceV2:sumLabel')} value={money(preview.subtotal)}/>}
        <AppButton label={t(quotation?'commerceV2:addQuote':'commerceV2:addInvoice')} disabled={!preview || saving || hasPosted}
          onPress={()=>{if(preview){choose(null);add(item.id,preview.qty);}}}/>
      </View>
    </BottomSheet>}
    {items.map(i => <Reveal key={i.id}><Card style={{flexDirection:'row',flexWrap:'wrap',alignItems:'center',gap:8}}><View style={{flexGrow:1,flexBasis:100}}><AppText variant="title">{i.name}</AppText><AppText color="textSecondary">{money(i.unitPrice)}</AppText></View><View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}><AppButton label="−" accessibilityLabel={t('commerceV2:removeOne', { name: i.name })} variant="secondary" size="sm" onPress={() => setItems(old => old.map(x => x.id === i.id ? { ...x, qty: (parseMinorUnits(String(x.qty),3)-1000)/1000 } : x).filter(x => x.qty > 0))} /><AppText>{i.qty}</AppText><AppButton label="+" accessibilityLabel={t('commerceV2:addItem', { name: i.name })} variant="secondary" size="sm" onPress={() => add(i.refId)} /></View><FinancialAmount value={lineTotal(i)} /></Card></Reveal>)}
    {!quotation && <><SelectField icon={Banknote} label={t('commerceV2:payment')} value={payment} onChange={setPayment} options={[{ value: 'paid', label: t('commerceV2:paid') }, { value: 'partial', label: t('commerceV2:partial') }, { value: 'later', label: t('commerceV2:later') }]} />{payment === 'partial' && <AppTextInput label={t('commerceV2:received')} keyboardType="decimal-pad" value={received} onChangeText={setReceived} />}{payment !== 'paid' && <><AppText variant="caption">{t('commerceV2:namedBalance')}</AppText><AppTextInput label={t('commerceV2:dueDate')} value={dueDate} onChangeText={setDueDate} /></>}</>}
    {paymentReview && ('error' in paymentReview ? <AppText accessibilityLiveRegion="polite" color="danger">{t(`commerceV2:errors.${paymentReview.error}`)}</AppText> :
      <Card tone="mint">
        <KeyValueRow label={t('commerceV2:received')} value={money(paymentReview.receivedMinor / 100)} />
        <KeyValueRow strong label={t('commerceV2:dueLabel')} value={money(paymentReview.balanceMinor / 100)} />
      </Card>)}
    <AppButton icon={SlidersHorizontal} variant="secondary" accessibilityState={{expanded:advanced}} label={t(advanced ? 'commerceV2:hideDetails' : 'commerceV2:moreDetails')} onPress={() => setAdvanced(!advanced)} />
    {advanced && <><AppTextInput label={t('commerceV2:date')} value={transactionDate} onChangeText={setTransactionDate} /><AppTextInput label={t('commerceV2:discount')} keyboardType="decimal-pad" value={discount} onChangeText={setDiscount} /><AppTextInput label={t('commerceV2:tax')} keyboardType="decimal-pad" value={tax} onChangeText={setTax} /><AppTextInput label={t('commerceV2:notes')} value={notes} onChangeText={setNotes} /></>}
    {quotation && <AppTextInput label={t('commerceV2:validUntil')} value={dueDate} onChangeText={setDueDate} />}
    {!!items.length && (!summary || total <= 0) && <AppText color="danger">{t(summary ? 'commerceV2:errors.positiveTotal' : 'commerceV2:invalidRates')}</AppText>}
    {!!items.length && summary && (summary.taxMinor > 0 || summary.invoiceDiscountMinor > 0) && <Card>
      <KeyValueRow label={t('commerceV2:sumLabel')} value={money(summary.grossMinor / 100)} />
      {summary.invoiceDiscountMinor > 0 && <KeyValueRow label={t('commerceV2:lessLabel')} value={money(-summary.invoiceDiscountMinor / 100)} />}
      {summary.taxMinor > 0 && <KeyValueRow label={t('commerceV2:taxLabel')} value={money(summary.taxMinor / 100)} />}
    </Card>}
    {quotation ? <Card tone="mint"><AppText>{t('commerceV2:noQuotationPayment')}</AppText></Card> : null}
    {!advanced && <AppText variant="caption">{t('commerceV2:taxDiscount', { tax, discount })}</AppText>}
    </View>{error ? <AppText color="danger" accessibilityLiveRegion="polite">{error}</AppText> : null}
  </Page>;
}

export function CustomerList() {
  return <PartyList kind="customer" />;
}
export function CustomerForm({ edit = false }: { edit?: boolean }) {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>(); const db = useData(); const actions = useDataActions(); const existing = db.customers.find(c => c.id === id);
  const [name, setName] = useState(edit ? existing?.name ?? '' : ''); const [phone, setPhone] = useState(edit ? existing?.phone ?? '' : ''); const [email, setEmail] = useState(edit ? existing?.email ?? '' : ''); const [address, setAddress] = useState(edit ? existing?.address ?? '' : ''); const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!name.trim() || !phone.trim() || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) { setError('Enter a name, phone and valid email (or leave email blank).'); return; }
    setSaving(true); setError('');
    try {
      const customerId = await actions.saveParty('customer', {
        name: name.trim(), phone: phone.trim(), email: email.trim(), address: address.trim(),
        contactPerson: existing?.contactPerson ?? '', city: existing?.city ?? '', notes: existing?.notes ?? '',
        creditLimitMinor: Math.round((existing?.creditLimit ?? 0) * 100), creditDays: existing?.creditDays ?? 0,
      }, edit ? id : undefined);
      toast.success('Customer saved on this device');
      router.replace(`/customers/${customerId}` as Href);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save customer.'); }
    finally { setSaving(false); }
  };
  if(edit && !existing) return <Page title={t('commerceV2:missingCustomer')}><EmptyState compact /></Page>;
  return <Page title={edit ? 'Edit customer' : 'New customer'} footer={<StickyFooter><AppButton label="Save customer" loading={saving} onPress={save} /></StickyFooter>}><AppTextInput label="Customer name" value={name} onChangeText={setName} /><AppTextInput label="Phone" keyboardType="phone-pad" value={phone} onChangeText={setPhone} /><AppTextInput label="Email (optional)" keyboardType="email-address" autoCapitalize="none" value={email} onChangeText={setEmail} /><AppTextInput label="Address" value={address} onChangeText={setAddress} />{error ? <AppText color="danger">{error}</AppText> : null}</Page>;
}
export function CustomerDetail({ mode = 'detail' }: { mode?: 'detail' | 'ledger' | 'statement' | 'payments' | 'advance' | 'credit' }) {
  const { id } = useLocalSearchParams<{ id: string }>(); const db = useData(); const { money, date } = useFormatters(); const c = db.customers.find(c => c.id === id);
  const { t } = useTranslation();
  const [contactError,setContactError]=useState(false);
  if(!c) return <Page title={t('commerceV2:missingCustomer')}><EmptyState compact /></Page>;
  const summary = customerSummary(db, c.id);
  const entries = customerLedger(db, id);
  return <Page title={mode === 'detail' ? c.name : `${c.name} · ${mode}`}>
    <Card style={{gap:12}}>
      <View style={{flexDirection:'row',alignItems:'center',gap:12}}><Avatar name={c.name} size={60}/><View style={{flex:1}}><AppText variant="h2">{c.name}</AppText><AppText color="textSecondary">{c.phone || t('commerceV2:customer')}</AppText></View></View>
      {!!c.phone && <View style={{flexDirection:'row',flexWrap:'wrap',gap:10}}>{(['tel','sms'] as const).map(protocol=><AppButton key={protocol} variant="secondary" style={{flexGrow:1}} label={t(protocol==='tel'?'common:daily.call':'common:daily.message')} onPress={()=>void Linking.openURL(protocol+':'+c.phone.replace(/[^+0-9]/g,'')).catch(()=>setContactError(true))}/>)}</View>}
      {contactError && <AppText color="danger">{c.phone}</AppText>}
    </Card>
    <Card tone="mint" style={{gap:10}}><AppText>{t('common:daily.collect')}</AppText><FinancialAmount variant="amountLg" value={summary.outstanding}/>{mode==='detail' && c.status==='active' && <AppButton label={t('nav:create.receivePayment')} onPress={()=>go('/payments/receive?customer='+encodeURIComponent(c.id))}/>}</Card>
    {mode === 'detail' && <><Row title="Contact" detail={[c.email, c.address, c.city].filter(Boolean).join(' · ') || 'No additional details'} /><AppButton label="Edit customer" variant="secondary" onPress={() => go(`/customers/${id}/edit`)} />{(['ledger', 'statement', 'payments', 'advance', 'credit'] as const).map(m => <Row key={m} title={m.charAt(0).toUpperCase() + m.slice(1)} onPress={() => go(`/customers/${id}/${m}`)} />)}<AppText variant="h3">Invoices</AppText>{db.invoices.filter(i => i.customerId === id).map(i => <Row key={i.id} title={i.number} detail={money(docTotals(i).total)} onPress={() => go(`/invoices/${i.id}`)} />)}</>}
    {mode === 'statement' && <DocumentPreview><StatementDocument partyType="customer" business={toDocBusiness(db.business)} party={c} range={{ from: entries[0]?.date ?? todayLocal(), to: entries.at(-1)?.date ?? todayLocal() }} opening={c.openingBalance} entries={entries.filter(e => e.type !== 'opening').map(e => ({ ...e, ref: e.refNumber }))} totals={{ debit: entries.filter(e => e.type !== 'opening').reduce((s, e) => s + e.debit, 0), credit: entries.filter(e => e.type !== 'opening').reduce((s, e) => s + e.credit, 0), closing: entries.at(-1)?.balance ?? c.openingBalance }} currency={db.business.currency} /></DocumentPreview>}
    {(mode === 'ledger' || mode === 'statement') && <ExportTableButtons title={`${c.name} customer statement`} columns={['Date', 'Reference', 'Description', 'Debit', 'Credit', 'Balance']} rows={entries.map(e => [e.date, e.refNumber, e.description, e.debit.toFixed(2), e.credit.toFixed(2), e.balance.toFixed(2)])} notes={`All posted dates. Currency: ${db.business.currency}. Closing balance: ${(entries.at(-1)?.balance ?? c.openingBalance).toFixed(2)}`}/>}
    {(mode === 'ledger' || mode === 'statement') && <>{customerLedger(db, id).map(e => <Row key={e.id} title={`${e.refNumber} · ${date(e.date)}`} detail={`${e.description}\nDebit ${money(e.debit)} · Credit ${money(e.credit)}\nBalance ${money(e.balance)}`} />)}</>}
    {mode === 'payments' && (db.payments.some(p => p.partyId === id && p.direction === 'in') ? db.payments.filter(p => p.partyId === id && p.direction === 'in').map(p => <Row key={p.id} title={p.number} detail={`${date(p.date)} · ${money(p.amount)} · ${p.method === 'unknown' ? 'Method not recorded' : p.method} · ${p.status}`} />) : <EmptyState compact />)}
    {mode === 'advance' && <Row title="Available advance credit" detail={money(summary.advanceCredit)} />}
    {mode === 'credit' && <><Row title="Credit limit" detail={money(c.creditLimit)} /><Row title="Payment terms" detail={`${c.creditDays} days`} /><Row title="Overdue" detail={money(summary.overdueAmount)} /></>}
  </Page>;
}
export function InvoiceSuccess() { const { id } = useLocalSearchParams<{ id: string }>(); return <Page title="Invoice created"><Row title="Saved on this device" detail="Your finalized invoice, stock movements and journal entries have been saved to the local database." /><AppButton label="View invoice" onPress={() => router.replace(`/invoices/${id}` as Href)} /><AppButton variant="secondary" label="All invoices" onPress={() => router.replace('/invoices')} /></Page>; }
export function InvoiceTemplates() {
  const { business } = useData();
  const {t}=useTranslation();
  return <Page title={t('invoiceDesign.design')}><InvoiceTemplateSettings key={business.id} businessId={business.id} /></Page>;
}
