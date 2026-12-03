import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { Package, ChevronRight } from 'lucide-react-native';
import {
  AppButton,
  AppHeader,
  AppText,
  AppTextInput,
  InfoBanner,
  Card,
  FinancialAmount,
  ScreenContainer,
  SelectField,
  PressableScale,
} from '@/components/ui';
import { ProductThumb } from '@/components/brand/ProductThumb';
import { useData, useDataActions, newId } from '@/hooks/useData';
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
import type { Product, Dataset } from '@/types';

const warehouseStock = (db: Dataset, product: string, warehouse: string) =>
  stockByWarehouse(db, product).find((row) => row.warehouse.id === warehouse)
    ?.qty ?? 0;
const go = (path: string) => router.push(path as Href);
const options = (items: { id: string; name: string }[]) =>
  items.map((x) => ({ value: x.id, label: x.name }));
const number = (value: string) => (value.trim() === '' ? NaN : Number(value));
const valid = (...values: number[]) =>
  values.every((n) => Number.isFinite(n) && n >= 0);
function Frame({
  title,
  children,
  root = false,
}: {
  title: string;
  children: ReactNode;
  root?: boolean;
}) {
  return (
    <ScreenContainer
      header={<AppHeader title={title} variant={root ? 'root' : 'stack'} />}
    >
      <View style={{ gap: 16 }}>
        <InfoBanner
          tone="info"
          title="Demo workspace"
          message="Changes stay in this session. No orders, payments or stock updates are sent to a server."
        />
        {children}
      </View>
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
    <PressableScale
      onPress={onPress}
      disabled={!onPress}
      accessibilityLabel={title}
    >
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {image !== undefined && <ProductThumb image={image} />}
          <View style={{ flex: 1, gap: 4 }}>
            <AppText variant="label">{title}</AppText>
            {subtitle && (
              <AppText variant="caption" color="textMuted">
                {subtitle}
              </AppText>
            )}
          </View>
          {value}
          {onPress && <ChevronRight size={16} color="#687C74" />}
        </View>
      </Card>
    </PressableScale>
  );
}
function Empty({
  text = 'No records yet. Create one to get started.',
}: {
  text?: string;
}) {
  return (
    <Card>
      <AppText color="textMuted">{text}</AppText>
    </Card>
  );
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
          variant="secondary"
          size="sm"
          onPress={() => go(path)}
        />
      ))}
    </View>
  );
}

export function ProductsScreen({ root = false }: { root?: boolean }) {
  const db = useData();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const rows = productViews(db).filter(
    (v) =>
      `${v.product.name} ${v.product.sku}`
        .toLowerCase()
        .includes(search.toLowerCase()) &&
      (filter === 'all' || v.status === filter),
  );
  const summary = inventorySummary(db);
  return (
    <Frame title="Products" root={root}>
      <Card>
        <AppText color="textMuted">Stock value · at purchase cost</AppText>
        <FinancialAmount value={summary.totalValue} variant="amountLg" />
        <AppText>{db.products.length} products in your catalog</AppText>
      </Card>
      <AppButton
        label="Add product"
        icon={Package}
        onPress={() => go('/products/new')}
      />
      <AppTextInput
        label="Search products"
        placeholder="Name or SKU"
        value={search}
        onChangeText={setSearch}
      />
      <SelectField
        label="Stock status"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'all', label: 'All products' },
          { value: 'in', label: 'In stock' },
          { value: 'low', label: 'Low stock' },
          { value: 'out', label: 'Out of stock' },
        ]}
      />
      <Links
        links={[
          ['Stock', '/inventory/stock'],
          ['Categories', '/products/categories'],
          ['Units', '/products/units'],
        ]}
      />
      {rows.map((v) => (
        <Row
          key={v.product.id}
          title={v.product.name}
          subtitle={`${v.product.sku} · ${v.stock} on hand · ${v.status === 'low' ? 'Low stock' : v.status === 'out' ? 'Out of stock' : 'In stock'}`}
          image={v.product.image}
          value={<FinancialAmount value={v.product.retailPrice} />}
          onPress={() => go(`/products/${v.product.id}`)}
        />
      ))}
      {!rows.length && <Empty text="No products match your search." />}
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
  const save = () => {
    if (
      !name.trim() ||
      !sku.trim() ||
      !category ||
      !unit ||
      !valid(number(cost), number(price), number(threshold))
    )
      return setError(
        'Enter a name, SKU, category, unit and valid non-negative amounts.',
      );
    if (
      db.products.some(
        (x) => x.id !== id && x.sku.toLowerCase() === sku.trim().toLowerCase(),
      )
    )
      return setError('This SKU is already used.');
    const patch = {
      name: name.trim(),
      sku: sku.trim(),
      purchasePrice: number(cost),
      retailPrice: number(price),
      lowStockThreshold: number(threshold),
      categoryId: category,
      unitId: unit,
    };
    if (p) actions.update('products', p.id, patch);
    else
      actions.add('products', {
        ...patch,
        id: newId('product'),
        barcode: '',
        description: '',
        wholesalePrice: number(price),
        minPrice: 0,
        taxRate: 0,
        openingStock: 0,
        status: 'active',
        image: 'box',
      });
    toast.success('Product saved for this session');
    router.back();
  };
  if (id && !p)
    return (
      <Frame title="Product not found">
        <Empty />
      </Frame>
    );
  return (
    <Frame title={p ? 'Edit product' : 'New product'}>
      <AppTextInput label="Product name" value={name} onChangeText={setName} />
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
      <AppTextInput
        label="Low-stock threshold"
        value={threshold}
        onChangeText={setThreshold}
        keyboardType="decimal-pad"
      />
      <AppText color="textMuted">
        New products start with zero stock. Use a stock adjustment or receive a
        purchase to add units.
      </AppText>
      <ErrorText text={error} />
      <AppButton label="Save product" onPress={save} />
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
            onPress={() => {
              if (!name.trim() || (units && !short.trim()))
                return setError('Fill in all fields.');
              if (
                rows.some(
                  (x) => x.name.toLowerCase() === name.trim().toLowerCase(),
                )
              )
                return setError('That name already exists.');
              if (units)
                actions.add('units', {
                  id: newId('unit'),
                  name: name.trim(),
                  short: short.trim(),
                });
              else
                actions.add('categories', {
                  id: newId('category'),
                  name: name.trim(),
                  kind: 'product',
                });
              setName('');
              setShort('');
              setError('');
              toast.success('Added for this session');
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
  const [search, setSearch] = useState('');
  const rows = productViews(db).filter((v) =>
    v.product.name.toLowerCase().includes(search.toLowerCase()),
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
  const stock = warehouseStock(db, product, warehouse);
  const save = () => {
    const amount = number(qty);
    const delta = mode === 'reconcile' ? amount - stock : amount;
    if (!product || !warehouse || !Number.isFinite(amount) || !note.trim())
      return setError(
        'Select a product and warehouse, enter a quantity and explain the change.',
      );
    if (mode === 'transfer') {
      if (
        !destination ||
        warehouse === destination ||
        amount <= 0 ||
        amount > stock
      )
        return setError(
          'Choose a different destination and a positive quantity no greater than available stock.',
        );
      actions.add('stockTransfers', {
        id: newId('transfer'),
        number: `TR-${Date.now()}`,
        productId: product,
        fromWarehouseId: warehouse,
        toWarehouseId: destination,
        qty: amount,
        date: DEMO_TODAY,
        note: note.trim(),
      });
    } else {
      if (
        mode === 'adjust' &&
        ((reason === 'damaged' && delta > 0) ||
          (reason === 'found' && delta < 0))
      )
        return setError(
          'Damaged stock must remove units; found stock must add units.',
        );
      if (
        (mode === 'reconcile' && amount < 0) ||
        stock + delta < 0 ||
        delta === 0
      )
        return setError(
          'The change must be non-zero and cannot leave negative stock.',
        );
      actions.add('stockAdjustments', {
        id: newId('adjustment'),
        number: `ADJ-${Date.now()}`,
        productId: product,
        warehouseId: warehouse,
        qty: delta,
        reason: mode === 'reconcile' ? 'count_correction' : reason,
        date: DEMO_TODAY,
        note: note.trim(),
        userId: db.employees[0]?.id ?? 'demo-user',
      });
    }
    toast.success('Stock updated for this session');
    go('/inventory/stock');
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
      />
    </Frame>
  );
}
export function WarehousesScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const db = useData();
  const warehouses = db.warehouses.filter((w) => !id || w.id === id);
  return (
    <Frame title={id ? 'Warehouse details' : 'Warehouses'}>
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
  const actions = useDataActions();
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
            {detail && (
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
                {p.state === 'draft' ? (
                  <>
                    <InfoBanner
                      tone="warning"
                      title="Awaiting receipt"
                      message="Receiving adds all items to warehouse stock and creates the supplier payable in this demo."
                    />
                    <AppButton
                      label="Receive all items"
                      onPress={() => {
                        actions.update('purchases', p.id, { state: 'final' });
                        toast.success('Purchase received in this session');
                      }}
                    />
                  </>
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
  const db = useData();
  const actions = useDataActions();
  const [supplier, setSupplier] = useState(db.suppliers[0]?.id ?? '');
  const [warehouse, setWarehouse] = useState(db.warehouses[0]?.id ?? '');
  const [product, setProduct] = useState(db.products[0]?.id ?? '');
  const [qty, setQty] = useState('1');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [lines, setLines] = useState<{ productId: string; qty: number }[]>([]);
  const items = lines.map((l) => {
    const p = db.products.find((x) => x.id === l.productId)!;
    return {
      id: p.id,
      kind: 'product' as const,
      refId: p.id,
      sku: p.sku,
      name: p.name,
      unit: db.units.find((u) => u.id === p.unitId)?.short ?? 'pcs',
      qty: l.qty,
      unitPrice: p.purchasePrice,
      discountPct: 0,
    };
  });
  const [purchaseId] = useState(() => newId('purchase'));
  const [purchaseNumber] = useState(() => `PO-${Date.now()}`);
  const draft = {
    id: purchaseId,
    number: purchaseNumber,
    supplierId: supplier,
    billNo: '',
    warehouseId: warehouse,
    date: DEMO_TODAY,
    dueDate: DEMO_TODAY,
    items,
    discountPct: 0,
    taxRate: db.business.defaultTaxRate,
    shipping: 0,
    otherCharges: 0,
    state: 'draft' as const,
    notes,
    hasAttachment: false,
  };
  return (
    <Frame title="New purchase">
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
        onChange={setProduct}
        options={options(db.products)}
        searchable
      />
      <AppTextInput
        label="Quantity"
        value={qty}
        onChangeText={setQty}
        keyboardType="decimal-pad"
      />
      <AppButton
        label="Add item"
        variant="secondary"
        onPress={() => {
          if (!product || !Number.isFinite(number(qty)) || number(qty) <= 0)
            return setError('Choose a product and a positive quantity.');
          setLines((old) =>
            old.some((l) => l.productId === product)
              ? old.map((l) =>
                  l.productId === product
                    ? { ...l, qty: l.qty + number(qty) }
                    : l,
                )
              : [...old, { productId: product, qty: number(qty) }],
          );
          setError('');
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
              setLines((old) => old.filter((l) => l.productId !== i.id))
            }
          />
        </View>
      ))}
      <Row
        title="Purchase total"
        value={<FinancialAmount value={purchaseTotals(draft).total} />}
      />
      <AppTextInput
        label="Notes"
        value={notes}
        onChangeText={setNotes}
        multiline
      />
      <ErrorText text={error} />
      <AppButton
        label="Save purchase draft"
        onPress={() => {
          if (!supplier || !warehouse || !items.length)
            return setError(
              'Select supplier, warehouse and add at least one item.',
            );
          actions.add('purchases', draft);
          toast.success('Draft saved. Receive it to update stock.');
          router.replace(`/purchases/${draft.id}` as Href);
        }}
      />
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
          {detail && (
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
                    Session statement preview. Current payable includes opening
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
        onPress={() => {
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
          if (s) actions.update('suppliers', s.id, patch);
          else
            actions.add('suppliers', {
              ...patch,
              id: newId('supplier'),
              openingBalance: 0,
              paymentTermsDays: 30,
              code: `SUP-${Date.now()}`,
              status: 'active',
              notes: '',
              createdAt: DEMO_TODAY,
            });
          toast.success('Supplier saved for this session');
          router.back();
        }}
      />
    </Frame>
  );
}
