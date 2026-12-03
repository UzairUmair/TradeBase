import { useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { AppText, AppTextInput, AppButton as Button, Card, EmptyState, ScreenContainer } from '@/components/ui';
import { BarChart } from '@/components/charts/BarChart';
import { useData, useFormatters, useDataActions } from '@/hooks/useData';
import * as select from '@/mock/selectors';
import { DEMO_TODAY } from '@/utils/format';
import { returnTotals } from '@/utils/calc';
import type { PeriodKey } from '@/types';
type Area = 'payments' | 'expenses' | 'accounts' | 'returns' | 'reports';
const title = (s: string) => s.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
const go = (path: string) => router.push(path as Href);
const uid = () => `session-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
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
    return <ScreenContainer><View style={{ gap: 16, paddingBottom: 24 }}><AppText variant="h2">{heading}</AppText><AppText color="textSecondary">Sample business · changes last for this session</AppText>{children}</View></ScreenContainer>;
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
    const rows = area === 'payments' ? db.payments.map(p => ({ id: p.id, name: p.number, detail: `${p.date} · ${p.direction === 'in' ? 'Received' : 'Paid'} · ${p.method} · ${p.status}`, amount: p.amount, kind: p.direction })) : area === 'expenses' ? db.expenses.filter(e => mode !== 'recurring' || e.recurring).map(e => ({ id: e.id, name: e.title, detail: `${e.date} · ${db.expenseCategories.find(c => c.id === e.categoryId)?.name ?? 'Other'} · ${e.payee}`, amount: e.amount, kind: e.categoryId })) : area === 'accounts' ? db.accounts.map(a => ({ id: a.id, name: a.name, detail: `${a.type} · ${a.maskedNumber ?? a.provider ?? ''}`, amount: select.accountBalance(db, a.id), kind: a.type })) : db.returns.map(r => ({ id: r.id, name: r.number, detail: `${r.date} · ${r.type} return · ${r.reason.replace(/_/g, ' ')} · ${r.settlement}`, amount: returnTotals(r.items, r.taxRate).total, kind: r.type }));
    const selected = id ? rows.find(r => r.id === id) : undefined;
    if (id && !selected)
        return <Shell heading="Record not found"><EmptyState title="This record is unavailable" message="Switch back to its business or choose another record."/></Shell>;
    if (selected)
        return <Shell heading={mode === 'receipt' ? 'Payment receipt' : mode === 'credit-note' ? 'Credit note' : selected.name}><Line {...selected} amount={f.money(selected.amount)}/>{area === 'accounts' ? select.accountTransactions(db, id).map(t => <Line key={t.id} name={t.refNumber || t.description} detail={`${t.date} · ${t.description}`} amount={`${t.direction === 'in' ? '+' : '−'} ${f.money(t.amount)}`}/>) : area === 'returns' ? db.returns.find(r => r.id === id)?.items.map(i => <Line key={i.lineId} name={i.name} detail={`${i.qty} × ${f.money(i.unitPrice)} · ${i.restock ? 'Restocked' : 'Not restocked'}`}/>) : null}{area === 'expenses' && <Button label="Edit expense" onPress={() => go(`/expenses/${id}/edit`)}/>}{area === 'payments' && <><AppText>{db.payments.find(p => p.id === id)?.note || 'No additional notes'}</AppText><AppText>Allocated: {f.money(db.payments.find(p => p.id === id)?.allocations.reduce((s, a) => s + a.amount, 0) ?? 0)}</AppText><Button label="Allocate payment" onPress={() => go(`/payments/allocate?id=${id}`)}/><Button label="View receipt" variant="secondary" onPress={() => go(`/payments/${id}/receipt`)}/></>}{area === 'returns' && mode !== 'credit-note' && <Button label="View credit note" onPress={() => go(`/returns/${id}/credit-note`)}/>}{['receipt', 'credit-note'].includes(mode) && <AppText color="textSecondary">On-screen mock document. No file has been exported or sent.</AppText>}</Shell>;
    if (mode === 'categories')
        return <Shell heading="Expense categories">{db.expenseCategories.map(c => <Line key={c.id} name={c.name} amount={f.money(db.expenses.filter(e => e.categoryId === c.id).reduce((s, e) => s + e.amount, 0))}/>)}</Shell>;
    if (mode === 'outstanding')
        return <Reports mode="receivables"/>;
    if (mode === 'closing')
        return <Shell heading="Account closing balances"><AppText>As of {f.date(DEMO_TODAY)}. Transfers move money between accounts, not income.</AppText>{rows.map(r => <Line key={r.id} {...r} amount={f.money(r.amount)}/>)}</Shell>;
    const visible = rows.filter(r => (filter === 'all' || r.kind === filter) && `${r.name} ${r.detail}`.toLowerCase().includes(search.toLowerCase()));
    const actions = area === 'payments' ? ['receive', 'pay-supplier', 'outstanding', 'refund'] : area === 'expenses' ? ['new', 'categories', 'recurring'] : area === 'accounts' ? ['new', 'transfer', 'transaction', 'closing'] : ['new'];
    return <Shell heading={mode === 'index' ? title(area) : title(mode)}><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{actions.map(a => <Button key={a} label={title(a)} size="sm" onPress={() => go(`/${area}/${a}`)}/>)}</View><AppTextInput label="Search records" value={search} onChangeText={setSearch}/><Choices value={filter} onChange={setFilter} values={[{ id: 'all', name: 'All' }, ...Array.from(new Set(rows.map(r => r.kind))).map(k => ({ id: k, name: title(k) }))]}/><AppText>{visible.length} records · {f.money(visible.reduce((s, r) => s + r.amount, 0))}</AppText>{visible.length ? visible.map(r => <Line key={r.id} {...r} amount={f.money(r.amount)} onPress={() => go(`/${area}/${r.id}`)}/>) : <EmptyState title="No matching records" message="Try another filter or create a record."/>}</Shell>;
}
function FinanceForm({ area, mode, id }: {
    area: Area;
    mode: string;
    id?: string;
}) {
    const db = useData();
    const { add, update } = useDataActions();
    const f = useFormatters();
    const existing = db.expenses.find(e => e.id === id);
    const [name, setName] = useState(existing?.title ?? '');
    const [amount, setAmount] = useState(existing ? String(existing.amount) : '');
    const [account, setAccount] = useState(existing?.accountId ?? db.accounts[0]?.id ?? '');
    const [target, setTarget] = useState(db.accounts[1]?.id ?? '');
    const [category, setCategory] = useState(existing?.categoryId ?? db.expenseCategories[0]?.id ?? '');
    const outgoing = mode === 'pay-supplier';
    const parties = outgoing ? db.suppliers : db.customers;
    const [party, setParty] = useState(parties[0]?.id ?? '');
    const [kind, setKind] = useState('cash');
    const invoices = db.invoices.filter(i => i.state === 'final');
    const [original, setOriginal] = useState(invoices[0]?.id ?? '');
    const [error, setError] = useState('');
    const [saved, setSaved] = useState(false);
    const payment = db.payments.find(p => p.id === id);
    const allocateDocs = payment?.direction === 'out' ? db.purchases.filter(p => p.supplierId === payment.partyId && p.state === 'final') : invoices.filter(i => i.customerId === payment?.partyId);
    const [docId, setDocId] = useState(allocateDocs[0]?.id ?? '');
    function save() {
        if (mode === 'edit' && !existing)
            return setError('Expense not found in this business.');
        const n = Number(amount);
        const recordId = uid();
        setError('');
        if (area !== 'returns' && !(area === 'accounts' && mode === 'new') && (!Number.isFinite(n) || n <= 0))
            return setError('Enter an amount greater than zero.');
        if (area !== 'returns' && !(area === 'accounts' && mode === 'new') && !account)
            return setError('Create an account first.');
        if (area === 'expenses') {
            if (!name.trim() || !category)
                return setError('Enter a title and select a category.');
            const record = { title: name.trim(), amount: n, categoryId: category, date: existing?.date ?? DEMO_TODAY, method: 'cash' as const, accountId: account, payee: existing?.payee ?? '', notes: existing?.notes ?? '', hasReceipt: existing?.hasReceipt ?? false };
            if (mode === 'edit' && existing)
                update('expenses', existing.id, record);
            else
                add('expenses', { id: recordId, number: `EXP-${db.expenses.length + 1}`, ...record });
        }
        else if (area === 'accounts') {
            if (mode === 'new') {
                if (!name.trim())
                    return setError('Enter an account name.');
                add('accounts', { id: recordId, name: name.trim(), type: kind as 'cash' | 'bank' | 'wallet', openingBalance: 0, provider: '', maskedNumber: '' });
            }
            else if (mode === 'transfer') {
                if (!target || account === target)
                    return setError('Select two different accounts.');
                if (n > select.accountBalance(db, account))
                    return setError('The source account has insufficient funds.');
                add('transfers', { id: recordId, number: `TRF-${db.transfers.length + 1}`, fromAccountId: account, toAccountId: target, amount: n, date: DEMO_TODAY, note: name });
            }
            else
                add('accountAdjustments', { id: recordId, number: `ADJ-${db.accountAdjustments.length + 1}`, accountId: account, type: kind === 'withdrawal' ? 'withdrawal' : 'deposit', amount: n, date: DEMO_TODAY, note: name });
        }
        else if (area === 'payments') {
            if (mode === 'allocate') {
                if (!payment || payment.status !== 'completed' || !docId)
                    return setError('Choose a completed payment and an outstanding document.');
                const available = payment.amount - payment.allocations.reduce((s, a) => s + a.amount, 0);
                const due = payment.direction === 'in' ? select.invoiceBalance(db, db.invoices.find(d => d.id === docId)!) : select.purchaseBalance(db, db.purchases.find(d => d.id === docId)!);
                if (n > available || n > due)
                    return setError('Allocation exceeds the unallocated payment or document balance.');
                update('payments', payment.id, { allocations: [...payment.allocations, { docId, amount: n }] });
            }
            else {
                if (!party)
                    return setError('Select a party.');
                add('payments', { id: recordId, number: `PAY-${db.payments.length + 1}`, direction: outgoing ? 'out' : 'in', partyId: party, date: DEMO_TODAY, amount: n, method: 'cash', accountId: account, allocations: [], note: name, status: 'completed' });
            }
        }
        else if (area === 'returns') {
            const invoice = invoices.find(i => i.id === original);
            if (!invoice)
                return setError('Select a posted sales invoice.');
            const items = invoice.items.filter(i => i.kind === 'product').map(i => ({ lineId: i.id, productId: i.refId!, name: i.name, qty: i.qty - db.returns.filter(r => r.originalId === invoice.id).flatMap(r => r.items).filter(r => r.lineId === i.id).reduce((s, r) => s + r.qty, 0), unitPrice: i.unitPrice * (1 - i.discountPct / 100) * (1 - invoice.discountPct / 100), restock: true })).filter(i => i.qty > 0);
            if (!items.length)
                return setError('No returnable product quantities remain.');
            add('returns', { id: recordId, number: `RET-${db.returns.length + 1}`, type: 'sale', originalId: invoice.id, partyId: invoice.customerId, date: DEMO_TODAY, items, taxRate: invoice.taxRate, reason: 'not_required', settlement: 'balance', note: name });
        }
        setSaved(true);
    }
    if (saved)
        return <Shell heading="Saved for this session"><AppText>The {title(area)} list and related balances now reflect your changes.</AppText><Button label="View records" onPress={() => router.replace(`/${area}` as Href)}/></Shell>;
    if (mode === 'refund')
        return <Shell heading="Refunds"><AppText>Record a return against the original invoice to adjust the customer balance. This mock does not initiate a bank or cash refund.</AppText><Button label="Create return" onPress={() => go('/returns/new')}/></Shell>;
    return <Shell heading={title(mode === 'new' ? `New ${area.slice(0, -1)}` : mode)}><AppTextInput label={area === 'expenses' || (area === 'accounts' && mode === 'new') ? 'Name' : 'Note'} value={name} onChangeText={setName}/>{area === 'returns' ? <><AppText>Return all remaining product quantities from a posted invoice. Items are restocked and the customer balance is credited.</AppText><Choices value={original} onChange={setOriginal} values={invoices.map(i => ({ id: i.id, name: i.number }))}/></> : <>{!(area === 'accounts' && mode === 'new') && <><AppTextInput label="Amount" keyboardType="decimal-pad" value={amount} onChangeText={setAmount}/><AppText>Account</AppText><Choices value={account} onChange={setAccount} values={db.accounts}/></>}{area === 'expenses' && <Choices value={category} onChange={setCategory} values={db.expenseCategories}/>}{area === 'payments' && mode !== 'allocate' && <><AppText>{outgoing ? 'Supplier' : 'Customer'} · saved as unallocated credit</AppText><Choices value={party} onChange={setParty} values={parties}/></>}{mode === 'allocate' && <><AppText>Available: {f.money(payment ? payment.amount - payment.allocations.reduce((s, a) => s + a.amount, 0) : 0)}</AppText><Choices value={docId} onChange={setDocId} values={allocateDocs.map(d => ({ id: d.id, name: d.number }))}/></>}{mode === 'transfer' && <><AppText>Destination account</AppText><Choices value={target} onChange={setTarget} values={db.accounts}/></>}{area === 'accounts' && mode !== 'transfer' && <Choices value={kind} onChange={setKind} values={(mode === 'new' ? ['cash', 'bank', 'wallet'] : ['deposit', 'withdrawal']).map(k => ({ id: k, name: title(k) }))}/>}</>}{error && <AppText color="danger">{error}</AppText>}<Button label="Save for this session" onPress={save}/></Shell>;
}
const reportNames = ['profit-loss', 'sales', 'sales-breakdown', 'expenses', 'cash-flow', 'balance-sheet', 'general-ledger', 'inventory', 'receivables', 'payables', 'margins', 'performance', 'targets', 'statements'];
function Reports({ mode }: {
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
