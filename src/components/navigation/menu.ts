import type { Href } from 'expo-router';
import type { LucideIcon } from 'lucide-react-native';
import {
  Activity,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Banknote,
  Bell,
  BookOpenText,
  Boxes,
  ChartColumn,
  CircleHelp,
  CircleUserRound,
  ClipboardList,
  CloudCog,
  FileInput,
  FilePlus2,
  FileText,
  HandCoins,
  LayoutDashboard,
  Package,
  PackagePlus,
  Receipt,
  ScanBarcode,
  Settings,
  ShoppingCart,
  Tags,
  Truck,
  Undo2,
  UserPlus,
  Users,
  Wallet,
  Warehouse,
  Wrench,
  Zap,
} from 'lucide-react-native';

export interface MenuItem {
  key: string;
  /** Key in the `nav` namespace. */
  labelKey: string;
  icon: LucideIcon;
  href: Href;
}

export interface MenuGroup {
  key: string;
  labelKey: string;
  items: MenuItem[];
}

const item = (key: string, icon: LucideIcon, href: Href): MenuItem => ({ key, labelKey: `items.${key}`, icon, href });

/** Every destination in the app, grouped by job-to-be-done. Drives the drawer and the More tab. */
export const MENU_GROUPS: MenuGroup[] = [
  {
    key: 'sell',
    labelKey: 'groups.sell',
    items: [
      item('invoices', FileText, '/invoices'),
      item('quotations', ClipboardList, '/quotations'),
      item('pos', ScanBarcode, '/pos'),
      item('salesReturns', Undo2, { pathname: '/returns', params: { type: 'sale' } }),
    ],
  },
  {
    key: 'people',
    labelKey: 'groups.people',
    items: [
      item('customers', Users, '/customers'),
      item('customerLedger', BookOpenText, { pathname: '/customers', params: { mode: 'ledger' } }),
      item('suppliers', Truck, '/suppliers'),
    ],
  },
  {
    key: 'catalog',
    labelKey: 'groups.catalog',
    items: [
      item('products', Package, '/products'),
      item('services', Wrench, '/services'),
      item('categories', Tags, '/products/categories'),
    ],
  },
  {
    key: 'stock',
    labelKey: 'groups.stock',
    items: [item('inventory', Boxes, '/inventory/stock'), item('warehouses', Warehouse, '/warehouses')],
  },
  {
    key: 'buy',
    labelKey: 'groups.buy',
    items: [
      item('purchases', ShoppingCart, '/purchases'),
      item('purchaseReturns', Undo2, { pathname: '/returns', params: { type: 'purchase' } }),
      item('expenses', Receipt, '/expenses'),
    ],
  },
  {
    key: 'money',
    labelKey: 'groups.money',
    items: [item('payments', HandCoins, '/payments'), item('accounts', Wallet, '/accounts')],
  },
  {
    key: 'insights',
    labelKey: 'groups.insights',
    items: [
      item('reports', ChartColumn, '/reports'),
      item('activity', Activity, '/activity'),
      item('notifications', Bell, '/notifications'),
    ],
  },
  {
    key: 'data',
    labelKey: 'groups.data',
    items: [item('backup', CloudCog, '/backup'), item('importExport', FileInput, '/import-export')],
  },
  {
    key: 'app',
    labelKey: 'groups.app',
    items: [
      item('settings', Settings, '/settings'),
      item('profile', CircleUserRound, '/settings/profile'),
      item('help', CircleHelp, '/settings/help'),
    ],
  },
];

export const DASHBOARD_ITEM: MenuItem = item('dashboard', LayoutDashboard, '/(tabs)');

/** Presentation only. Every destination retains its own authorization and validation. */
export function menuGroupsFor(experience: 'simple' | 'advanced'): MenuGroup[] {
  const find = (...keys: string[]) => keys.map(key => MENU_GROUPS.flatMap(group => group.items).find(entry => entry.key === key)!).filter(Boolean);
  const daily = { key: 'daily', labelKey: 'beginner:daily', items: find('customers', 'suppliers', 'purchases', 'expenses', 'payments', 'salesReturns', 'quotations') };
  const insights = { key: 'understand', labelKey: 'beginner:understand', items: find('reports') };
  const manage = { key: 'manage', labelKey: 'beginner:manage', items: find('products', 'services', 'categories') };
  const app = { key: 'app', labelKey: 'beginner:app', items: find('backup', 'settings', 'help') };
  if (experience === 'simple') return [daily, insights, manage, app];
  return [...MENU_GROUPS, { key: 'professional', labelKey: 'beginner:advanced', items: [
    item('journal', BookOpenText, '/reports/general-ledger'), item('trialBalance', ChartColumn, '/reports/trial-balance'),
    item('balanceSheet', ChartColumn, '/reports/balance-sheet'), item('periods', BookOpenText, '/accounts/closing'),
  ] }];
}

export interface CreateAction {
  key: string;
  /** Key in the `nav` namespace under `create.*`. */
  labelKey: string;
  icon: LucideIcon;
  href: Href;
  group: 'sell' | 'money' | 'records';
}

/** Quick actions offered by the central Create button. */
export const CREATE_ACTIONS: CreateAction[] = [
  { key: 'newInvoice', labelKey: 'create.newInvoice', icon: FilePlus2, href: '/invoices/new', group: 'sell' },
  { key: 'quickSale', labelKey: 'create.quickSale', icon: Zap, href: '/pos', group: 'sell' },
  { key: 'newQuotation', labelKey: 'create.newQuotation', icon: ClipboardList, href: '/quotations/new', group: 'sell' },
  { key: 'receivePayment', labelKey: 'create.receivePayment', icon: ArrowDownToLine, href: '/payments/receive', group: 'money' },
  { key: 'paySupplier', labelKey: 'create.paySupplier', icon: ArrowUpFromLine, href: '/payments/pay-supplier', group: 'money' },
  { key: 'recordExpense', labelKey: 'create.recordExpense', icon: Banknote, href: '/expenses/new', group: 'money' },
  { key: 'addProduct', labelKey: 'create.addProduct', icon: PackagePlus, href: '/products/new', group: 'records' },
  { key: 'addCustomer', labelKey: 'create.addCustomer', icon: UserPlus, href: '/customers/new', group: 'records' },
  { key: 'recordPurchase', labelKey: 'create.recordPurchase', icon: ShoppingCart, href: '/purchases/new', group: 'records' },
];

export const TRANSFER_ICON = ArrowLeftRight;
