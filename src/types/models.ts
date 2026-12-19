/**
 * Domain contracts for the TradeBase prototype.
 *
 * These are the shapes screens depend on. Derived figures (totals, balances,
 * stock levels, statuses) are intentionally NOT stored here — they are computed
 * by pure functions in `src/utils/calc.ts` and `src/mock/selectors.ts`, so the
 * sample data cannot drift out of mathematical consistency.
 */

export type ID = string;
/** Calendar date, `YYYY-MM-DD`. */
export type ISODate = string;
/** Timestamp, ISO-8601. */
export type ISODateTime = string;

export type CurrencyCode = 'PKR' | 'USD' | 'AED' | 'SAR' | 'GBP';
export type BusinessType = 'retail' | 'wholesale' | 'electronics' | 'general_store' | 'services' | 'distribution';

export interface Business {
  logoUri?: string | null;
  logoAttachmentId?: string | null;
  id: ID;
  name: string;
  tagline: string;
  ownerName: string;
  type: BusinessType;
  phone: string;
  email: string;
  address: string;
  city: string;
  currency: CurrencyCode;
  invoicePrefix: string;
  /** Default sales-tax percentage. Configurable mock value, not tax advice. */
  defaultTaxRate: number;
  registrationNo: string;
  ntn: string;
  strn: string;
  financialYearStart: string;
  defaultNotes: string;
  terms: string;
  /** Two-letter monogram used wherever a logo upload would appear. */
  initials: string;
}

export interface Category {
  id: ID;
  name: string;
  kind: 'product' | 'service';
}

export interface ExpenseCategory {
  id: ID;
  name: string;
  icon: ExpenseIconKey;
}
export type ExpenseIconKey = 'rent' | 'salary' | 'utilities' | 'transport' | 'marketing' | 'supplies' | 'maintenance' | 'other';

export interface Unit {
  id: ID;
  name: string;
  short: string;
}

export interface Warehouse {
  id: ID;
  name: string;
  address: string;
  city: string;
  manager: string;
  phone: string;
  isDefault: boolean;
}

/** Key into the vector product-thumbnail set (`src/components/brand/ProductThumb`). */
export type ProductImageKey =
  | 'bulb' | 'cable' | 'charger' | 'plug' | 'powerbank' | 'fan' | 'switch' | 'battery'
  | 'phone' | 'headphones' | 'speaker' | 'tv' | 'iron' | 'kettle'
  | 'rice' | 'flour' | 'oil' | 'tea' | 'sugar' | 'soap' | 'detergent' | 'biscuits' | 'drink' | 'milk' | 'spice'
  | 'box';

export interface ProductVariant {
  id: ID;
  name: string;
  sku: string;
  retailPrice: number;
  stockShare: number;
}

export interface ProductBatch {
  id: ID;
  batchNo: string;
  expiry: ISODate;
  qty: number;
}

export interface Product {
  id: ID;
  name: string;
  sku: string;
  barcode: string;
  categoryId: ID;
  unitId: ID;
  description: string;
  purchasePrice: number;
  retailPrice: number;
  wholesalePrice: number;
  minPrice: number;
  taxRate: number;
  openingStock: number;
  tracksInventory?: boolean;
  lowStockThreshold: number;
  status: 'active' | 'inactive';
  /** `null` exercises the missing-image state. */
  image: ProductImageKey | null;
  variants?: ProductVariant[];
  batches?: ProductBatch[];
}

export interface Service {
  id: ID;
  name: string;
  code: string;
  categoryId: ID;
  rate: number;
  rateUnit: string;
  unitId?: ID;
  taxRate: number;
  description: string;
  status: 'active' | 'inactive';
}

export type CustomerCategory = 'retail' | 'wholesale' | 'corporate';

export interface Party {
  id: ID;
  code: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  /** Balance carried in before the sample period. Customer: receivable. Supplier: payable. */
  openingBalance: number;
  notes: string;
  status: 'active' | 'inactive';
  createdAt: ISODate;
}

export interface Customer extends Party {
  category: CustomerCategory;
  creditLimit: number;
  creditDays: number;
}

export interface Supplier extends Party {
  paymentTermsDays: number;
}

export interface LineItem {
  id: ID;
  kind: 'product' | 'service';
  refId: ID;
  name: string;
  sku: string;
  qty: number;
  unitPrice: number;
  discountPct: number;
}

/** Fields shared by every priced document; `docTotals()` accepts this shape. */
export interface PricedDocument {
  /** Immutable SQLite amounts; prevents display adapters recalculating posted records. */
  postedAmounts?: { grossMinor: number; itemDiscountMinor: number; documentDiscountMinor: number; taxMinor: number; shippingMinor: number; chargesMinor: number; totalMinor: number };
  items: LineItem[];
  discountPct: number;
  taxRate: number;
  shipping: number;
  otherCharges: number;
}

export type InvoiceTemplate = 'classic' | 'minimal' | 'emerald';
/** Stored lifecycle state. Payment state is derived — see `InvoiceStatus`. */
export type InvoiceState = 'draft' | 'final' | 'cancelled';
export type InvoiceStatus = 'draft' | 'unpaid' | 'partial' | 'paid' | 'overdue' | 'cancelled';

export interface Invoice extends PricedDocument {
  id: ID;
  number: string;
  /** `null` = walk-in customer. */
  customerId: ID | null;
  date: ISODate;
  dueDate: ISODate;
  warehouseId: ID;
  notes: string;
  terms: string;
  state: InvoiceState;
  template: InvoiceTemplate;
  source: 'invoice' | 'pos';
}

export type QuotationStatus = 'draft' | 'sent' | 'accepted' | 'rejected' | 'expired' | 'converted';

export interface Quotation extends PricedDocument {
  id: ID;
  number: string;
  customerId: ID;
  date: ISODate;
  validUntil: ISODate;
  notes: string;
  terms: string;
  status: QuotationStatus;
  convertedInvoiceId?: ID;
}

export type PurchaseStatus = 'draft' | 'unpaid' | 'partial' | 'paid' | 'overdue' | 'cancelled';

export interface Purchase extends PricedDocument {
  id: ID;
  number: string;
  supplierId: ID;
  /** Supplier's own bill reference. */
  billNo: string;
  date: ISODate;
  dueDate: ISODate;
  warehouseId: ID;
  notes: string;
  state: InvoiceState;
  hasAttachment: boolean;
}

export type PaymentMethod = 'cash' | 'bank' | 'card' | 'cheque' | 'wallet';

export interface PaymentAllocation {
  /** Invoice id (incoming) or purchase id (outgoing). */
  docId: ID;
  amount: number;
}

export interface Payment {
  id: ID;
  number: string;
  /** Actual cash direction; refunds reverse the normal direction for the party. */
  direction: 'in' | 'out';
  kind?: 'payment' | 'refund' | 'opening_settlement' | 'opening_advance_application';
  partyType?: 'customer' | 'supplier' | 'other';
  partyId: ID | null;
  date: ISODate;
  amount: number;
  method: PaymentMethod | 'unknown';
  /** e.g. "Easypaisa", "JazzCash", cheque number. */
  methodLabel?: string;
  accountId: ID;
  /** Sum must not exceed `amount`; the remainder is advance credit. */
  allocations: PaymentAllocation[];
  note: string;
  status: 'completed' | 'reversed';
}

export interface Expense {
  id: ID;
  number: string;
  title: string;
  categoryId: ID;
  amount: number;
  date: ISODate;
  method: PaymentMethod;
  accountId: ID;
  payee: string;
  notes: string;
  hasReceipt: boolean;
  /** Legacy sample records omit state and are treated as posted. */
  state?: 'posted' | 'reversed';
  /** Accounting date of the contra journal, rather than the wall-clock save time. */
  reversalDate?: ISODate;
  recurring?: { frequency: 'weekly' | 'monthly' | 'quarterly' | 'yearly'; nextDate: ISODate };
}

export type AccountType = 'cash' | 'bank' | 'wallet';

export interface Account {
  id: ID;
  name: string;
  type: AccountType;
  /** Bank or wallet brand; label only — no provider integration. */
  provider: string;
  /** Already masked, e.g. "•••• 4821". */
  maskedNumber: string;
  openingBalance: number;
}

export interface AccountTransfer {
  id: ID;
  number: string;
  fromAccountId: ID;
  toAccountId: ID;
  amount: number;
  date: ISODate;
  note: string;
}

/** Owner deposit or withdrawal. Never counted as revenue or expense. */
export interface AccountAdjustment {
  id: ID;
  number: string;
  accountId: ID;
  type: 'deposit' | 'withdrawal';
  amount: number;
  date: ISODate;
  note: string;
}

export type StockAdjustmentReason = 'damaged' | 'expired' | 'lost' | 'found' | 'count_correction' | 'internal_use';

export interface StockAdjustment {
  id: ID;
  number: string;
  productId: ID;
  warehouseId: ID;
  /** Signed quantity. */
  qty: number;
  reason: StockAdjustmentReason;
  date: ISODate;
  note: string;
  userId: ID;
}

export interface StockTransfer {
  id: ID;
  number: string;
  productId: ID;
  fromWarehouseId: ID;
  toWarehouseId: ID;
  qty: number;
  date: ISODate;
  note: string;
}

export type StockMovementType =
  | 'opening' | 'purchase' | 'sale' | 'sale_return' | 'purchase_return'
  | 'transfer_in' | 'transfer_out' | 'adjustment';

/** Derived view over invoices, purchases, returns, transfers and adjustments. */
export interface StockMovement {
  id: ID;
  productId: ID;
  warehouseId: ID;
  date: ISODate;
  type: StockMovementType;
  /** Signed quantity. */
  qty: number;
  refNumber: string;
  /** Route to the source document, if one exists. */
  refRoute?: string;
  note: string;
}

export type ReturnReason = 'defective' | 'wrong_item' | 'damaged_in_transit' | 'not_required' | 'expired' | 'other';

export interface ReturnItem {
  lineId: ID;
  productId: ID;
  name: string;
  qty: number;
  unitPrice: number;
  restock: boolean;
}

export interface ReturnDoc {
  postedTotalMinor?: number;
  id: ID;
  number: string;
  type: 'sale' | 'purchase';
  /** Invoice id (sale) or purchase id (purchase). */
  originalId: ID;
  partyId: ID | null;
  date: ISODate;
  items: ReturnItem[];
  /** Tax rate copied from the original document. */
  taxRate: number;
  reason: ReturnReason;
  /** `balance` adjusts the party ledger; `cash` moves money through an account. */
  settlement: 'balance' | 'cash';
  accountId?: ID;
  note: string;
}

export type NotificationType =
  | 'overdue_invoice' | 'upcoming_payment' | 'low_stock' | 'out_of_stock' | 'expiring_quotation'
  | 'recurring_expense' | 'daily_summary' | 'sync_complete' | 'backup_status';

export interface AppNotification {
  id: ID;
  type: NotificationType;
  title: string;
  body: string;
  at: ISODateTime;
  read: boolean;
  /** In-app route the notification opens. */
  route?: string;
  refNumber?: string;
}

export type SyncEntity = 'invoice' | 'customer' | 'payment' | 'product' | 'purchase' | 'expense' | 'supplier';

export interface SyncQueueItem {
  id: ID;
  entity: SyncEntity;
  refNumber: string;
  summary: string;
  action: 'create' | 'update' | 'delete';
  queuedAt: ISODateTime;
}

export interface SyncHistoryEntry {
  id: ID;
  kind: 'auto_sync' | 'manual_sync' | 'auto_backup' | 'manual_backup' | 'restore';
  result: 'success' | 'conflicts' | 'failed';
  at: ISODateTime;
  detail: string;
  records: number;
}

export interface SyncConflict {
  id: ID;
  entity: SyncEntity;
  refNumber: string;
  field: string;
  thisDevice: string;
  otherDevice: string;
  otherDeviceName: string;
  at: ISODateTime;
}

export interface BackupEntry {
  id: ID;
  at: ISODateTime;
  sizeMb: number;
  kind: 'auto' | 'manual';
  location: 'cloud' | 'device';
  records: number;
}

export type AuditAction =
  | `${string}.${string}`
  | 'invoice_created' | 'invoice_cancelled' | 'payment_received' | 'purchase_recorded' | 'expense_added'
  | 'stock_adjusted' | 'customer_edited' | 'product_updated' | 'settings_changed';

export interface AuditRecord {
  id: ID;
  action: AuditAction;
  refNumber: string;
  refRoute?: string;
  userId: ID;
  at: ISODateTime;
  description: string;
  changes?: { field: string; before: string; after: string }[];
}

export type Role = 'owner' | 'administrator' | 'manager' | 'salesperson' | 'accountant';

export type PermissionKey =
  | 'view_reports' | 'view_profit' | 'create_invoice' | 'edit_prices'
  | 'manage_inventory' | 'record_payments' | 'cancel_transactions' | 'manage_settings';

export interface Employee {
  id: ID;
  name: string;
  role: Role;
  phone: string;
  email: string;
  status: 'active' | 'invited' | 'suspended';
  lastActive: ISODateTime;
}

export interface DeviceSession {
  id: ID;
  device: string;
  platform: 'android' | 'ios' | 'tablet';
  location: string;
  lastActive: ISODateTime;
  current: boolean;
}

/** Everything belonging to one business. Switching business swaps the whole dataset. */
export interface Dataset {
  persistedLedgerEntries?: { date: ISODate; accountKey: string; accountType: string; debitMinor: number; creditMinor: number }[];
  persistedPartyBalances?: { partyType: 'customer' | 'supplier'; partyId: ID; accountKey: string; balanceMinor: number }[];
  persistedFinancialEntries?: { id: ID; accountId: ID; date: ISODate; number: string; description: string; sourceType: string; sourceId: ID; debitMinor: number; creditMinor: number }[];
  /** Present for SQLite datasets; source movements replace fixture-derived movements. */
  persistedInventory?: {
    movements: StockMovement[];
    balances: { productId: ID; warehouseId: ID; quantityMilli: number; valueMinor: number }[];
  };
  business: Business;
  categories: Category[];
  expenseCategories: ExpenseCategory[];
  units: Unit[];
  warehouses: Warehouse[];
  products: Product[];
  services: Service[];
  customers: Customer[];
  suppliers: Supplier[];
  invoices: Invoice[];
  quotations: Quotation[];
  purchases: Purchase[];
  payments: Payment[];
  expenses: Expense[];
  accounts: Account[];
  transfers: AccountTransfer[];
  accountAdjustments: AccountAdjustment[];
  stockAdjustments: StockAdjustment[];
  stockTransfers: StockTransfer[];
  returns: ReturnDoc[];
  notifications: AppNotification[];
  syncQueue: SyncQueueItem[];
  syncHistory: SyncHistoryEntry[];
  syncConflicts: SyncConflict[];
  backups: BackupEntry[];
  audit: AuditRecord[];
  employees: Employee[];
  devices: DeviceSession[];
  rolePermissions: Record<Role, PermissionKey[]>;
}

export type PeriodKey = 'today' | 'week' | 'month' | 'year' | 'custom';

export interface DateRange {
  from: ISODate;
  to: ISODate;
}

export type SyncState = 'local' | 'synced' | 'saving' | 'offline' | 'pending' | 'syncing' | 'failed' | 'conflicts';
export type LanguageCode = 'en' | 'ur';
export type DateFormatKey = 'DD MMM YYYY' | 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD';
