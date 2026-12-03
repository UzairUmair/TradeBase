import type {
  AccountType, Business, Category, CustomerCategory, ExpenseCategory, PaymentMethod, ProductImageKey,
  ReturnReason, StockAdjustmentReason, Warehouse,
} from '@/types';

/** Compact, author-friendly catalog rows; the engine derives tiers, stock levels and ids. */
export interface ProductSpec {
  key: string;
  name: string;
  sku: string;
  /** Category id. */
  cat: string;
  /** Unit id. */
  unit: string;
  cost: number;
  retail: number;
  image: ProductImageKey | null;
  /** Relative share of sales value (0 = never sold). */
  pop: number;
  /** Supplier key. */
  sup: string;
  inactive?: boolean;
  variants?: { name: string; sku: string; price: number; share: number }[];
  /** Gets expiry batches derived from final stock; `'soon'` makes the first batch expire within weeks. */
  batched?: boolean | 'soon';
  tax?: number;
  /** Forces this product to finish the sample period low or out of stock. */
  end?: 'low' | 'out';
  /** Bulky item that is sometimes received into the secondary warehouse. */
  godown?: boolean;
  desc?: string;
}

export interface PartySpec {
  key: string;
  name: string;
  contact: string;
  city: string;
  address: string;
  opening?: number;
  notes?: string;
  inactive?: boolean;
  /** Relative order frequency. */
  weight?: number;
}
export interface CustomerSpec extends PartySpec {
  cat: CustomerCategory;
  limit: number;
  days: number;
}
export interface SupplierSpec extends PartySpec {
  terms: number;
  /** Prefix for the supplier's own bill numbers. */
  billPrefix: string;
}
export interface ServiceSpec {
  key: string;
  name: string;
  code: string;
  cat: string;
  rate: number;
  rateUnit: string;
  desc: string;
  inactive?: boolean;
}

export interface AccountSpec {
  id: string;
  name: string;
  type: AccountType;
  provider: string;
  masked: string;
  opening: number;
}

export interface ExpenseTemplate {
  title: string;
  cat: string;
  payee: string;
  /** Inclusive amount range, snapped to `step`. */
  amount: [number, number];
  step?: number;
  /** Occurrences per month. */
  perMonth: [number, number];
  /** Fixed day of month; otherwise spread randomly. */
  day?: number;
  method: PaymentMethod;
  /** Account id. */
  acct: string;
  recurring?: boolean;
  receiptChance: number;
  notes?: string;
}

export interface OneOffExpense {
  date: string;
  title: string;
  cat: string;
  payee: string;
  amount: number;
  method: PaymentMethod;
  acct: string;
  notes: string;
  hasReceipt: boolean;
}

export interface KindSpec {
  id: 'walkin' | 'retail' | 'wholesale';
  share: number;
  value: [number, number];
  lines: [number, number];
  /** Customer categories eligible for this kind. */
  cats: CustomerCategory[];
  posChance: number;
  serviceChance: number;
}

export interface TransferRoute {
  from: string;
  to: string;
  /** Balance left behind in the source account. */
  keep: number;
}

export interface SimSpec {
  seed: number;
  business: Business;
  categories: Category[];
  expenseCategories: ExpenseCategory[];
  warehouses: Warehouse[];
  products: ProductSpec[];
  services: ServiceSpec[];
  customers: CustomerSpec[];
  suppliers: SupplierSpec[];
  accounts: AccountSpec[];
  methodAccounts: Record<PaymentMethod, { id: string; label?: string }[]>;
  /** Walk-in payment method weights. */
  walkinMethods: Partial<Record<PaymentMethod, number>>;
  /** Customer receipt method weights per customer category. */
  customerMethods: Record<CustomerCategory, Partial<Record<PaymentMethod, number>>>;
  /** Target average monthly pre-tax sales (drives stock levels). */
  monthlySales: number;
  cogsRatio: number;
  invoicesPerMonth: number;
  /** Twelve factors, Dec 2025 → Nov 2026. */
  growth: number[];
  kinds: KindSpec[];
  expenses: ExpenseTemplate[];
  oneOffExpenses: OneOffExpense[];
  cancelledInvoiceIdx: number[];
  drafts: number;
  /** Large-invoice test: customer key + target value, days before today. */
  bigInvoice?: { customer: string; value: number; daysAgo: number };
  saleReturns: { daysAgo: number; settlement: 'balance' | 'cash'; reason: ReturnReason }[];
  purchaseReturns: { daysAgo: number; settlement: 'balance' | 'cash'; reason: ReturnReason }[];
  adjustments: { daysAgo: number; reason: StockAdjustmentReason; note: string }[];
  /** Days before today when a bulky purchase goes to the secondary warehouse. */
  godownReceipts: number[];
  quoteCount: number;
  transferRoutes: TransferRoute[];
  ownerMoves: { type: 'deposit' | 'withdrawal'; daysAgo: number; acct: string; amount: number; note: string }[];
  /** Employee id used on stock adjustments. */
  adjustUserId: string;
}
