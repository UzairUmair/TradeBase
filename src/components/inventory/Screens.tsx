import { useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Plus, ChevronRight } from 'lucide-react-native';
import { colors, spacing } from '@/theme';
import { useTranslation } from 'react-i18next';
import { DomainError } from '@/domain/errors';
import {
  AppButton,
  SegmentedControl, AppHeader,
  AppText,
  AppTextInput,
  InfoBanner,
  Card,
  FinancialAmount,
  ScreenContainer,
  StickyFooter,
  SelectField,
  SearchBar,
  SectionHeader,
  EmptyState,
  KeyValueRow,
  ProductCard,
} from '@/components/ui';
import { ProductThumb } from '@/components/brand/ProductThumb';
import { QuickCatalogForm } from './QuickCatalogForm';
import { EntityAttachmentImages } from '@/components/attachments/EntityAttachmentImages';
import { useData, useDataActions } from '@/hooks/useData';
import { CorrectionPanel } from '@/components/finance/CorrectionPanel';
import {
  productViews,
  stockOf,
  stockByWarehouse,
  inventorySummary,
  purchaseTotals,
  purchaseBalance,
  purchaseStatus,
  supplierSummary,
  supplierLedger,
  warehouseSummary,
  stockMovements,
} from '@/mock/selectors';
import { DEMO_TODAY } from '@/utils/format';
import { toast } from '@/stores/uiStore';
import { newUuid } from '@/database/ids';
import { postPurchase } from '@/services/purchaseService';
import { postStockChange } from '@/services/stockService';
import { createWarehouse } from '@/services/warehouseService';
import { createOrUpdateCatalogItem, createOrUpdateParty } from '@/services/masterDataService';
import { ExportDocumentButton } from '@/components/documents/ExportDocumentButton';
import { ExportTableButtons } from '@/components/documents/ExportTableButtons';
import { calculateInvoice, parseMinorUnits } from '@/domain/money';
import { mergeCatalogSelection } from '@/domain/money/catalogSelection';
import { todayLocal } from '@/utils/localDate';
import type { Product, Dataset } from '@/types';

const warehouseStock = (db: Dataset, product: string, warehouse: string) =>
  stockByWarehouse(db, product).find((row) => row.warehouse.id === warehouse)
    ?.qty ?? 0;
const go = (path: string) => router.push(path as Href);
const options = (items: { id: string; name: string }[]) =>
  items.map((x) => ({ value: x.id, label: x.name }));
function Frame({
  title,
  children,
  root = false,
  footer,
}: {
  title: string;
  children: ReactNode;
  root?: boolean;
  footer?: ReactNode;
}) {
  return (
    <ScreenContainer
      header={<AppHeader title={title} variant={root ? 'root' : 'stack'} />}
      footer={footer}
    >
      <View style={{ gap: spacing.lg }}>{root && <AppText variant="h1">{title}</AppText>}{children}</View>
    </ScreenContainer>
  );
}
function Row({
  title,
  subtitle,
  value,
  onPress,
  image,
}: {
  title: string;
  subtitle?: string;
  value?: ReactNode;
  onPress?: () => void;
  image?: Product['image'];
}) {
  return (
    <Card onPress={onPress} accessibilityLabel={title}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 40 }}>
        {image !== undefined && <ProductThumb image={image} />}
        <View style={{ flex: 1, minWidth: 0, gap: spacing.xs }}>
          <AppText variant="title">{title}</AppText>
          {Boolean(subtitle) && (
            <AppText variant="caption" color="textMuted">
              {subtitle}
            </AppText>
          )}
        </View>
        {value ? <View style={{ alignItems: 'flex-end', maxWidth: '44%' }}>{value}</View> : null}
        {onPress ? <ChevronRight size={18} color={colors.textDisabled} /> : null}
      </View>
    </Card>
  );
}
function Empty({
  text = 'No records yet. Create one to get started.',
}: {
  text?: string;
}) {
  return <EmptyState compact illustration="inventory" title="Nothing here yet" message={text} />;
}
function ErrorText({ text }: { text: string }) {
  return text ? (
    <AppText color="danger" accessibilityLiveRegion="polite">
      {text}
    </AppText>
  ) : null;
}
function Links({ links }: { links: [string, string][] }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {links.map(([label, path]) => (
        <AppButton
          key={path}
          label={label}
          variant="tonal"
          size="sm"
          onPress={() => go(path)}
        />
      ))}
    </View>
  );
}

export function ProductsScreen({ root = false }: { root?: boolean }) {
  const db = useData();
  const { t } = useTranslation('inventory');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const rows = productViews(db).filter(
    (v) =>
      `${v.product.name} ${v.product.sku}`
        .toLowerCase()
        .includes(search.toLowerCase()) &&
      (filter === 'all' || v.status === filter || (root && filter==='low' && v.status==='out')),
  );
  const summary = inventorySummary(db);
  return (
    <Frame title={t(root ? 'stock' : 'products')} root={root} footer={<StickyFooter><AppButton block label={t('addProduct')} icon={Plus} onPress={() => go('/products/new')} /></StickyFooter>}>
      <SearchBar placeholder={t('searchProducts')} value={search} onChangeText={setSearch} />
      {root ? <SegmentedControl value={filter} onChange={setFilter} options={[{value:'all',label:t('allProducts')},{value:'low',label:t('lowStock')}]}/> :
      <SelectField label={t('stockStatus')}
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'all', label: t('allProducts') },
          { value: 'in', label: t('inStock') },
          { value: 'low', label: t('lowStock') },
          { value: 'out', label: t('outOfStock') },
        ]}
      />}
      <SectionHeader title={t('catalogCount', { count: rows.length })} />
      <Card padding="none">
        {rows.map((v) => (
          <ProductCard
            key={v.product.id}
            name={v.product.name}
            sku={v.product.sku}
            price={v.product.retailPrice}
            stock={v.stock}
            threshold={v.product.lowStockThreshold}
            unit={db.units.find(u => u.id === v.product.unitId)?.short}
            image={v.product.image}
            inactive={v.product.status === 'inactive'}
            onPress={() => go(`/products/${v.product.id}`)}
          />
        ))}
      </Card>
      {!rows.length ? <EmptyState compact illustration="inventory" title={t(db.products.length ? 'noMatches' : 'noProducts')} message={t(db.products.length ? 'searchHelp' : 'addProductHelp')} /> : null}
      <Card tone="alt"><KeyValueRow label={t('stockValueLabel')}><FinancialAmount value={summary.totalValue} /></KeyValueRow><AppText variant="caption" color="textSecondary">{t('stockValueHelp')}</AppText></Card>
      <Links links={[[t('stock'), '/inventory/stock'], [t('categories'), '/products/categories'], [t('units'), '/products/units']]} />
    </Frame>
  );
}
export function ProductDetail({
  mode = 'detail',
}: {
  mode?: 'detail' | 'variants' | 'label';
}) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useData();
  const p = db.products.find((x) => x.id === id);
  if (!p)
    return (
      <Frame title="Product not found">
        <Empty text="This product is not in the current business." />
      </Frame>
    );
  return (
    <Frame
      title={
        mode === 'variants'
          ? 'Product variants'
          : mode === 'label'
            ? 'Product label'
            : p.name
      }
    >
      <Card>
        <View style={{ alignItems: 'center', gap: 12 }}>
          <ProductThumb image={p.image} size={88} />
          <EntityAttachmentImages businessId={db.business.id} entityType="catalog_item" entityId={p.id}/>
          <AppText variant="h2">{p.name}</AppText>
          <AppText color="textMuted">
            {p.sku} · {db.categories.find((c) => c.id === p.categoryId)?.name}
          </AppText>
          <FinancialAmount value={p.retailPrice} variant="amountLg" />
          <AppText>
            {stockOf(db, p.id)} {db.units.find((u) => u.id === p.unitId)?.short}{' '}
            on hand
          </AppText>
        </View>
      </Card>
      {mode === 'detail' ? (
        <>
          <Links
            links={[
              ['Edit product', `/products/${id}/edit`],
              ['Images and attachments', `/settings/attachments?entityType=catalog_item&entityId=${encodeURIComponent(p.id)}`],
              ['Variants', `/products/${id}/variants`],
              ['Label', `/products/${id}/label`],
              ['Adjust stock', '/inventory/adjust'],
            ]}
          />
          <Row
            title="Purchase cost"
            value={<FinancialAmount value={p.purchasePrice} />}
          />
          <Row
            title="Wholesale price"
            value={<FinancialAmount value={p.wholesalePrice} />}
          />
          <Row
            title="Low stock alert"
            subtitle={`${p.lowStockThreshold} units or fewer`}
          />
          <AppText>{p.description || 'No description added.'}</AppText>
          {db.warehouses.map((w) => (
            <Row
              key={w.id}
              title={w.name}
              value={<AppText>{warehouseStock(db, p.id, w.id)} units</AppText>}
              onPress={() => go(`/warehouses/${w.id}`)}
            />
          ))}
        </>
      ) : mode === 'variants' ? (
        <>
          {p.variants?.map((v) => (
            <Row
              key={v.id}
              title={v.name}
              subtitle={`${v.sku} · ${v.stockShare} configured share`}
              value={<FinancialAmount value={v.retailPrice} />}
            />
          ))}
          {!p.variants?.length && (
            <Empty text="This product has no configured variants." />
          )}
          <AppText color="textMuted">
            Variants are catalog metadata; stock is tracked at product level.
          </AppText>
        </>
      ) : (
        <>
          <Row
            title="Barcode number"
            subtitle={p.barcode || 'No barcode assigned'}
          />
          <AppText color="textMuted">
            Label preview only. Printing and barcode generation are not
            connected.
          </AppText>
        </>
      )}
    </Frame>
  );
}
export function ProductForm() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const db = useData();
  const actions = useDataActions();
  const p = db.products.find((x) => x.id === id);
  const [name, setName] = useState(p?.name ?? '');
  const [sku, setSku] = useState(p?.sku ?? '');
  const [cost, setCost] = useState(String(p?.purchasePrice ?? 0));
  const [price, setPrice] = useState(String(p?.retailPrice ?? 0));
  const [threshold, setThreshold] = useState(String(p?.lowStockThreshold ?? 5));
  const [category, setCategory] = useState(
    p?.categoryId ?? db.categories.find((c) => c.kind === 'product')?.id ?? '',
  );
  const [unit, setUnit] = useState(p?.unitId ?? db.units[0]?.id ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const operationId = useRef(newUuid());
  const savedId = useRef<string | null>(null);
  const [formBusinessId] = useState(db.business.id);
  const [advanced, setAdvanced] = useState(false);
  const save = async () => {
    if (busy.current) return;
    if (
      !name.trim() ||
      !unit ||
      !cost.trim() || !price.trim() || !threshold.trim()
    )
      return setError(
        'Enter a name, unit and valid non-negative amounts.',
      );
    if (
      !savedId.current && sku.trim() && db.products.some(
        (x) => x.id !== id && x.sku.toLowerCase() === sku.trim().toLowerCase(),
      )
    )
      return setError('This SKU is already used.');
    busy.current = true;
    setSaving(true);
    try {
      if (db.business.id !== formBusinessId) throw new Error('The active business changed. Reopen this form before saving.');
      if (!savedId.current) savedId.current = await createOrUpdateCatalogItem(formBusinessId, {
        itemType: 'product', name: name.trim(), sku: sku.trim(), barcode: p?.barcode ?? '', categoryId: category || undefined, unitId: unit,
        description: p?.description ?? '', purchasePriceMinor: parseMinorUnits(cost), retailPriceMinor: parseMinorUnits(price),
        wholesalePriceMinor: parseMinorUnits(String(p?.wholesalePrice ?? price)), minimumPriceMinor: parseMinorUnits(String(p?.minPrice ?? 0)),
        taxRateBps: parseMinorUnits(String(p?.taxRate ?? db.business.defaultTaxRate)), tracksInventory: p?.tracksInventory ?? true, lowStockMilli: parseMinorUnits(threshold, 3),
      }, p?.id, operationId.current);
      await actions.refresh();
      toast.success('Product saved on this device');
      router.back();
    } catch (cause) {
      setError(`${savedId.current ? 'Saved locally. Retry to reload. ' : ''}${cause instanceof Error ? cause.message : 'Could not save product.'}`);
    } finally { busy.current = false; setSaving(false); }
  };
  if (id && !p)
    return (
      <Frame title="Product not found">
        <Empty />
      </Frame>
    );
  if (!id) return <Frame title="New product or service"><QuickCatalogForm onSaved={(savedId, _, kind) => { toast.success('Saved on this device'); router.replace((kind === 'service' ? '/services' : `/products/${savedId}`) as Href); }} /></Frame>;
  return (
    <Frame title={p ? 'Edit product' : 'New product'} footer={<StickyFooter><AppButton label="Save product" loading={saving} onPress={save} /></StickyFooter>}>
      <AppTextInput label="Product name" value={name} onChangeText={setName} />
      <AppButton variant="ghost" label={advanced ? 'Hide more details' : 'More details'} onPress={() => setAdvanced(!advanced)} />
      {advanced && <>
      <AppTextInput label="SKU" value={sku} onChangeText={setSku} />
      <SelectField
        label="Category"
        value={category}
        onChange={setCategory}
        options={options(db.categories.filter((c) => c.kind === 'product'))}
      />
      <SelectField
        label="Unit"
        value={unit}
        onChange={setUnit}
        options={options(db.units)}
      />
      </>}
      <AppTextInput
        label="Purchase cost"
        value={cost}
        onChangeText={setCost}
        keyboardType="decimal-pad"
      />
      <AppTextInput
        label="Retail price"
        value={price}
        onChangeText={setPrice}
        keyboardType="decimal-pad"
      />
      {advanced && <AppTextInput
        label="Low-stock threshold"
        value={threshold}
        onChangeText={setThreshold}
        keyboardType="decimal-pad"
      />}
      <AppText color="textMuted">
        New products start with zero stock. Use a stock adjustment or receive a
        purchase to add units. Unit and inventory tracking cannot change after document or stock history exists.
      </AppText>
      <ErrorText text={error} />
    </Frame>
  );
}
export function CatalogScreen({ units = false }: { units?: boolean }) {
  const db = useData();
  const actions = useDataActions();
  const [name, setName] = useState('');
  const [short, setShort] = useState('');
  const [error, setError] = useState('');
  const rows = units
    ? db.units
    : db.categories.filter((c) => c.kind === 'product');
  return (
    <Frame title={units ? 'Units' : 'Product categories'}>
      {rows.map((x) => (
        <Row
          key={x.id}
          title={x.name}
          subtitle={`${db.products.filter((p) => (units ? p.unitId : p.categoryId) === x.id).length} products`}
        />
      ))}
      <Card>
        <View style={{ gap: 12 }}>
          <AppText variant="h3">Add {units ? 'unit' : 'category'}</AppText>
          <AppTextInput label="Name" value={name} onChangeText={setName} />
          {units && (
            <AppTextInput
              label="Abbreviation"
              value={short}
              onChangeText={setShort}
            />
          )}
          <ErrorText text={error} />
          <AppButton
            label="Add"
            onPress={async () => {
              if (!name.trim() || (units && !short.trim()))
                return setError('Fill in all fields.');
              if (
                rows.some(
                  (x) => x.name.toLowerCase() === name.trim().toLowerCase(),
                )
              )
                return setError('That name already exists.');
              try {
                if (units) await actions.addUnit(name, short);
                else await actions.addCategory('product', name);
                setName(''); setShort(''); setError('');
                toast.success('Saved on this device');
              } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save this record.'); }
            }}
          />
        </View>
      </Card>
    </Frame>
  );
}
export function InventoryScreen({
  mode = 'stock',
}: {
  mode?: 'stock' | 'valuation' | 'movements' | 'batches';
}) {
  const db = useData();
  const { t } = useTranslation('commerceV2');
  const { filter } = useLocalSearchParams<{ filter?: string }>();
  const alertsOnly = mode === 'stock' && (filter === 'low' || filter === 'alerts');
  const [search, setSearch] = useState('');
  const rows = productViews(db).filter((v) =>
    v.product.name.toLowerCase().includes(search.toLowerCase()) && (!alertsOnly || v.status === 'low' || v.status === 'out'),
  );
  return (
    <Frame
      title={
        {
          stock: 'Stock overview',
          valuation: 'Stock valuation',
          movements: 'Stock movements',
          batches: 'Product batches',
        }[mode]
      }
    >
      <Links
        links={[
          ['Adjust', '/inventory/adjust'],
          ['Transfer', '/inventory/transfer'],
          ['Reconcile', '/inventory/reconcile'],
          ['Warehouses', '/warehouses'],
          ['Movements', '/inventory/movements'],
          ['Valuation', '/inventory/valuation'],
          ['Batches', '/inventory/batches'],
        ]}
      />
      {mode === 'valuation' && (
        <Card>
          <AppText>Inventory at purchase cost</AppText>
          <FinancialAmount
            value={inventorySummary(db).totalValue}
            variant="amountLg"
          />
          <AppText color="textMuted">
            On-hand quantity × current product purchase cost. Not FIFO
            accounting.
          </AppText>
        </Card>
      )}
      <AppTextInput
        label="Search products"
        value={search}
        onChangeText={setSearch}
      />
      {mode === 'stock' && <SelectField label={t('stockStatus')} value={alertsOnly ? 'alerts' : 'all'} onChange={value => router.setParams({ filter: value })} options={[{ value: 'all', label: t('allProducts') }, { value: 'alerts', label: t('stockAlerts') }]} />}
      {mode === 'stock' && rows.length === 0 && <Empty text={t(alertsOnly ? 'noStockAlerts' : 'noStockResults')} />}
      {mode === 'movements' ? (
        <>
          {stockMovements(db)
            .filter((m) => rows.some((v) => v.product.id === m.productId))
            .map((m) => (
              <Row
                key={m.id}
                title={
                  db.products.find((p) => p.id === m.productId)?.name ??
                  'Product'
                }
                subtitle={`${m.date} · ${m.type.replaceAll('_', ' ')} · ${db.warehouses.find((w) => w.id === m.warehouseId)?.name ?? ''}`}
                value={
                  <AppText>
                    {m.qty > 0 ? '+' : ''}
                    {m.qty}
                  </AppText>
                }
              />
            ))}
          {!stockMovements(db).length && (
            <Empty text="No stock movements yet." />
          )}
        </>
      ) : mode === 'batches' ? (
        <>
          {rows.flatMap((v) =>
            (v.product.batches ?? []).map((b) => (
              <Row
                key={b.id}
                title={`${v.product.name} · ${b.batchNo}`}
                subtitle={`Expiry ${b.expiry} · ${b.expiry < DEMO_TODAY ? 'Expired' : 'Within date'}`}
                value={<AppText>{b.qty} units</AppText>}
              />
            )),
          )}
          <AppText color="textMuted">
            Batch quantities are fixture metadata, not a live allocation of
            available stock.
          </AppText>
        </>
      ) : (
        rows.map((v) => (
          <Row
            key={v.product.id}
            title={v.product.name}
            subtitle={`${v.stock} on hand · ${v.status}`}
            image={v.product.image}
            value={
              mode === 'valuation' ? (
                <FinancialAmount value={v.stockValue} />
              ) : undefined
            }
            onPress={() => go(`/products/${v.product.id}`)}
          />
        ))
      )}
      {!rows.length && <Empty text="No matching products." />}
    </Frame>
  );
}
export function StockForm({
  mode = 'adjust',
}: {
  mode?: 'adjust' | 'transfer' | 'reconcile';
}) {
  const db = useData();
  const actions = useDataActions();
  const [product, setProduct] = useState(db.products[0]?.id ?? '');
  const [warehouse, setWarehouse] = useState(db.warehouses[0]?.id ?? '');
  const [destination, setDestination] = useState(db.warehouses[1]?.id ?? '');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [reason, setReason] = useState<
    'count_correction' | 'damaged' | 'found'
  >('count_correction');
  const [date, setDate] = useState(todayLocal());
  const [unitCost, setUnitCost] = useState('');
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const operationId = useRef(newUuid());
  const stock = warehouseStock(db, product, warehouse);
  const save = async () => {
    if (submitting.current) return;
    submitting.current = true;
    setSaving(true); setError('');
    try {
      if (!product || !warehouse || (mode === 'transfer' && !destination)) throw new Error('Select the product and warehouses.');
      await postStockChange({ businessId: db.business.id, operationId: operationId.current, transactionDate: date, catalogItemId: product, warehouseId: warehouse, destinationWarehouseId: destination || undefined, quantityMilli: parseMinorUnits(qty, 3), mode, reason, note, unitCostMinor: unitCost.trim() ? parseMinorUnits(unitCost) : undefined });
      await actions.refresh();
      toast.success('Stock saved on this device');
      go('/inventory/stock');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to save stock. Retry to reload the same operation.'); }
    finally { submitting.current = false; setSaving(false); }
  };
  return (
    <Frame
      title={
        mode === 'transfer'
          ? 'Transfer stock'
          : mode === 'reconcile'
            ? 'Reconcile stock'
            : 'Adjust stock'
      }
    >
      <SelectField
        label="Product"
        value={product}
        onChange={setProduct}
        options={options(db.products)}
        searchable
      />
      <SelectField
        label={mode === 'transfer' ? 'From warehouse' : 'Warehouse'}
        value={warehouse}
        onChange={setWarehouse}
        options={options(db.warehouses)}
      />
      <Card>
        <AppText>Available at this warehouse: {stock} units</AppText>
      </Card>
      {mode === 'transfer' && (
        <SelectField
          label="To warehouse"
          value={destination}
          onChange={setDestination}
          options={options(db.warehouses.filter((w) => w.id !== warehouse))}
        />
      )}
      <AppTextInput
        label={
          mode === 'reconcile'
            ? 'Counted quantity'
            : mode === 'adjust'
              ? 'Quantity change (negative to remove)'
              : 'Quantity to transfer'
        }
        value={qty}
        onChangeText={setQty}
        keyboardType={
          mode === 'adjust' ? 'numbers-and-punctuation' : 'decimal-pad'
        }
      />
      {mode === 'adjust' && (
        <SelectField
          label="Reason"
          value={reason}
          onChange={setReason}
          options={[
            { value: 'count_correction', label: 'Count correction' },
            { value: 'damaged', label: 'Damaged' },
            { value: 'found', label: 'Found' },
          ]}
        />
      )}
      <AppTextInput label="Transaction date (YYYY-MM-DD)" value={date} onChangeText={setDate} />
      {mode !== 'transfer' && <><AppTextInput label="Unit cost for added stock (optional)" value={unitCost} onChangeText={setUnitCost} keyboardType="decimal-pad" /><AppText variant="caption" color="textMuted">Added stock uses this cost or the product purchase cost. Stock reductions use stored moving-average cost. Gains and losses are recorded in the ledger.</AppText></>}
      <AppTextInput
        label="Note"
        value={note}
        onChangeText={setNote}
        multiline
      />
      <ErrorText text={error} />
      <AppButton
        label={mode === 'transfer' ? 'Transfer stock' : 'Save stock adjustment'}
        onPress={save}
        loading={saving}
      />
    </Frame>
  );
}
export function WarehousesScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const db = useData();
  const actions = useDataActions();
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const operationId = useRef(newUuid());
  const save = async () => {
    if (submitting.current) return;
    submitting.current = true; setSaving(true); setError('');
    try {
      await createWarehouse({ businessId: db.business.id, operationId: operationId.current, transactionDate: todayLocal(), name, city });
      await actions.refresh(); operationId.current = newUuid(); setName(''); setCity(''); toast.success('Warehouse saved on this device');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save warehouse.'); }
    finally { submitting.current = false; setSaving(false); }
  };
  const warehouses = db.warehouses.filter((w) => !id || w.id === id);
  return (
    <Frame title={id ? 'Warehouse details' : 'Warehouses'}>
      {!id && <><AppTextInput label="New warehouse name" value={name} onChangeText={setName} /><AppTextInput label="City" value={city} onChangeText={setCity} /><ErrorText text={error} /><AppButton label="Add warehouse" onPress={save} loading={saving} /></>}
      {warehouses.map((w) => {
        const summary = warehouseSummary(db, w.id)!;
        return (
          <View key={w.id} style={{ gap: 12 }}>
            <Row
              title={w.name}
              subtitle={`${w.city} · ${w.isDefault ? 'Default warehouse' : w.manager}`}
              value={<FinancialAmount value={summary.stockValue} />}
              onPress={!id ? () => go(`/warehouses/${w.id}`) : undefined}
            />
            {id && (
              <>
                <AppText>
                  {w.address} · {w.phone}
                </AppText>
                <Links
                  links={[
                    ['Transfer stock', '/inventory/transfer'],
                    ['Adjust stock', '/inventory/adjust'],
                  ]}
                />
                {db.products
                  .filter((p) => warehouseStock(db, p.id, w.id) !== 0)
                  .map((p) => (
                    <Row
                      key={p.id}
                      title={p.name}
                      value={
                        <AppText>
                          {warehouseStock(db, p.id, w.id)} units
                        </AppText>
                      }
                      onPress={() => go(`/products/${p.id}`)}
                    />
                  ))}
              </>
            )}
          </View>
        );
      })}
      {!warehouses.length && (
        <Empty text="No warehouse found in this business." />
      )}
    </Frame>
  );
}
export function PurchasesScreen({
  detail = false,
  preview = false,
}: {
  detail?: boolean;
  preview?: boolean;
}) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useData();
  const [search, setSearch] = useState('');
  const purchases = db.purchases.filter((p) =>
    detail
      ? p.id === id
      : `${p.number} ${db.suppliers.find((s) => s.id === p.supplierId)?.name}`
          .toLowerCase()
          .includes(search.toLowerCase()),
  );
  return (
    <Frame
      title={
        preview ? 'Purchase preview' : detail ? 'Purchase details' : 'Purchases'
      }
    >
      {!detail && (
        <>
          <AppButton
            label="New purchase"
            onPress={() => go('/purchases/new')}
          />
          <AppTextInput
            label="Search purchases"
            value={search}
            onChangeText={setSearch}
          />
        </>
      )}
      {purchases.map((p) => {
        const totals = purchaseTotals(p);
        return (
          <View key={p.id} style={{ gap: 12 }}>
            <Row
              title={p.number}
              subtitle={`${db.suppliers.find((s) => s.id === p.supplierId)?.name ?? 'Supplier'} · ${p.date} · ${purchaseStatus(db, p)}`}
              value={<FinancialAmount value={totals.total} />}
              onPress={!detail ? () => go(`/purchases/${p.id}`) : undefined}
            />
            {Boolean(detail) && (
              <>
                <Row
                  title="Warehouse"
                  subtitle={
                    db.warehouses.find((w) => w.id === p.warehouseId)?.name
                  }
                />
                {p.items.map((i) => (
                  <Row
                    key={i.id}
                    title={i.name}
                    subtitle={`${i.qty} × ${i.unitPrice} · tax ${p.taxRate}% · ${i.discountPct}% discount`}
                  />
                ))}
                <Row
                  title="Total"
                  value={<FinancialAmount value={totals.total} />}
                />
                <Row
                  title="Outstanding balance"
                  value={<FinancialAmount value={purchaseBalance(db, p)} />}
                />
                <AppText>{p.notes}</AppText>
                <ExportDocumentButton kind="purchase" id={p.id}/>
                {!preview && p.state === 'final' && <CorrectionPanel key={`${db.business.id}:${p.id}`} originalType="purchase" originalId={p.id}/>}
                {p.state === 'draft' ? (
                  <InfoBanner tone="warning" title="Prototype draft" message="This draft is not posted to SQLite. Create a new purchase to record stock and supplier balance locally." />
                ) : (
                  <AppText color="textMuted">
                    {p.state === 'final'
                      ? 'Received · stock already included'
                      : 'Cancelled · no stock effect'}
                  </AppText>
                )}
                {!preview && (
                  <AppButton
                    label="Preview purchase"
                    variant="secondary"
                    onPress={() => go(`/purchases/${p.id}/preview`)}
                  />
                )}
                {preview && (
                  <AppText color="textMuted">
                    On-screen preview only. No document has been sent or
                    printed.
                  </AppText>
                )}
              </>
            )}
          </View>
        );
      })}
      {!purchases.length && <Empty text="No purchases found." />}
    </Frame>
  );
}
export function PurchaseForm() {
  const { t } = useTranslation();
  const db = useData();
  const actions = useDataActions();
  const [supplier, setSupplier] = useState(db.suppliers[0]?.id ?? '');
  const [warehouse, setWarehouse] = useState(db.warehouses[0]?.id ?? '');
  const [product, setProduct] = useState(db.products[0]?.id ?? '');
  const [qty, setQty] = useState('1');
  const [unitCost, setUnitCost] = useState(String(db.products[0]?.purchasePrice ?? 0));
  const [transactionDate, setTransactionDate] = useState(todayLocal);
  const [dueDate, setDueDate] = useState(todayLocal);
  const [notes, setNotes] = useState('');
  const [billNo, setBillNo] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [hasPosted, setHasPosted] = useState(false);
  const [formBusinessId] = useState(db.business.id);
  const [lines, setLines] = useState<{ catalogItemId: string; quantityMilli: number; unitPriceMinor: number; taxRateBps: number }[]>([]);
  const [operationId] = useState(() => newUuid());
  const busy = useRef(false);
  const posted = useRef<Awaited<ReturnType<typeof postPurchase>> | null>(null);
  const postingItems = lines.map(line => ({ catalogItemId: line.catalogItemId, quantityMilli: line.quantityMilli, unitCostMinor: line.unitPriceMinor, taxRateBps: line.taxRateBps }));
  const previewTotal = calculateInvoice({ lines: postingItems.map(item => ({ ...item, id: item.catalogItemId, unitPriceMinor: item.unitCostMinor })) }).totalMinor / 100;
  const items = lines.map((l) => {
    const p = db.products.find((x) => x.id === l.catalogItemId)!;
    return {
      id: p.id,
      kind: 'product' as const,
      refId: p.id,
      sku: p.sku,
      name: p.name,
      unit: db.units.find((u) => u.id === p.unitId)?.short ?? 'pcs',
      qty: l.quantityMilli / 1000,
      unitPrice: l.unitPriceMinor / 100,
      discountPct: 0,
    };
  });
  const save = async () => {
    if (busy.current) return;
    if (db.business.id !== formBusinessId) return setError('The active business changed. Reopen this form before saving.');
    if (!supplier || !warehouse || !items.length) return setError('Select supplier, warehouse and add at least one item.');
    busy.current = true; setSaving(true); setError('');
    try {
      const purchase = posted.current ?? await postPurchase({ businessId: formBusinessId, operationId, supplierId: supplier, warehouseId: warehouse, transactionDate, dueDate, supplierBillNo: billNo, notes, items: postingItems });
      posted.current = purchase; setHasPosted(true);
      await actions.refresh();
      toast.success(`Purchase ${purchase.number} saved on this device`);
      router.replace(`/purchases/${purchase.id}` as Href);
    } catch (cause) {
      setError(cause instanceof DomainError && cause.code === 'DOCUMENT_NUMBER_AUTHORITY_REQUIRED'
        ? t('common:documentNumberUnavailable')
        : `${posted.current ? 'Saved on this device. Retry to reload. ' : ''}${cause instanceof Error ? cause.message : 'Could not post purchase.'}`);
    }
    finally { busy.current = false; setSaving(false); }
  };
  return (
    <Frame title="New purchase" footer={<StickyFooter summary={<><AppText variant="caption">Purchase total</AppText><FinancialAmount value={previewTotal} /></>}><AppButton label={hasPosted ? 'Reload saved purchase' : 'Save purchase'} loading={saving} disabled={!items.length} onPress={save} /></StickyFooter>}>
      <View pointerEvents={saving || hasPosted ? 'none' : 'auto'} style={{ gap: 16 }}>
      <AppText variant="h3">Supplier and stock destination</AppText>
      <SelectField
        label="Supplier"
        value={supplier}
        onChange={setSupplier}
        options={options(db.suppliers)}
      />
      <SelectField
        label="Receiving warehouse"
        value={warehouse}
        onChange={setWarehouse}
        options={options(db.warehouses)}
      />
      <SelectField
        label="Product"
        value={product}
        onChange={(value) => {
          setProduct(value);
          const selected = db.products.find((row) => row.id === value);
          if (selected) setUnitCost(String(selected.purchasePrice));
        }}
        options={options(db.products)}
        searchable
      />
      {advanced && <AppTextInput
        label="Supplier bill number"
        value={billNo}
        onChangeText={setBillNo}
        autoCapitalize="characters"
      />}
      <AppTextInput
        label="Quantity"
        value={qty}
        onChangeText={setQty}
        keyboardType="decimal-pad"
      />
      <AppTextInput
        label="Unit cost"
        value={unitCost}
        onChangeText={setUnitCost}
        keyboardType="decimal-pad"
      />
      <AppButton
        label="Add item"
        variant="secondary"
        onPress={async () => {
          try {
            const quantityMilli = parseMinorUnits(qty, 3); const unitCostMinor = parseMinorUnits(unitCost);
            if (!product || quantityMilli <= 0 || unitCostMinor < 0) throw new Error('Choose a product, positive quantity and non-negative unit cost.');
            const next = mergeCatalogSelection(lines, { catalogItemId: product, quantityMilli, unitPriceMinor: unitCostMinor, taxRateBps: parseMinorUnits(String(db.products.find(row => row.id === product)?.taxRate ?? 0)) });
            calculateInvoice({ lines: next.map(item => ({ ...item, id: item.catalogItemId })) });
            setLines(next);
            setError('');
          } catch (cause) { setError(cause instanceof Error ? cause.message : 'Enter a valid quantity and unit cost.'); }
        }}
      />
      {items.map((i) => (
        <View key={i.id} style={{ gap: 6 }}>
          <Row title={i.name} subtitle={`${i.qty} × ${i.unitPrice}`} />
          <AppButton
            label={`Remove ${i.name}`}
            variant="ghost"
            size="sm"
            onPress={() =>
              setLines((old) => old.filter((l) => l.catalogItemId !== i.id))
            }
          />
        </View>
      ))}
      <Row
        title="Purchase total"
        value={<FinancialAmount value={previewTotal} />}
      />
      <AppText color="textMuted">Saving receives the items into stock and records the supplier balance. Record any supplier payment separately.</AppText>
      <AppButton variant="ghost" label={advanced ? 'Hide more details' : 'More details'} onPress={() => setAdvanced(!advanced)} />
      {advanced && <><AppTextInput label="Purchase date (YYYY-MM-DD)" value={transactionDate} onChangeText={setTransactionDate} placeholder="YYYY-MM-DD" />
      <AppTextInput label="Due date (YYYY-MM-DD)" value={dueDate} onChangeText={setDueDate} placeholder="2026-12-04" />
      <AppTextInput
        label="Notes"
        value={notes}
        onChangeText={setNotes}
        multiline
      />
      </>}
      </View>
      <ErrorText text={error} />
    </Frame>
  );
}
export function SuppliersScreen({
  detail = false,
  ledger = false,
  statement = false,
}: {
  detail?: boolean;
  ledger?: boolean;
  statement?: boolean;
}) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const db = useData();
  const [search, setSearch] = useState('');
  const rows = db.suppliers.filter((s) =>
    detail
      ? s.id === id
      : `${s.name} ${s.phone}`.toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <Frame
      title={
        statement
          ? 'Supplier statement'
          : ledger
            ? 'Supplier activity'
            : detail
              ? 'Supplier details'
              : 'Suppliers'
      }
    >
      {!detail && (
        <>
          <AppButton
            label="Add supplier"
            onPress={() => go('/suppliers/new')}
          />
          <AppTextInput
            label="Search suppliers"
            value={search}
            onChangeText={setSearch}
          />
        </>
      )}
      {rows.map((s) => (
        <View key={s.id} style={{ gap: 12 }}>
          <Row
            title={s.name}
            subtitle={`${s.contactPerson} · ${s.city}`}
            value={
              <FinancialAmount value={supplierSummary(db, s.id).outstanding} />
            }
            onPress={!detail ? () => go(`/suppliers/${s.id}`) : undefined}
          />
          {Boolean(detail) && (
            <>
              <AppText>
                {s.phone} · {s.email}
              </AppText>
              <AppText>{s.address}</AppText>
              <Row
                title="Opening balance"
                value={<FinancialAmount value={s.openingBalance} />}
              />
              <Row
                title="Current payable"
                value={
                  <FinancialAmount
                    value={supplierSummary(db, s.id).outstanding}
                  />
                }
              />
              <Links
                links={[
                  ['Edit', `/suppliers/${s.id}/edit`],
                  ['Activity', `/suppliers/${s.id}/ledger`],
                  ['Statement', `/suppliers/${s.id}/statement`],
                ]}
              />
              {(ledger || statement) && (
                <>
                  <AppText variant="h3">Ledger activity</AppText>
                  <ExportTableButtons title={`${s.name} supplier statement`} columns={['Date', 'Reference', 'Description', 'Debit', 'Credit', 'Balance']} rows={supplierLedger(db, s.id).map(entry => [entry.date, entry.refNumber, entry.description, entry.debit.toFixed(2), entry.credit.toFixed(2), entry.balance.toFixed(2)])} notes={`All posted dates. Currency: ${db.business.currency}. Positive balance is payable to supplier.`}/>
                  {supplierLedger(db, s.id).map((entry) => (
                    <Row
                      key={entry.id}
                      title={entry.refNumber || entry.description}
                      subtitle={`${entry.date} · ${entry.description} · debit ${entry.debit} / credit ${entry.credit}`}
                      value={
                        <View>
                          <AppText variant="caption">Balance</AppText>
                          <FinancialAmount value={entry.balance} />
                        </View>
                      }
                      onPress={
                        entry.refRoute ? () => go(entry.refRoute!) : undefined
                      }
                    />
                  ))}
                  <AppText color="textMuted">
                    Current payable includes opening
                    balance, finalized purchases, returns and completed
                    payments; drafts do not affect it.
                  </AppText>
                </>
              )}
            </>
          )}
        </View>
      ))}
      {!rows.length && <Empty text="No suppliers found." />}
    </Frame>
  );
}
export function SupplierForm() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const db = useData();
  const actions = useDataActions();
  const s = db.suppliers.find((x) => x.id === id);
  const [name, setName] = useState(s?.name ?? '');
  const [phone, setPhone] = useState(s?.phone ?? '');
  const [email, setEmail] = useState(s?.email ?? '');
  const [company, setCompany] = useState(s?.contactPerson ?? '');
  const [city, setCity] = useState(s?.city ?? '');
  const [address, setAddress] = useState(s?.address ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const operationId = useRef(newUuid());
  const savedId = useRef<string | null>(null);
  const [formBusinessId] = useState(db.business.id);
  if (id && !s)
    return (
      <Frame title="Supplier not found">
        <Empty />
      </Frame>
    );
  return (
    <Frame title={s ? 'Edit supplier' : 'New supplier'}>
      {[
        { label: 'Name', value: name, set: setName },
        { label: 'Company', value: company, set: setCompany },
        { label: 'Phone', value: phone, set: setPhone },
        { label: 'Email', value: email, set: setEmail },
        { label: 'City', value: city, set: setCity },
        { label: 'Address', value: address, set: setAddress },
      ].map((f) => (
        <AppTextInput
          key={f.label}
          label={f.label}
          value={f.value}
          onChangeText={f.set}
        />
      ))}
      <ErrorText text={error} />
      <AppButton
        label="Save supplier"
        loading={saving}
        onPress={async () => {
          if (busy.current) return;
          if (!name.trim()) return setError('Supplier name is required.');
          if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
            return setError('Enter a valid email or leave it blank.');
          const patch = {
            name: name.trim(),
            contactPerson: company.trim(),
            phone: phone.trim(),
            email: email.trim(),
            city: city.trim(),
            address: address.trim(),
          };
          busy.current = true; setSaving(true);
          try {
            if (db.business.id !== formBusinessId) throw new Error('The active business changed. Reopen this form before saving.');
            if (!savedId.current) savedId.current = await createOrUpdateParty(formBusinessId, 'supplier', { ...patch, paymentTermsDays: s?.paymentTermsDays ?? 30, notes: s?.notes ?? '' }, s?.id, operationId.current);
            await actions.refresh();
            toast.success('Supplier saved on this device');
            router.back();
          } catch (cause) { setError(`${savedId.current ? 'Saved locally. Retry to reload. ' : ''}${cause instanceof Error ? cause.message : 'Could not save supplier.'}`); }
          finally { busy.current = false; setSaving(false); }
        }}
      />
    </Frame>
  );
}
