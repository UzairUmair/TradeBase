import type {
  BusinessType, PaymentMethod, PermissionKey, ReturnReason, Role, StockAdjustmentReason,
} from '@/types';

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod | 'unknown', string> = {
  cash: 'Cash',
  bank: 'Bank transfer',
  card: 'Card',
  cheque: 'Cheque',
  wallet: 'Mobile wallet',
  unknown: 'Method not recorded',
};

export const RETURN_REASON_LABELS: Record<ReturnReason, string> = {
  defective: 'Defective item',
  wrong_item: 'Wrong item supplied',
  damaged_in_transit: 'Damaged in transit',
  not_required: 'No longer required',
  expired: 'Expired',
  other: 'Other',
};

export const ADJUSTMENT_REASON_LABELS: Record<StockAdjustmentReason, string> = {
  damaged: 'Damaged',
  expired: 'Expired',
  lost: 'Lost / missing',
  found: 'Found',
  count_correction: 'Count correction',
  internal_use: 'Internal use',
};

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  administrator: 'Administrator',
  manager: 'Manager',
  salesperson: 'Salesperson',
  accountant: 'Accountant',
};

export const PERMISSION_LABELS: Record<PermissionKey, { label: string; description: string }> = {
  view_reports: { label: 'View reports', description: 'Open sales, stock and ledger reports.' },
  view_profit: { label: 'View profit', description: 'See cost prices, margins and profit figures.' },
  create_invoice: { label: 'Create invoices', description: 'Create invoices, quotations and POS sales.' },
  edit_prices: { label: 'Edit prices', description: 'Change selling prices and give discounts.' },
  manage_inventory: { label: 'Manage inventory', description: 'Add products, adjust and transfer stock.' },
  record_payments: { label: 'Record payments', description: 'Receive and make payments, add expenses.' },
  cancel_transactions: { label: 'Cancel transactions', description: 'Cancel invoices and reverse payments.' },
  manage_settings: { label: 'Manage settings', description: 'Edit business details, team and backups.' },
};

export const BUSINESS_TYPE_LABELS: Record<BusinessType, string> = {
  retail: 'Retail shop',
  wholesale: 'Wholesale',
  electronics: 'Electronics',
  general_store: 'General store',
  services: 'Services',
  distribution: 'Distribution',
};
