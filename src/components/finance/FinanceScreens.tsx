import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Redirect, router, useLocalSearchParams, type Href } from 'expo-router';
import {
    AppButton as Button,
    SegmentedControl, AppHeader,
    AppText,
    AppTextInput,
    Card,
    EmptyState,
    FilterChip,
    ListRow,
    LoadingState,
    ScreenContainer,
    SearchBar,
    SelectField,
} from '@/components/ui';
import { BarChart } from '@/components/charts/BarChart';
import { useData, useFormatters, useDataActions } from '@/hooks/useData';
import { AccountCorrections, CorrectionPanel } from './CorrectionPanel';
import * as select from '@/mock/selectors';
import { returnValue } from '@/mock/select/core';
import { todayLocal } from '@/utils/localDate';
import { newUuid } from '@/database/ids';
import { parseMinorUnits } from '@/domain/money';
import { allocatePayment, postPayment } from '@/services/paymentService';
import { postExpense } from '@/services/expenseService';
import { postSalesReturn } from '@/services/salesReturnService';
import { ExportDocumentButton } from '@/components/documents/ExportDocumentButton';
import { ExportTableButtons } from '@/components/documents/ExportTableButtons';
import { createFinancialAccount, postAccountTransfer, postOwnerAdjustment } from '@/services/accountService';
import { getFinancialReport } from '@/services/reportService';
import { useTranslation } from 'react-i18next';
import { OptionalFinanceDetails, ReportMenu } from './FinanceExperience';
import { parseReportPeriod, trialBalanceRows } from './reportPresentation';
import type { PeriodKey } from '@/types';
type Area = 'payments' | 'expenses' | 'accounts' | 'returns' | 'reports';
const title = (s: string) => s.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
const go = (path: string) => router.push(path as Href);
type Choice = { id: string; name: string; detail?: string; amount?: string };

/** Compact segmented choices are kept for short status/date filters. */
function Choices({ values, value, onChange }: { values: Choice[]; value: string; onChange: (v: string) => void }) {
    return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{values.map(v =>
        <FilterChip key={v.id} label={v.name} selected={value === v.id} onPress={() => onChange(v.id)}/>,
    )}</View>;
}

/** Long or financially meaningful choices use one labeled, searchable field. */
function ChoiceField({ label, values, value, onChange, disabled, searchable = values.length > 6 }: {
    label: string;
    values: Choice[];
    value: string;
    onChange: (v: string) => void;
    disabled?: boolean;
    searchable?: boolean;
}) {
    return <SelectField
        label={label}
        value={value}
        options={values.map(item => ({ value: item.id, label: item.name, description: item.detail, meta: item.amount }))}
        onChange={onChange}
        searchable={searchable}
        disabled={disabled}
        placeholder={label}
    />;
}
function Shell({ heading, children, subtitle }: {
    heading: string;
    children: React.ReactNode;
    subtitle?: string;
}) {
    return <ScreenContainer header={<AppHeader title={heading} subtitle={subtitle}/>}><View style={{ gap: 16, paddingBottom: 24 }}>{children}</View></ScreenContainer>;
}
function Line({ name, detail, amount, onPress }: {
    name: string;
    detail?: string;
    amount?: string;
    onPress?: () => void;
}) {
    return <ListRow
        title={name}
        subtitle={detail}
        onPress={onPress}
        chevron={!!onPress}
        trailing={amount ? <AppText variant="amountSm" tabular align="right">{amount}</AppText> : undefined}
    />;
}
export function FinanceScreen({ area, mode = 'index' }: {
    area: Area;
    mode?: string;
}) {
    const { t } = useTranslation('financeV2');
    const db = useData();
    const f = useFormatters();
    const { id, type } = useLocalSearchParams<{
        id: string;
        type?: string;
    }>();
    const [search, setSearch] = useState('');
    const [month,setMonth]=useState(false);
    const [filter, setFilter] = useState(area==='payments'?'in':'all');
    if (area === 'payments' && mode === 'refund') return <Redirect href="/payments" />;
    if (area === 'returns' && mode === 'new' && type && type !== 'sale') return <Redirect href="/returns" />;
    const create = ['new', 'receive', 'pay-supplier', 'transfer', 'transaction', 'edit', 'allocate'].includes(mode);
    if (area === 'reports')
        return <Reports mode={mode}/>;
    if (create)
        return <FinanceForm key={`${db.business.id}-${area}-${mode}-${id}`} area={area} mode={mode} id={id}/>;
    const rows = area === 'payments' ? db.payments.map(p => ({
        id: p.id,
        name: p.number,
        detail: [
            (p.partyType === 'supplier' ? db.suppliers : db.customers).find(party => party.id === p.partyId)?.name,
            f.date(p.date),
            t(p.direction === 'in' ? 'received' : 'paid'),
            t(`paymentStates.${p.status}`, { defaultValue: p.status }),
        ].filter(Boolean).join(' · '),
        amount: p.amount,
        kind: p.direction,
    })) : area === 'expenses' ? db.expenses.filter(e => mode !== 'recurring' || (e.recurring && e.state !== 'reversed')).map(e => ({
        id: e.id,
        name: e.title,
        detail: [f.date(e.date), db.expenseCategories.find(c => c.id === e.categoryId)?.name ?? t('uncategorized'), e.payee, e.state === 'reversed' ? t('reversed') : null].filter(Boolean).join(' · '),
        amount: e.amount,
        kind: e.categoryId,
    })) : area === 'accounts' ? db.accounts.map(a => ({
        id: a.id,
        name: a.name,
        detail: [t(`accountKinds.${a.type}`, { defaultValue: a.type }), a.maskedNumber ?? a.provider].filter(Boolean).join(' · '),
        amount: select.accountBalance(db, a.id),
        kind: a.type,
    })) : db.returns.map(r => ({
        id: r.id,
        name: r.number,
        detail: [f.date(r.date), t(r.type === 'sale' ? 'customerReturn' : 'supplierReturn'), t(`returnReasons.${r.reason}`, { defaultValue: r.reason.replace(/_/g, ' ') })].join(' · '),
        amount: returnValue(r),
        kind: r.type,
    }));
    const selected = id ? rows.find(r => r.id === id) : undefined;
    if (id && !selected)
        return <Shell heading="Record not found"><EmptyState title="This record is unavailable" message="Switch back to its business or choose another record."/></Shell>;
    if (selected) {
        const payment = db.payments.find(p => p.id === id);
        return <Shell heading={mode === 'receipt' ? 'Payment receipt' : mode === 'credit-note' ? 'Credit note' : selected.name}>
            <Line {...selected} amount={f.money(selected.amount)}/>
            {area === 'accounts' ? select.accountTransactions(db, id).map(t => <Line key={t.id} name={t.refNumber || t.description} detail={`${t.date} · ${t.description}`} amount={`${t.direction === 'in' ? '+' : '−'} ${f.money(t.amount)}`}/>) : area === 'returns' ? db.returns.find(r => r.id === id)?.items.map(i => <Line key={i.lineId} name={i.name} detail={`${i.qty} × ${f.money(i.unitPrice)} · ${i.restock ? 'Restocked' : 'Not restocked'}`}/>) : null}
            {area === 'expenses' && <CorrectionPanel key={`${db.business.id}:${id}`} originalType="expense" originalId={id}/>}
            {area === 'accounts' && <AccountCorrections key={`${db.business.id}:${id}`} accountId={id}/>}
            {area === 'payments' && <>
                <AppText>{payment?.note || t('noNotes')}</AppText>
                {payment?.kind === 'opening_settlement' ? <AppText>Settles historical opening debt. This payment has no reusable advance to allocate.</AppText> : payment?.kind === 'refund' ? <AppText>Refund settled against {payment.partyType} credit.</AppText> : <><AppText>{t('allocated', { amount: f.money(payment?.allocations.reduce((s, a) => s + a.amount, 0) ?? 0) })}</AppText><AppText color="textSecondary">{t('allocationHelp')}</AppText><Button label={t('allocate')} onPress={() => go(`/payments/allocate?id=${id}`)}/></>}
                <Button label={t('receipt')} variant="secondary" onPress={() => go(`/payments/${id}/receipt`)}/>
            </>}
            {area === 'returns' && mode !== 'credit-note' && <Button label="View credit note" onPress={() => go(`/returns/${id}/credit-note`)}/>}
            {(area === 'payments' || area === 'returns') && <ExportDocumentButton kind={area === 'payments' ? 'payment' : 'return'} id={id}/>}
            {area === 'payments' && payment?.kind !== 'refund' && payment?.status === 'completed' && <CorrectionPanel key={`${db.business.id}:${id}`} originalType="payment" originalId={id}/>}
        </Shell>;
    }
    if (mode === 'categories')
        return <Shell heading="Expense categories">{db.expenseCategories.map(c => <Line key={c.id} name={c.name} amount={f.money(db.expenses.filter(e => e.categoryId === c.id && e.state !== 'reversed').reduce((s, e) => s + e.amount, 0))}/>)}</Shell>;
    if (mode === 'outstanding')
        return <Reports mode="receivables"/>;
    if (mode === 'closing')
        return <Shell heading="Account closing balances"><AppText>As of {f.date(todayLocal())}. Transfers move money between accounts.</AppText>{rows.map(r => <Line key={r.id} {...r} amount={f.money(r.amount)}/>)}</Shell>;
    const periodIds = new Set(db.payments.filter(p=>p.date.slice(0,7)===todayLocal().slice(0,7)).map(p=>p.id));
    const visible = rows.filter(r => (!month || periodIds.has(r.id)) && (filter === 'all' || r.kind === filter) && `${r.name} ${r.detail}`.toLowerCase().includes(search.toLowerCase()));
    const reversedExpenseIds = new Set(db.expenses.filter(e => e.state === 'reversed').map(e => e.id));
    const completed = new Set(db.payments.filter(p=>p.status==="completed").map(p=>p.id));
    const activeTotal = visible.filter(r=>area!=="payments" || completed.has(r.id)).reduce((sum, row) => sum + (area === 'expenses' && reversedExpenseIds.has(row.id) ? 0 : row.amount), 0);
    const actionLabel = (action: string) => t(action === 'new' ? area === 'expenses' ? 'newExpense' : area === 'accounts' ? 'newAccount' : 'newReturn' : action, { defaultValue: title(action) });
    const actions = area === 'payments' ? ['receive', 'pay-supplier', 'outstanding'] : area === 'expenses' ? ['new', 'categories', 'recurring'] : area === 'accounts' ? ['new', 'transfer', 'transaction', 'closing'] : ['new'];
    const primaryAction = area==='payments' && filter==='out' ? 'pay-supplier' : actions[0];
    const secondaryActions = actions.filter(a=>a!==primaryAction);
    const emptyKey = area === 'payments' ? 'emptyPayments' : area === 'expenses' ? 'emptyExpenses' : area === 'accounts' ? 'emptyAccounts' : 'emptyReturns';
    const filters = [{ id: 'all', name: t('all') }, ...Array.from(new Set(rows.map(r => r.kind))).map(k => ({ id: k, name: t(`filters.${k}`, { defaultValue: title(k) }) }))];
    return <Shell heading={mode === 'index' ? t(`areas.${area}`) : actionLabel(mode)}>
        <Button block label={actionLabel(primaryAction)} onPress={() => go(`/${area}/${primaryAction}`)}/>
        {secondaryActions.length ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{secondaryActions.map(a => <Button key={a} label={actionLabel(a)} variant="secondary" size="sm" onPress={() => go(`/${area}/${a}`)}/>)}</View> : null}
        <SearchBar placeholder={t('search')} value={search} onChangeText={setSearch}/>
        {area==='payments' ? <><SegmentedControl value={filter} onChange={setFilter} options={[{value:'in',label:t('received')},{value:'out',label:t('paid')}]}/><FilterChip selected={month} label={t('common:daily.month')} onPress={()=>setMonth(!month)}/></> : filters.length > 2 ? <Choices value={filter} onChange={setFilter} values={filters}/> : null}
        <Card tone="mint">{area==="payments" && <AppText>{t("common:daily.complete")}</AppText>}<AppText variant="amountMd">{f.money(activeTotal)}</AppText><AppText color="textSecondary">{t('recordSummary', { count: visible.length })}</AppText>{area === 'expenses' ? <AppText variant="caption" color="textMuted">{t('activeExpenses')}</AppText> : null}</Card>
        {visible.length ? <Card padding="none">{visible.map(r => <Line key={r.id} {...r} amount={f.money(r.amount)} onPress={() => go(`/${area}/${r.id}`)}/>)}</Card> : <EmptyState title={t(rows.length ? 'noMatches' : 'noRecords')} message={t(rows.length ? 'searchHelp' : emptyKey)} actionLabel={!rows.length ? actionLabel(primaryAction) : undefined} onAction={!rows.length ? () => go(`/${area}/${primaryAction}`) : undefined}/>}
    </Shell>;
}
function FinanceForm({ area, mode, id }: {
    area: Area;
    mode: string;
    id?: string;
}) {
    const { t } = useTranslation('financeV2');
    const db = useData();
    const { refresh } = useDataActions();
    const f = useFormatters();
    const existing = db.expenses.find(e => e.id === id);
    const [name, setName] = useState(existing?.title ?? '');
    const [amount, setAmount] = useState(existing ? String(existing.amount) : '');
    const [account, setAccount] = useState(existing?.accountId ?? db.accounts[0]?.id ?? '');
    const [target, setTarget] = useState(db.accounts[1]?.id ?? '');
    const [category, setCategory] = useState(existing?.categoryId ?? '');
    const outgoing = mode === 'pay-supplier';
    const parties = outgoing ? db.suppliers : db.customers;
    const {customer}=useLocalSearchParams<{customer?:string}>();
    const [party, setParty] = useState((!outgoing && parties.find(p=>p.id===customer)?.id) || parties[0]?.id || '');
    const [kind, setKind] = useState(mode === 'transaction' ? 'deposit' : 'cash');
    const invoices = db.invoices.filter(i => i.state === 'final' && i.customerId);
    const originalDocs = invoices;
    const [original, setOriginal] = useState(invoices[0]?.id ?? '');
    const [error, setError] = useState('');
    const [saved, setSaved] = useState(false);
    const [saving, setSaving] = useState(false);
    const [transactionDate, setTransactionDate] = useState(todayLocal);
    const [operationId] = useState(newUuid);
    const busy = useRef(false); const committed = useRef(false);
    const [returnQuantities, setReturnQuantities] = useState<Record<string, string>>({});
    const [restock, setRestock] = useState<Record<string, boolean>>({});
    const payment = db.payments.find(p => p.id === id);
    const allocateDocs = payment?.direction === 'out'
        ? db.purchases.filter(p => p.supplierId === payment.partyId && p.state === 'final' && select.purchaseBalance(db, p) > 0).map(p => ({ id: p.id, number: p.number, balance: select.purchaseBalance(db, p) }))
        : invoices.filter(i => i.customerId === payment?.partyId && select.invoiceBalance(db, i) > 0).map(i => ({ id: i.id, number: i.number, balance: select.invoiceBalance(db, i) }));
    const [docId, setDocId] = useState(allocateDocs[0]?.id ?? '');
    const returnable = (originalDocs.find(i => i.id === original)?.items ?? []).map(item => ({ ...item, remainingMilli: parseMinorUnits(String(item.qty), 3) - db.returns.filter(r => r.originalId === original).flatMap(r => r.items).filter(r => r.lineId === item.id).reduce((sum, row) => sum + parseMinorUnits(String(row.qty), 3), 0) })).filter(item => item.remainingMilli > 0);
    async function save() {
        if (busy.current) return;
        busy.current = true; setSaving(true); setError('');
        try {
            if (!committed.current) {
                const base = { businessId: db.business.id, operationId, transactionDate };
                const amountMinor = area === 'returns' || (area === 'accounts' && mode === 'new') ? 0 : parseMinorUnits(amount);
                if (area === 'expenses') {
                    if (mode === 'edit') throw new Error('Posted expenses are immutable. Expense correction is not yet available.');
                    await postExpense({ ...base, financialAccountId: account, categoryId: category || undefined, title: name, amountMinor });
                } else if (area === 'accounts') {
                    if (mode === 'new') await createFinancialAccount({ ...base, name, type: kind as 'cash' | 'bank' | 'wallet' });
                    else if (mode === 'transfer') await postAccountTransfer({ ...base, fromAccountId: account, toAccountId: target, amountMinor, note: name });
                    else await postOwnerAdjustment({ ...base, financialAccountId: account, kind: kind === 'withdrawal' ? 'withdrawal' : 'deposit', amountMinor, note: name });
                } else if (area === 'payments') {
                    if (mode === 'allocate') {
                        if (!payment || payment.status !== 'completed' || !docId) throw new Error('Choose a completed payment and an outstanding document.');
                        await allocatePayment({ ...base, paymentId: payment.id, allocations: [{ documentId: docId, amountMinor }] });
                    } else await postPayment({ ...base, direction: outgoing ? 'out' : 'in', partyId: party, financialAccountId: account, amountMinor, note: name });
                } else if (area === 'returns') {
                    await postSalesReturn({ ...base, invoiceId: original, items: returnable.map(item => ({ invoiceItemId: item.id, quantityMilli: parseMinorUnits(returnQuantities[item.id] ?? String(item.remainingMilli / 1000), 3), restock: item.kind === 'product' && (restock[item.id] ?? true) })).filter(item => item.quantityMilli !== 0) });
                }
                committed.current = true;
            }
            await refresh(); setSaved(true);
        } catch (cause) { setError(`${committed.current ? 'Saved locally. Retry to reload. ' : ''}${cause instanceof Error ? cause.message : 'Could not save transaction.'}`); }
        finally { busy.current = false; setSaving(false); }
    }
    if (saved)
        return <Shell heading={t('saved')}><AppText>{t('savedHelp')}</AppText>{area === 'payments' && mode !== 'allocate' && <AppText>{t('paymentHelp')}</AppText>}<Button label={t('viewRecords')} onPress={() => router.replace(`/${area}` as Href)}/></Shell>;
    if (mode === 'edit') return <Shell heading="Correct posted expense">{existing ? <CorrectionPanel key={`${db.business.id}:${existing.id}`} originalType="expense" originalId={existing.id}/> : <AppText>Expense unavailable.</AppText>}<Button label="View expenses" onPress={() => router.replace('/expenses')}/></Shell>;
    return <Shell heading={t(mode === 'new' ? area === 'expenses' ? 'newExpense' : area === 'accounts' ? 'newAccount' : 'newReturn' : mode, { defaultValue: title(mode) })}>
        {(area === 'expenses' || (area === 'accounts' && mode === 'new')) && <AppTextInput label={t(area === 'expenses' ? 'expenseName' : 'name')} value={name} onChangeText={setName} editable={!saving}/>}
        <View pointerEvents={saving ? 'none' : 'auto'}>
            {area === 'returns' ? <>
                <AppText>{t('salesReturnHelp')}</AppText>
                <ChoiceField label={t('originalInvoice')} value={original} onChange={value => { setOriginal(value); setReturnQuantities({}); setRestock({}); }} values={originalDocs.map(i => ({ id: i.id, name: i.number, detail: f.date(i.date), amount: f.money(select.invoiceBalance(db, i)) }))} disabled={saving}/>
                {!returnable.length && <AppText>No returnable lines in the selected document.</AppText>}
                {returnable.map(item => <Card key={item.id}>
                    <AppText>{item.name} · available {item.remainingMilli / 1000}</AppText>
                    <AppTextInput label="Return quantity" keyboardType="decimal-pad" value={returnQuantities[item.id] ?? String(item.remainingMilli / 1000)} onChangeText={value => setReturnQuantities(old => ({ ...old, [item.id]: value }))}/>
                    {item.kind === 'product' && <Button label={t((restock[item.id] ?? true) ? 'restockYes' : 'restockNo')} variant="secondary" onPress={() => setRestock(old => ({ ...old, [item.id]: !(old[item.id] ?? true) }))}/>}
                </Card>)}
            </> : <>
                {!(area === 'accounts' && mode === 'new') && <><AppTextInput label={t('amount')} keyboardType="decimal-pad" value={amount} onChangeText={setAmount}/>{mode !== 'allocate' && <><AppText>{t('account')}</AppText><AppText color="textSecondary">{t('accountHelp')}</AppText><Choices value={account} onChange={setAccount} values={db.accounts}/>{!db.accounts.length && <EmptyState title={t('noAccounts')} message={t('noAccountsHelp')} actionLabel={t('newAccount')} onAction={() => go('/accounts/new')}/>}</>}</>}
                {area === 'payments' && mode !== 'allocate' && <>
                    <AppText>{t(outgoing ? 'supplier' : 'customer')}</AppText>
                    <Card tone="info"><AppText>{t('paymentHelp')}</AppText></Card>
                    <Choices value={party} onChange={setParty} values={parties}/>
                    {!parties.length && <EmptyState title={t('noParties')} message={t('noPartiesHelp')} actionLabel={t(outgoing ? 'addSupplier' : 'addCustomer')} onAction={() => go(outgoing ? '/suppliers/new' : '/customers/new')}/>}
                </>}
                {mode === 'allocate' && <><Card tone="info"><AppText>{t('allocationHelp')}</AppText></Card><AppText>{t('available', { amount: f.money(payment && payment.kind !== 'refund' ? payment.amount - payment.allocations.reduce((s, a) => s + a.amount, 0) : 0) })}</AppText><AppText>{t('chooseBill')}</AppText><Choices value={docId} onChange={setDocId} values={allocateDocs.map(d => ({ id: d.id, name: t('billOption', { number: d.number, amount: f.money(d.balance) }) }))}/>{!allocateDocs.length && <EmptyState title={t('noBills')} message={t('noBillsHelp')}/>}</>}
                {mode === 'transfer' && <><AppText>{t('destination')}</AppText><Choices value={target} onChange={setTarget} values={db.accounts}/></>}
                {area === 'accounts' && mode !== 'transfer' && <Choices value={kind} onChange={setKind} values={(mode === 'new' ? ['cash', 'bank', 'wallet'] : ['deposit', 'withdrawal']).map(k => ({ id: k, name: title(k) }))}/>}
            </>}
        </View>
        {error ? <AppText color="danger">{error}</AppText> : null}
        <OptionalFinanceDetails>
            <AppTextInput label={t('date')} value={transactionDate} onChangeText={setTransactionDate} editable={!saving}/>
            {area !== 'returns' && area !== 'expenses' && !(area === 'accounts' && mode === 'new') && mode !== 'allocate' && <AppTextInput label={t('note')} value={name} onChangeText={setName} editable={!saving}/>}
            {area === 'expenses' && <View pointerEvents={saving ? 'none' : 'auto'}><AppText>{t('category')}</AppText><Choices value={category} onChange={setCategory} values={[{ id: '', name: t('uncategorized') }, ...db.expenseCategories]}/></View>}
        </OptionalFinanceDetails>
        <Button label={t(mode === 'allocate' ? 'allocate' : 'save')} loading={saving} disabled={(mode === 'allocate' && !docId) || (mode !== 'allocate' && area !== 'returns' && !(area === 'accounts' && mode === 'new') && !account) || (area === 'payments' && mode !== 'allocate' && !party)} onPress={save}/>
    </Shell>;
}
function Reports({ mode }: {
    mode: string;
}) {
    const db = useData();
    return db.persistedInventory ? <LocalReports mode={mode}/> : <SampleReports mode={mode}/>;
}

function LocalReports({ mode }: { mode: string }) {
    const { t } = useTranslation('financeV2');
    const db = useData(); const f = useFormatters();
    const { period: periodParam } = useLocalSearchParams<{ period?: string | string[] }>();
    const requestedPeriod = parseReportPeriod(periodParam);
    const [selection, setSelection] = useState({ requestedPeriod, period: requestedPeriod });
    // Reset only for a changed link, before rendering or fetching its report.
    if (selection.requestedPeriod !== requestedPeriod) {
        setSelection({ requestedPeriod, period: requestedPeriod });
    }
    const period = selection.requestedPeriod === requestedPeriod ? selection.period : requestedPeriod;
    const setPeriod = (value: PeriodKey) => setSelection({ requestedPeriod, period: value });
    const range = select.periodRange(period, todayLocal());
    type Report = Awaited<ReturnType<typeof getFinancialReport>>;
    const [loaded, setLoaded] = useState<{ dataset: typeof db; from: string; to: string; report?: Report; error?: string } | null>(null);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        if (mode === 'index' || mode === 'statements' || mode === 'targets') return;
        let cancelled = false;
        getFinancialReport(db.business.id, range.from, range.to).then(report => {
            if (!cancelled) setLoaded({ dataset: db, from: range.from, to: range.to, report });
        }).catch(cause => {
            if (!cancelled) setLoaded({ dataset: db, from: range.from, to: range.to, error: cause instanceof Error ? cause.message : 'Could not load report.' });
        });
        return () => { cancelled = true; };
    }, [db, range.from, range.to, mode, attempt]);
    if (mode === 'index') return <Shell heading={t('reports')}><ReportMenu /></Shell>;
    if (mode === 'statements') return <Shell heading="Account statements">{db.accounts.map(account => <Line key={account.id} name={account.name} amount={f.money(select.accountBalance(db, account.id))} onPress={() => go(`/accounts/${account.id}/statement`)}/>)}</Shell>;
    if (mode === 'targets') return <Shell heading="Sales targets"><AppText>Persistent sales targets are not yet available.</AppText></Shell>;
    const current = loaded?.dataset === db && loaded.from === range.from && loaded.to === range.to ? loaded : null;
    const report = current?.report;
    const lines: { name: string; amount: number; detail?: string }[] = [];
    if (report) {
        const balance = (key: string) => report.period.find(row => row.key === key)?.balanceMinor ?? 0;
        if (['profit-loss', 'margins', 'performance'].includes(mode)) {
            const cogs = balance('cost_of_goods_sold');
            lines.push({ name: 'Net revenue', amount: report.revenueMinor / 100 }, { name: 'Cost of goods sold', amount: cogs / 100 }, { name: 'Gross profit', amount: (report.revenueMinor - cogs) / 100 }, { name: 'Operating expenses', amount: (report.expenseMinor - cogs) / 100 }, { name: 'Net profit', amount: report.profitMinor / 100 });
        } else if (['sales', 'sales-breakdown', 'expenses'].includes(mode)) {
            lines.push(...report.period.filter(row => row.type === (mode === 'expenses' ? 'expense' : 'income')).map(row => ({ name: row.name, amount: (mode === 'expenses' ? row.balanceMinor : -row.balanceMinor) / 100 })));
        } else if (mode === 'cash-flow') {
            lines.push({ name: 'Opening balance', amount: report.openingCashMinor / 100 }, ...report.cashMovements.filter(row => row.sourceType !== 'account_transfer').map(row => ({ name: title(row.sourceType.replace(/_/g, ' ')), amount: (row.debitMinor - row.creditMinor) / 100 })), { name: 'Closing balance', amount: report.closingCashMinor / 100 });
        } else if (mode === 'balance-sheet') {
            lines.push({ name: 'Assets', amount: report.assetsMinor / 100 }, { name: 'Liabilities', amount: report.liabilitiesMinor / 100 }, { name: 'Equity including retained profit', amount: report.equityMinor / 100 }, { name: 'Balance check', amount: (report.assetsMinor - report.liabilitiesMinor - report.equityMinor) / 100 });
        } else if (mode === 'inventory') {
            lines.push(...report.stocks.map(row => ({ name: db.products.find(product => product.id === row.productId)?.name ?? row.productId, detail: `${db.warehouses.find(warehouse => warehouse.id === row.warehouseId)?.name ?? row.warehouseId} · quantity ${row.quantityMilli / 1000}`, amount: row.valueMinor / 100 })), { name: 'Total stock value', amount: report.inventoryValueMinor / 100 });
        } else if (mode === 'receivables' || mode === 'payables') {
            const incoming = mode === 'receivables';
            lines.push(...report.partyBalances.filter(row => row.partyType === (incoming ? 'customer' : 'supplier') && row.balanceMinor !== 0).map(row => ({ name: (incoming ? db.customers : db.suppliers).find(party => party.id === row.partyId)?.name ?? row.partyId, detail: title(row.accountKey.replace(/_/g, ' ')), amount: (incoming ? row.balanceMinor : -row.balanceMinor) / 100 })));
        }
    }
    const closing = ['balance-sheet', 'trial-balance', 'inventory', 'receivables', 'payables'].includes(mode);
    const trial = trialBalanceRows(report?.trialBalance ?? []);
    const trialDebit = trial.reduce((sum, row) => sum + row.debitMinor, 0);
    const trialCredit = trial.reduce((sum, row) => sum + row.creditMinor, 0);
    const metricName = (name: string) => t(`metrics.${name}`, { defaultValue: name });
    const heading = t(`questions.${mode}`, { defaultValue: title(mode) });
    const periodText = closing ? t('closingHelp', { date: f.date(range.to) }) : t('periodHelp', { from: f.date(range.from), to: f.date(range.to) });
    const empty = <EmptyState title={t('emptyReport')} message={t('emptyReportHelp')}/>;
    return <Shell heading={heading}>
        <Choices value={period} onChange={value => setPeriod(value as PeriodKey)} values={['today', 'week', 'month', 'year'].map(value => ({ id: value, name: t(value) }))}/>
        <AppText>{periodText}</AppText>
        {['profit-loss', 'margins', 'performance'].includes(mode) && <Card tone="warning"><AppText>{t('profitWarning')}</AppText></Card>}
        {mode === 'cash-flow' && <Card tone="info"><AppText>{t('cashHelp')}</AppText></Card>}
        {report && !closing && report.ledger.length === 0 && lines.length > 0 && empty}
        {!current ? <LoadingState compact label={t('loading')} /> : current.error ? <><AppText color="danger">{current.error}</AppText><Button label={t('retry')} onPress={() => setAttempt(value => value + 1)}/></> : mode === 'trial-balance' ? <>
            <AppText>{t('trialHelp', { date: f.date(range.to) })}</AppText>
            {trial.length ? trial.map(row => <Line key={row.id} name={row.name} detail={`${t('debit')}: ${f.money(row.debitMinor / 100)} · ${t('credit')}: ${f.money(row.creditMinor / 100)}`}/>) : empty}
            <Line name={t('total')} detail={`${t('debit')}: ${f.money(trialDebit / 100)} · ${t('credit')}: ${f.money(trialCredit / 100)}`}/>
            <Line name={t('difference')} amount={f.money((trialDebit - trialCredit) / 100)}/>
        </> : mode === 'general-ledger' && report ? <>
            <AppText>{t('debit')} {f.money(report.ledger.reduce((sum, row) => sum + row.debitMinor, 0) / 100)} · {t('credit')} {f.money(report.ledger.reduce((sum, row) => sum + row.creditMinor, 0) / 100)}</AppText>
            {report.ledger.length ? report.ledger.map(row => <Line key={row.id} name={`${row.number} · ${row.accountName}`} detail={`${f.date(row.date)} · ${row.description} · ${t('debit')} ${f.money(row.debitMinor / 100)} · ${t('credit')} ${f.money(row.creditMinor / 100)}`}/>) : empty}
        </> : lines.length ? lines.map((line, index) => <Line key={`${line.name}-${index}`} {...line} name={metricName(line.name)} amount={f.money(line.amount)}/>) : empty}
        {report && <ExportTableButtons title={`${heading} ${range.from} to ${range.to}`} notes={`${db.business.currency} · ${periodText}`}
            columns={mode === 'trial-balance' ? ['Account', `${t('debit')} (${db.business.currency})`, `${t('credit')} (${db.business.currency})`] : mode === 'general-ledger' ? ['Date', 'Entry', 'Account', 'Description', t('debit'), t('credit')] : ['Description', 'Detail', `Amount (${db.business.currency})`]}
            rows={mode === 'trial-balance' ? [...trial.map(row => [row.name, (row.debitMinor / 100).toFixed(2), (row.creditMinor / 100).toFixed(2)]), [t('total'), (trialDebit / 100).toFixed(2), (trialCredit / 100).toFixed(2)]] : mode === 'general-ledger' ? report.ledger.map(row => [row.date, row.number, row.accountName, row.description, (row.debitMinor / 100).toFixed(2), (row.creditMinor / 100).toFixed(2)]) : lines.map(line => [metricName(line.name), line.detail ?? '', line.amount.toFixed(2)])}/>
        }
        <AppText color="textSecondary">{t('localRecords')}</AppText>
    </Shell>;
}

function SampleReports({ mode }: {
    mode: string;
}) {
    const { t } = useTranslation('financeV2');
    const db = useData();
    const f = useFormatters();
    const [period, setPeriod] = useState<PeriodKey>('month');
    const range = select.periodRange(period);
    const pl = select.profitAndLoss(db, range);
    const flow = select.cashFlow(db, range);
    const lines: {
        name: string;
        amount: number;
        detail?: string;
    }[] = [];
    if (mode === 'index')
        return <Shell heading={t('reports')}><ReportMenu sample /></Shell>;
    if (mode === 'trial-balance') return <Shell heading={t('questions.trial-balance')}><AppText>{t('sampleTrial')}</AppText></Shell>;
    if (['profit-loss', 'margins', 'sales', 'sales-breakdown'].includes(mode))
        lines.push(...pl.sections.find(s => s.id === 'revenue')!.rows.map(r => ({ name: r.label, amount: r.amount })), { name: 'Net revenue', amount: pl.totals.revenue }, { name: 'Cost of goods sold', amount: pl.totals.cogs }, { name: 'Gross profit', amount: pl.totals.grossProfit }, { name: 'Net profit', amount: pl.totals.netProfit });
    else if (mode === 'expenses')
        lines.push(...pl.sections.find(s => s.id === 'expenses')!.rows.map(r => ({ name: r.label, amount: r.amount })));
    else if (mode === 'cash-flow')
        lines.push({ name: 'Opening balance', amount: flow.openingBalance }, ...flow.inflows.map(r => ({ name: r.label, amount: r.amount })), ...flow.outflows.map(r => ({ name: r.label, amount: -r.amount })), { name: 'Closing balance', amount: flow.closingBalance });
    else if (mode === 'statements')
        return <Shell heading="Account statements">{db.accounts.map(a => <Line key={a.id} name={a.name} amount={f.money(select.accountBalance(db, a.id))} onPress={() => go(`/accounts/${a.id}/statement`)}/>)}</Shell>;
    else if (mode === 'receivables' || mode === 'payables') {
        const docs = mode === 'receivables' ? db.invoices : db.purchases;
        docs.forEach(d => { const amount = mode === 'receivables' ? select.invoiceBalance(db, db.invoices.find(i => i.id === d.id)!) : select.purchaseBalance(db, db.purchases.find(i => i.id === d.id)!); if (amount > 0)
            lines.push({ name: d.number, detail: `Due ${d.dueDate}`, amount }); });
    }
    else {
        const result = mode === 'balance-sheet' ? select.balanceSheet(db, range.to) : mode === 'general-ledger' ? select.generalLedger(db, range) : mode === 'inventory' ? select.stockValuation(db) : mode === 'targets' ? select.salesTargets(db) : select.businessPerformance(db);
        return <Shell heading={title(mode)}>{['balance-sheet', 'general-ledger'].includes(mode) && <Choices value={period} onChange={v => setPeriod(v as PeriodKey)} values={['today', 'week', 'month', 'year'].map(p => ({ id: p, name: title(p) }))}/>}<AppText>{mode === 'inventory' || mode === 'performance' || mode === 'targets' ? 'Current sample snapshot' : `${f.date(range.from)} – ${f.date(range.to)}`}</AppText><ReportValues value={result}/></Shell>;
    }
    return <Shell heading={t(`questions.${mode}`, { defaultValue: title(mode) })}>
        <Choices value={period} onChange={v => setPeriod(v as PeriodKey)} values={['today', 'week', 'month', 'year'].map(p => ({ id: p, name: t(p) }))}/>
        <AppText>{mode === 'receivables' || mode === 'payables' ? 'All outstanding documents · current balances' : `${f.date(range.from)} – ${f.date(range.to)}`}</AppText>
        {['profit-loss', 'margins', 'sales', 'sales-breakdown'].includes(mode) && <Card tone="warning"><AppText>{t('profitWarning')}</AppText></Card>}
        {mode === 'cash-flow' && <Card tone="info"><AppText>{t('cashHelp')}</AppText></Card>}
        {lines.length ? <><Card><BarChart labels={lines.map(l => t(`metrics.${l.name}`, { defaultValue: l.name }))} series={[{ key: 'amount', label: t('amount'), values: lines.map(l => l.amount) }]} formatValue={f.money}/></Card>{lines.map((l, i) => <Line key={`${l.name}-${i}`} {...l} name={t(`metrics.${l.name}`, { defaultValue: l.name })} amount={f.money(l.amount)}/>)}</> : <EmptyState title={t('emptyReport')} message={t('emptyReportHelp')}/>}
        <AppText color="textSecondary">{t('sampleHelp')}</AppText>
    </Shell>;
}
function ReportValues({ value, label }: {
    value: unknown;
    label?: string;
}) {
    if (value == null || typeof value === 'boolean')
        return null;
    if (typeof value !== 'object')
        return <AppText>{label ? `${title(label.replace(/([A-Z])/g, ' $1'))}: ` : ''}{typeof value === 'number' ? value.toLocaleString() : String(value)}</AppText>;
    if (Array.isArray(value))
        return <View style={{ gap: 10 }}>{value.map((v, i) => <Card key={i}><ReportValues value={v}/></Card>)}</View>;
    return <View style={{ gap: 8 }}>{label && <AppText variant="title">{title(label)}</AppText>}{Object.entries(value).filter(([k]) => !k.toLowerCase().endsWith('id')).map(([k, v]) => <ReportValues key={k} label={k} value={v}/>)}</View>;
}
