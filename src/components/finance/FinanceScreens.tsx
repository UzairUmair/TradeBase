import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { AppText, AppTextInput, AppButton as Button, Card, EmptyState, ScreenContainer } from '@/components/ui';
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
import { postPurchaseReturn } from '@/services/purchaseReturnService';
import { postRefund } from '@/services/refundService';
import { ExportDocumentButton } from '@/components/documents/ExportDocumentButton';
import { ExportTableButtons } from '@/components/documents/ExportTableButtons';
import { createFinancialAccount, postAccountTransfer, postOwnerAdjustment } from '@/services/accountService';
import { getFinancialReport } from '@/services/reportService';
import type { PeriodKey } from '@/types';
type Area = 'payments' | 'expenses' | 'accounts' | 'returns' | 'reports';
const title = (s: string) => s.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
const go = (path: string) => router.push(path as Href);
function Choices({ values, value, onChange }: {
    values: {
        id: string;
        name: string;
    }[];
    value: string;
    onChange: (v: string) => void;
}) {
    return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{values.map(v => <Button key={v.id} label={v.name} variant={value === v.id ? 'primary' : 'secondary'} size="sm" onPress={() => onChange(v.id)}/>)}</View>;
}
function Shell({ heading, children }: {
    heading: string;
    children: React.ReactNode;
}) {
    return <ScreenContainer><View style={{ gap: 16, paddingBottom: 24 }}><AppText variant="h2">{heading}</AppText><AppText color="textSecondary">Local business workspace</AppText>{children}</View></ScreenContainer>;
}
function Line({ name, detail, amount, onPress }: {
    name: string;
    detail?: string;
    amount?: string;
    onPress?: () => void;
}) {
    return <Card onPress={onPress}><View style={{ gap: 6 }}><AppText variant="title">{name}</AppText>{detail && <AppText color="textSecondary">{detail}</AppText>}{amount && <AppText variant="amountMd">{amount}</AppText>}</View></Card>;
}
export function FinanceScreen({ area, mode = 'index' }: {
    area: Area;
    mode?: string;
}) {
    const db = useData();
    const f = useFormatters();
    const { id } = useLocalSearchParams<{
        id: string;
    }>();
    const [search, setSearch] = useState('');
    const [filter, setFilter] = useState('all');
    const create = ['new', 'receive', 'pay-supplier', 'refund', 'transfer', 'transaction', 'edit', 'allocate'].includes(mode);
    if (area === 'reports')
        return <Reports mode={mode}/>;
    if (create)
        return <FinanceForm key={`${db.business.id}-${area}-${mode}-${id}`} area={area} mode={mode} id={id}/>;
    const rows = area === 'payments' ? db.payments.map(p => ({ id: p.id, name: p.number, detail: `${p.date} · ${p.direction === 'in' ? 'Received' : 'Paid'} · ${p.method} · ${p.status}`, amount: p.amount, kind: p.direction })) : area === 'expenses' ? db.expenses.filter(e => mode !== 'recurring' || (e.recurring && e.state !== 'reversed')).map(e => ({ id: e.id, name: e.title, detail: `${e.date} · ${db.expenseCategories.find(c => c.id === e.categoryId)?.name ?? 'Other'} · ${e.payee} · ${e.state ?? 'posted'}`, amount: e.amount, kind: e.categoryId })) : area === 'accounts' ? db.accounts.map(a => ({ id: a.id, name: a.name, detail: `${a.type} · ${a.maskedNumber ?? a.provider ?? ''}`, amount: select.accountBalance(db, a.id), kind: a.type })) : db.returns.map(r => ({ id: r.id, name: r.number, detail: `${r.date} · ${r.type} return · ${r.reason.replace(/_/g, ' ')} · ${r.settlement}`, amount: returnValue(r), kind: r.type }));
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
                <AppText>{payment?.note || 'No additional notes'}</AppText>
                {payment?.kind === 'opening_settlement' ? <AppText>Settles historical opening debt. This payment has no reusable advance to allocate.</AppText> : payment?.kind === 'refund' ? <AppText>Refund settled against {payment.partyType} credit.</AppText> : <><AppText>Allocated: {f.money(payment?.allocations.reduce((s, a) => s + a.amount, 0) ?? 0)}</AppText><Button label="Allocate payment" onPress={() => go(`/payments/allocate?id=${id}`)}/></>}
                <Button label="View receipt" variant="secondary" onPress={() => go(`/payments/${id}/receipt`)}/>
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
    const visible = rows.filter(r => (filter === 'all' || r.kind === filter) && `${r.name} ${r.detail}`.toLowerCase().includes(search.toLowerCase()));
    const reversedExpenseIds = new Set(db.expenses.filter(e => e.state === 'reversed').map(e => e.id));
    const activeTotal = visible.reduce((sum, row) => sum + (area === 'expenses' && reversedExpenseIds.has(row.id) ? 0 : row.amount), 0);
    const actions = area === 'payments' ? ['receive', 'pay-supplier', 'outstanding', 'refund'] : area === 'expenses' ? ['new', 'categories', 'recurring'] : area === 'accounts' ? ['new', 'transfer', 'transaction', 'closing'] : ['new'];
    return <Shell heading={mode === 'index' ? title(area) : title(mode)}><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{actions.map(a => <Button key={a} label={title(a)} size="sm" onPress={() => go(`/${area}/${a}`)}/>)}</View><AppTextInput label="Search records" value={search} onChangeText={setSearch}/><Choices value={filter} onChange={setFilter} values={[{ id: 'all', name: 'All' }, ...Array.from(new Set(rows.map(r => r.kind))).map(k => ({ id: k, name: title(k) }))]}/><AppText>{visible.length} records · {f.money(activeTotal)}{area === 'expenses' ? ' active' : ''}</AppText>{visible.length ? visible.map(r => <Line key={r.id} {...r} amount={f.money(r.amount)} onPress={() => go(`/${area}/${r.id}`)}/>) : <EmptyState title="No matching records" message="Try another filter or create a record."/>}</Shell>;
}
function FinanceForm({ area, mode, id }: {
    area: Area;
    mode: string;
    id?: string;
}) {
    const db = useData();
    const { refresh } = useDataActions();
    const f = useFormatters();
    const existing = db.expenses.find(e => e.id === id);
    const [name, setName] = useState(existing?.title ?? '');
    const [amount, setAmount] = useState(existing ? String(existing.amount) : '');
    const [account, setAccount] = useState(existing?.accountId ?? db.accounts[0]?.id ?? '');
    const [target, setTarget] = useState(db.accounts[1]?.id ?? '');
    const [category, setCategory] = useState(existing?.categoryId ?? db.expenseCategories[0]?.id ?? '');
    const outgoing = mode === 'pay-supplier';
    const [refundPartyType, setRefundPartyType] = useState<'customer' | 'supplier'>('customer');
    const parties = outgoing || (mode === 'refund' && refundPartyType === 'supplier') ? db.suppliers : db.customers;
    const [party, setParty] = useState(parties[0]?.id ?? '');
    const [kind, setKind] = useState(mode === 'transaction' ? 'deposit' : 'cash');
    const invoices = db.invoices.filter(i => i.state === 'final' && i.customerId);
    const [returnType, setReturnType] = useState<'sale' | 'purchase'>('sale');
    const originalDocs = returnType === 'purchase' ? db.purchases.filter(p => p.state === 'final') : invoices;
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
    const allocateDocs = payment?.direction === 'out' ? db.purchases.filter(p => p.supplierId === payment.partyId && p.state === 'final') : invoices.filter(i => i.customerId === payment?.partyId);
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
                    if (mode === 'refund') {
                        await postRefund({ ...base, partyType: refundPartyType, partyId: party, financialAccountId: account, amountMinor, note: name });
                    } else if (mode === 'allocate') {
                        if (!payment || payment.status !== 'completed' || !docId) throw new Error('Choose a completed payment and an outstanding document.');
                        await allocatePayment({ ...base, paymentId: payment.id, allocations: [{ documentId: docId, amountMinor }] });
                    } else await postPayment({ ...base, direction: outgoing ? 'out' : 'in', partyId: party, financialAccountId: account, amountMinor, note: name });
                } else if (area === 'returns') {
                    if (returnType === 'purchase') {
                        await postPurchaseReturn({ ...base, purchaseId: original, items: returnable.map(item => ({ purchaseItemId: item.id, quantityMilli: parseMinorUnits(returnQuantities[item.id] ?? String(item.remainingMilli / 1000), 3) })).filter(item => item.quantityMilli !== 0) });
                    } else await postSalesReturn({ ...base, invoiceId: original, items: returnable.map(item => ({ invoiceItemId: item.id, quantityMilli: parseMinorUnits(returnQuantities[item.id] ?? String(item.remainingMilli / 1000), 3), restock: item.kind === 'product' && (restock[item.id] ?? true) })).filter(item => item.quantityMilli !== 0) });
                }
                committed.current = true;
            }
            await refresh(); setSaved(true);
        } catch (cause) { setError(`${committed.current ? 'Saved locally. Retry to reload. ' : ''}${cause instanceof Error ? cause.message : 'Could not save transaction.'}`); }
        finally { busy.current = false; setSaving(false); }
    }
    if (saved)
        return <Shell heading="Saved on this device"><AppText>The record and its related postings have been saved to the local database.</AppText><Button label="View records" onPress={() => router.replace(`/${area}` as Href)}/></Shell>;
    if (mode === 'edit') return <Shell heading="Correct posted expense">{existing ? <CorrectionPanel key={`${db.business.id}:${existing.id}`} originalType="expense" originalId={existing.id}/> : <AppText>Expense unavailable.</AppText>}<Button label="View expenses" onPress={() => router.replace('/expenses')}/></Shell>;
    return <Shell heading={title(mode === 'new' ? `New ${area.slice(0, -1)}` : mode)}>
        <AppTextInput label="Date (YYYY-MM-DD)" value={transactionDate} onChangeText={setTransactionDate}/>
        {area !== 'returns' && <AppTextInput label={area === 'expenses' || (area === 'accounts' && mode === 'new') ? 'Name' : 'Note'} value={name} onChangeText={setName}/>}
        <View pointerEvents={saving ? 'none' : 'auto'}>
            {area === 'returns' ? <>
                <Choices value={returnType} onChange={value => {
                    const type = value as 'sale' | 'purchase'; setReturnType(type);
                    setOriginal((type === 'purchase' ? db.purchases.filter(p => p.state === 'final') : invoices)[0]?.id ?? '');
                    setReturnQuantities({}); setRestock({});
                }} values={[{ id: 'sale', name: 'Customer return' }, { id: 'purchase', name: 'Supplier return' }]}/>
                <AppText>{returnType === 'sale' ? 'Return quantities from a posted invoice. Paid portions become customer credit.' : 'Return stock from the original purchase warehouse. Paid portions become supplier credit. Cash settlement is recorded separately under Refunds.'} Enter zero to skip a line.</AppText>
                <Choices value={original} onChange={value => { setOriginal(value); setReturnQuantities({}); setRestock({}); }} values={originalDocs.map(i => ({ id: i.id, name: i.number }))}/>
                {!returnable.length && <AppText>No returnable lines in the selected document.</AppText>}
                {returnable.map(item => <Card key={item.id}>
                    <AppText>{item.name} · available {item.remainingMilli / 1000}</AppText>
                    <AppTextInput label="Return quantity" keyboardType="decimal-pad" value={returnQuantities[item.id] ?? String(item.remainingMilli / 1000)} onChangeText={value => setReturnQuantities(old => ({ ...old, [item.id]: value }))}/>
                    {returnType === 'sale' && item.kind === 'product' && <Button label={(restock[item.id] ?? true) ? 'Restock: yes' : 'Restock: no'} variant="secondary" onPress={() => setRestock(old => ({ ...old, [item.id]: !(old[item.id] ?? true) }))}/>}
                </Card>)}
            </> : <>
                {!(area === 'accounts' && mode === 'new') && <><AppTextInput label="Amount" keyboardType="decimal-pad" value={amount} onChangeText={setAmount}/>{mode !== 'allocate' && <><AppText>Account</AppText><Choices value={account} onChange={setAccount} values={db.accounts}/></>}</>}
                {area === 'expenses' && <Choices value={category} onChange={setCategory} values={db.expenseCategories}/>}
                {area === 'payments' && mode !== 'allocate' && <>
                    {mode === 'refund' && <>
                        <Choices value={refundPartyType} onChange={value => { const type = value as 'customer' | 'supplier'; setRefundPartyType(type); setParty((type === 'customer' ? db.customers : db.suppliers)[0]?.id ?? ''); }} values={[{ id: 'customer', name: 'Refund customer' }, { id: 'supplier', name: 'Receive supplier refund' }]}/>
                        <AppText>Settles existing party credit. Available credit now: {f.money((db.persistedPartyBalances ?? []).filter(row => row.partyType === refundPartyType && row.partyId === party && row.accountKey === (refundPartyType === 'customer' ? 'customer_advances' : 'supplier_advances')).reduce((sum, row) => sum + row.balanceMinor * (refundPartyType === 'customer' ? -1 : 1), 0) / 100)}. Dated credit and funds are checked when saving.</AppText>
                    </>}
                    <AppText>{outgoing || (mode === 'refund' && refundPartyType === 'supplier') ? 'Supplier' : 'Customer'}{mode !== 'refund' ? ' · saved as unallocated credit' : ''}</AppText>
                    <Choices value={party} onChange={setParty} values={parties}/>
                </>}
                {mode === 'allocate' && <><AppText>Unallocated on receipt: {f.money(payment && payment.kind !== 'refund' ? payment.amount - payment.allocations.reduce((s, a) => s + a.amount, 0) : 0)}. Available party credit is checked on save.</AppText><Choices value={docId} onChange={setDocId} values={allocateDocs.map(d => ({ id: d.id, name: d.number }))}/></>}
                {mode === 'transfer' && <><AppText>Destination account</AppText><Choices value={target} onChange={setTarget} values={db.accounts}/></>}
                {area === 'accounts' && mode !== 'transfer' && <Choices value={kind} onChange={setKind} values={(mode === 'new' ? ['cash', 'bank', 'wallet'] : ['deposit', 'withdrawal']).map(k => ({ id: k, name: title(k) }))}/>}
            </>}
        </View>
        {error && <AppText color="danger">{error}</AppText>}
        <Button label="Save locally" loading={saving} onPress={save}/>
    </Shell>;
}
const reportNames = ['profit-loss', 'sales', 'sales-breakdown', 'expenses', 'cash-flow', 'balance-sheet', 'general-ledger', 'inventory', 'receivables', 'payables', 'margins', 'performance', 'targets', 'statements'];
function Reports({ mode }: {
    mode: string;
}) {
    const db = useData();
    return db.persistedInventory ? <LocalReports mode={mode}/> : <SampleReports mode={mode}/>;
}

function LocalReports({ mode }: { mode: string }) {
    const db = useData(); const f = useFormatters();
    const [period, setPeriod] = useState<PeriodKey>('month');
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
    if (mode === 'index') return <Shell heading="Reports"><AppText>Reports use posted local journal entries and inventory movements.</AppText>{reportNames.map(name => <Line key={name} name={title(name)} detail="View report →" onPress={() => go(`/reports/${name}`)}/>)}</Shell>;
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
    return <Shell heading={title(mode)}><Choices value={period} onChange={value => setPeriod(value as PeriodKey)} values={['today', 'week', 'month', 'year'].map(value => ({ id: value, name: title(value) }))}/><AppText>{f.date(range.from)} – {f.date(range.to)}{['balance-sheet', 'inventory', 'receivables', 'payables'].includes(mode) ? ' · closing balances as of end date' : ''}</AppText>{!current ? <AppText>Loading local postings…</AppText> : current.error ? <><AppText color="danger">{current.error}</AppText><Button label="Retry" onPress={() => setAttempt(value => value + 1)}/></> : mode === 'general-ledger' && report ? <><AppText>Debits {f.money(report.debitMinor / 100)} · credits {f.money(report.creditMinor / 100)} · cumulative through end date</AppText>{report.ledger.map(row => <Line key={row.id} name={`${row.number} · ${row.accountName}`} detail={`${row.date} · ${row.description} · debit ${f.money(row.debitMinor / 100)} · credit ${f.money(row.creditMinor / 100)}`}/>)}</> : lines.map((line, index) => <Line key={`${line.name}-${index}`} {...line} amount={f.money(line.amount)}/>)}
        {report && <ExportTableButtons title={`${title(mode)} ${range.from} to ${range.to}`} notes={`Currency: ${db.business.currency}. Balance sheet, inventory, party balances and general ledger are cumulative through ${range.to}. Other reports cover the selected period.`} columns={mode === 'general-ledger' ? ['Date', 'Entry', 'Account', 'Description', 'Debit', 'Credit'] : ['Description', 'Detail', `Amount (${db.business.currency})`]} rows={mode === 'general-ledger' ? report.ledger.map(row => [row.date, row.number, row.accountName, row.description, (row.debitMinor / 100).toFixed(2), (row.creditMinor / 100).toFixed(2)]) : lines.map(line => [line.name, line.detail ?? '', line.amount.toFixed(2)])}/>}
        <AppText color="textSecondary">Local posted records</AppText>
    </Shell>;
}

function SampleReports({ mode }: {
    mode: string;
}) {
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
        return <Shell heading="Reports"><AppText>Explore your sample business. All reports use the same session records as your lists.</AppText>{reportNames.map(r => <Line key={r} name={title(r)} detail="View report →" onPress={() => go(`/reports/${r}`)}/>)}</Shell>;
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
    return <Shell heading={title(mode)}><Choices value={period} onChange={v => setPeriod(v as PeriodKey)} values={['today', 'week', 'month', 'year'].map(p => ({ id: p, name: title(p) }))}/><AppText>{mode === 'receivables' || mode === 'payables' ? 'All outstanding documents · current balances' : `${f.date(range.from)} – ${f.date(range.to)}`}</AppText>{lines.length ? <><Card><BarChart labels={lines.map(l => l.name)} series={[{ key: 'amount', label: 'Amount', values: lines.map(l => l.amount) }]} formatValue={f.money}/></Card>{lines.map((l, i) => <Line key={`${l.name}-${i}`} {...l} amount={f.money(l.amount)}/>)}</> : <EmptyState title="No activity" message="No records match this reporting period."/>}<AppText color="textSecondary">Live sample report · no export or external delivery</AppText></Shell>;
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
