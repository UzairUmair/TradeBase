import { useRef, useState } from 'react';
import { AppButton, AppText, AppTextInput, Card, DateField, SelectField } from '@/components/ui';
import { newUuid } from '@/database/ids';
import { formatMinorUnits, multiplyPriceByQuantity, parseMinorUnits } from '@/domain/money';
import { useData, useDataActions } from '@/hooks/useData';
import { postOpeningBalance, type OpeningBalanceInput } from '@/services/openingBalanceService';
import { assertDate } from '@/services/postingSupport';
import { useAppStore } from '@/stores/appStore';
import { todayLocal } from '@/utils/localDate';

type EntityType = OpeningBalanceInput['entityType'];
const TYPES: { value: EntityType; label: string }[] = [
  { value: 'customer', label: 'Customer' },
  { value: 'supplier', label: 'Supplier' },
  { value: 'account', label: 'Cash / bank account' },
  { value: 'inventory', label: 'Inventory product' },
];

export function OpeningBalancePanel() {
  const data = useData();
  const actions = useDataActions();
  const activeBusinessId = useAppStore(state => state.activeBusinessId);
  const [formBusinessId] = useState(activeBusinessId);
  const [entityType, setEntityType] = useState<EntityType>('customer');
  const [entityId, setEntityId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [transactionDate, setTransactionDate] = useState(todayLocal);
  const [amount, setAmount] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [reason, setReason] = useState('');
  const [review, setReview] = useState<{ input: OpeningBalanceInput; entityName: string; warehouseName?: string } | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [posted, setPosted] = useState(false);
  const [refreshed, setRefreshed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const posting = useRef(false);
  const saved = useRef(false);
  const operationId = useRef<string | null>(null);
  const businessChanged = activeBusinessId !== formBusinessId || data.business.id !== formBusinessId;
  const entities = entityType === 'customer' ? data.customers : entityType === 'supplier' ? data.suppliers : entityType === 'account' ? data.accounts : data.products.filter(item => item.status === 'active' && item.tracksInventory === true);
  const entityOptions = entities.map(item => ({ value: item.id, label: item.name }));
  const money = (minor: number) => `${data.business.currency} ${formatMinorUnits(minor)}`;
  let inventoryValue: number | null = null;
  if (entityType === 'inventory') {
    try { inventoryValue = multiplyPriceByQuantity(parseMinorUnits(unitCost), parseMinorUnits(quantity, 3)); } catch { /* Show validation on review. */ }
  }

  const prepare = () => {
    setError('');
    try {
      if (businessChanged || !formBusinessId) throw new Error('The active business changed. Reopen this screen before posting.');
      const entity = entities.find(item => item.id === entityId);
      if (!entity) throw new Error('Choose a record for the opening balance.');
      assertDate(transactionDate);
      if (!reason.trim()) throw new Error('Explain the source of the opening balance.');
      let amountMinor: number;
      let quantityMilli: number | undefined;
      let unitCostMinor: number | undefined;
      let warehouseName: string | undefined;
      if (entityType === 'inventory') {
        const warehouse = data.warehouses.find(item => item.id === warehouseId);
        if (!warehouse) throw new Error('Choose the warehouse holding this opening stock.');
        warehouseName = warehouse.name;
        quantityMilli = parseMinorUnits(quantity, 3);
        unitCostMinor = parseMinorUnits(unitCost);
        amountMinor = multiplyPriceByQuantity(unitCostMinor, quantityMilli);
      } else {
        amountMinor = parseMinorUnits(amount);
        if (entityType === 'account' && amountMinor < 0) throw new Error('Cash / bank opening balances cannot be negative. Reconcile an overdraft separately.');
      }
      operationId.current ??= newUuid();
      setReview({ input: { businessId: formBusinessId, operationId: operationId.current, transactionDate, entityType, entityId, amountMinor, quantityMilli, unitCostMinor, warehouseId: entityType === 'inventory' ? warehouseId : undefined, reason: reason.trim() }, entityName: entity.name, warehouseName });
      setConfirmation('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Check the opening balance details.'); }
  };

  const post = async () => {
    if (posting.current || !review || refreshed) return;
    setError('');
    if (businessChanged) return setError('The active business changed. Return to the original business before retrying.');
    if (!saved.current && confirmation !== 'POST') return setError('Type POST to confirm this opening balance.');
    posting.current = true; setBusy(true); setAttempted(true);
    try {
      if (!saved.current) { await postOpeningBalance(review.input); saved.current = true; setPosted(true); }
      await actions.refresh();
      setRefreshed(true);
    } catch (cause) {
      setError(`${saved.current ? 'Opening balance posted. Retry to reload the workspace. ' : ''}${cause instanceof Error ? cause.message : 'Could not post the opening balance.'}`);
    } finally { posting.current = false; setBusy(false); }
  };

  const reset = () => {
    operationId.current = null; saved.current = false;
    setReview(null); setAttempted(false); setPosted(false); setRefreshed(false);
    setEntityId(''); setWarehouseId(''); setAmount(''); setQuantity(''); setUnitCost(''); setReason(''); setConfirmation(''); setError('');
  };

  return <>
    <Card tone="warning">
      <AppText variant="title">Set up balances carried into TradeBase</AppText>
      <AppText>Post once per customer, supplier or financial account, and once per inventory product and warehouse. Existing accounting or stock history prevents an opening entry. Backdating does not bypass this check.</AppText>
      <AppText>These entries affect opening balance equity. They cannot be edited here; corrections require a controlled accounting or stock correction. Export a backup and reconcile your source records first.</AppText>
    </Card>
    <AppText variant="label">Business: {data.business.name}</AppText>
    {businessChanged && <AppText color="danger">The active business changed. Reopen this screen for the current business.</AppText>}
    {!review ? <>
      <SelectField<EntityType> label="Balance type" value={entityType} options={TYPES} onChange={value => { setEntityType(value); setEntityId(''); setError(''); }} />
      <SelectField label={entityType === 'inventory' ? 'Inventory product' : 'Record'} required searchable value={entityId} options={entityOptions} onChange={setEntityId} helper="Records with history are rejected when posting, even if shown in this list." />
      {!entityOptions.length && <AppText>No available records. Create the customer, supplier, financial account or tracked inventory product first.</AppText>}
      <DateField label="Opening date" required value={transactionDate} onChange={setTransactionDate} />
      {entityType === 'inventory' ? <>
        <SelectField label="Warehouse" required value={warehouseId} options={data.warehouses.map(item => ({ value: item.id, label: item.name }))} onChange={setWarehouseId} />
        <AppTextInput label="Opening quantity" required value={quantity} onChangeText={setQuantity} keyboardType="decimal-pad" helper="Non-negative quantity, up to three decimal places." />
        <AppTextInput label="Cost per unit" required prefix={data.business.currency} value={unitCost} onChangeText={setUnitCost} keyboardType="decimal-pad" helper="Non-negative cost, up to two decimal places." />
        <AppText>Opening inventory value: {inventoryValue === null ? 'Enter quantity and cost' : money(inventoryValue)}</AppText>
        <AppText>The value is calculated from quantity × unit cost, rounded to the nearest minor currency unit. This adds opening stock to the selected warehouse.</AppText>
      </> : <>
        <AppTextInput label="Opening amount" required prefix={data.business.currency} value={amount} onChangeText={setAmount} keyboardType={entityType === 'account' ? 'decimal-pad' : 'numbers-and-punctuation'} helper="Use digits and a decimal point, up to two decimal places; no commas." />
        <AppText>{entityType === 'customer' ? 'Positive: the customer owes you (receivable). Negative: you hold an advance received from the customer.' : entityType === 'supplier' ? 'Positive: you owe the supplier (payable). Negative: you have paid the supplier an advance.' : 'Enter a non-negative cash / bank asset balance. Negative balances require separate liability reconciliation.'}</AppText>
      </>}
      <AppTextInput label="Source / reason" required value={reason} onChangeText={setReason} multiline helper="For example: reconciled balance from the previous accounting system as of the opening date." />
      <AppButton label="Review opening balance" disabled={businessChanged || !entityOptions.length} onPress={prepare} />
    </> : <Card tone={posted ? 'mint' : 'warning'}>
      <AppText variant="title">{posted ? 'Opening balance posted' : 'Confirm opening balance'}</AppText>
      <AppText>{TYPES.find(item => item.value === review.input.entityType)?.label}: {review.entityName}</AppText>
      <AppText>Opening date: {review.input.transactionDate}</AppText>
      {review.warehouseName && <AppText>Warehouse: {review.warehouseName}</AppText>}
      {review.input.entityType === 'inventory' && <AppText>Quantity: {formatMinorUnits(review.input.quantityMilli!, 3)} · Cost per unit: {money(review.input.unitCostMinor!)}</AppText>}
      <AppText variant="title">Opening value: {money(review.input.amountMinor)}</AppText>
      {review.input.amountMinor < 0 && <AppText>This is a {review.input.entityType === 'customer' ? 'customer advance received' : 'supplier advance paid'}.</AppText>}
      {review.input.amountMinor === 0 && <AppText>A zero value still records the once-only opening entry and prevents another opening for this record.</AppText>}
      <AppText>Source: {review.input.reason}</AppText>
      {!posted && <>
        <AppText>Posting permanently records this opening balance. It is not a sale, purchase, payment or routine balance edit. Confirm the record, sign, date and value against your source records.</AppText>
        <AppTextInput label="Type POST to confirm" value={confirmation} onChangeText={setConfirmation} editable={!busy} autoCapitalize="characters" autoCorrect={false} />
      </>}
      {!refreshed && <AppButton label={posted ? 'Reload posted balance' : attempted ? 'Retry same opening balance' : 'Post opening balance'} loading={busy} disabled={businessChanged} onPress={post} />}
      {!attempted && <AppButton label="Edit details" variant="secondary" onPress={() => { setReview(null); setConfirmation(''); setError(''); }} />}
      {attempted && !posted && <AppText>Retries keep these reviewed details to avoid posting twice. To change details after a rejection, leave and reopen this screen.</AppText>}
      {refreshed && <><AppText>The workspace has been refreshed with the posted balance.</AppText><AppButton label="Enter another opening balance" variant="secondary" disabled={businessChanged} onPress={reset} /></>}
    </Card>}
    {!!error && <AppText color="danger" accessibilityLiveRegion="polite">{error}</AppText>}
  </>;
}
