import type {
  Business, Dataset, DeviceSession, Employee, ExpenseCategory, PermissionKey, Role, Unit,
} from '@/types';

export const ALL_PERMISSIONS: PermissionKey[] = [
  'view_reports', 'view_profit', 'create_invoice', 'edit_prices',
  'manage_inventory', 'record_payments', 'cancel_transactions', 'manage_settings',
];

export const defaultRolePermissions = (): Record<Role, PermissionKey[]> => ({
  owner: [...ALL_PERMISSIONS],
  administrator: [...ALL_PERMISSIONS],
  manager: ['view_reports', 'view_profit', 'create_invoice', 'edit_prices', 'manage_inventory', 'record_payments', 'cancel_transactions'],
  accountant: ['view_reports', 'view_profit', 'record_payments'],
  salesperson: ['create_invoice', 'record_payments'],
});

export const defaultUnits = (): Unit[] => [
  { id: 'u-pcs', name: 'Pieces', short: 'pcs' },
  { id: 'u-box', name: 'Box', short: 'box' },
  { id: 'u-kg', name: 'Kilogram', short: 'kg' },
  { id: 'u-ltr', name: 'Litre', short: 'ltr' },
  { id: 'u-dz', name: 'Dozen', short: 'dz' },
  { id: 'u-pack', name: 'Pack', short: 'pack' },
  { id: 'u-m', name: 'Metre', short: 'm' },
  { id: 'u-ctn', name: 'Carton', short: 'ctn' },
  { id: 'u-bag', name: 'Bag', short: 'bag' },
  { id: 'u-set', name: 'Set', short: 'set' },
];

export const defaultExpenseCategories = (): ExpenseCategory[] => [
  { id: 'ec-rent', name: 'Rent', icon: 'rent' },
  { id: 'ec-salary', name: 'Salaries & Wages', icon: 'salary' },
  { id: 'ec-utilities', name: 'Utilities', icon: 'utilities' },
  { id: 'ec-transport', name: 'Transport & Fuel', icon: 'transport' },
  { id: 'ec-marketing', name: 'Marketing', icon: 'marketing' },
  { id: 'ec-supplies', name: 'Shop Supplies', icon: 'supplies' },
  { id: 'ec-maintenance', name: 'Repairs & Maintenance', icon: 'maintenance' },
  { id: 'ec-other', name: 'Miscellaneous', icon: 'other' },
];

/** Two-letter monogram used by the logo placeholder. */
export const monogram = (name: string): string =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

export const defaultDevices = (userDevice: string, location: string): DeviceSession[] => [
  { id: 'dev-current', device: userDevice, platform: 'android', location, lastActive: '2026-11-28T09:20:00', current: true },
  { id: 'dev-counter', device: 'Counter Tablet (Lenovo Tab M10)', platform: 'tablet', location, lastActive: '2026-11-28T08:55:00', current: false },
  { id: 'dev-iphone', device: 'iPhone 14', platform: 'ios', location, lastActive: '2026-11-26T18:40:00', current: false },
];

/** A brand-new business: no transactions, but usable defaults. */
export const createEmptyDataset = (business: Business): Dataset => {
  const owner: Employee = {
    id: 'emp-owner',
    name: business.ownerName,
    role: 'owner',
    phone: business.phone,
    email: business.email,
    status: 'active',
    lastActive: '2026-11-28T09:00:00',
  };
  return {
    business,
    categories: [
      { id: 'cat-general', name: 'General', kind: 'product' },
      { id: 'cat-services', name: 'Services', kind: 'service' },
    ],
    expenseCategories: defaultExpenseCategories(),
    units: defaultUnits(),
    warehouses: [
      { id: 'wh-main', name: 'Main Warehouse', address: business.address, city: business.city, manager: business.ownerName, phone: business.phone, isDefault: true },
    ],
    products: [],
    services: [],
    customers: [],
    suppliers: [],
    invoices: [],
    quotations: [],
    purchases: [],
    payments: [],
    expenses: [],
    accounts: [
      { id: 'acc-cash', name: 'Cash in Hand', type: 'cash', provider: 'Cash', maskedNumber: '', openingBalance: 0 },
    ],
    transfers: [],
    accountAdjustments: [],
    stockAdjustments: [],
    stockTransfers: [],
    returns: [],
    notifications: [],
    syncQueue: [],
    syncHistory: [],
    syncConflicts: [],
    backups: [],
    audit: [],
    employees: [owner],
    devices: [
      { id: 'dev-current', device: 'This device', platform: 'android', location: business.city, lastActive: '2026-11-28T09:00:00', current: true },
    ],
    rolePermissions: defaultRolePermissions(),
  };
};
