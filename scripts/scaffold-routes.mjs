// Creates a placeholder file for every route in the manifest that does not exist yet,
// so typed routes resolve while modules are built in parallel.
import fs from 'node:fs';
import path from 'node:path';

const app = path.resolve(import.meta.dirname, '..', 'app');

export const ROUTES = {
  onboarding: ['index', '(onboarding)/welcome', '(onboarding)/intro', '(auth)/sign-in', '(auth)/register', '(auth)/forgot-password', '(auth)/verify', '(setup)/business-profile', '(setup)/preferences', '(setup)/invoice-config', '(setup)/opening-balances', '(setup)/checklist'],
  home: ['(tabs)/index', '(tabs)/sales', '(tabs)/inventory', '(tabs)/more', 'search', 'notifications/index', 'notifications/[id]', 'notifications/preferences', 'notifications/reminders', 'notifications/stock-alerts', 'activity/index', 'activity/[id]'],
  invoices: ['invoices/index', 'invoices/new', 'invoices/[id]/index', 'invoices/[id]/preview', 'invoices/[id]/activity', 'invoices/templates', 'invoices/success'],
  posQuotes: ['pos/index', 'pos/receipt', 'quotations/index', 'quotations/new', 'quotations/[id]/index', 'quotations/[id]/preview'],
  customers: ['customers/index', 'customers/new', 'customers/[id]/index', 'customers/[id]/edit', 'customers/[id]/ledger', 'customers/[id]/statement', 'customers/[id]/credit', 'customers/[id]/payments', 'customers/[id]/advance'],
  products: ['products/index', 'products/new', 'products/[id]/index', 'products/[id]/edit', 'products/[id]/variants', 'products/[id]/label', 'products/categories', 'products/units', 'services/index', 'services/new'],
  inventory: ['inventory/stock', 'inventory/movements', 'inventory/adjust', 'inventory/transfer', 'inventory/valuation', 'inventory/reconcile', 'inventory/batches', 'warehouses/index', 'warehouses/[id]'],
  purchases: ['purchases/index', 'purchases/new', 'purchases/[id]/index', 'purchases/[id]/preview', 'suppliers/index', 'suppliers/new', 'suppliers/[id]/index', 'suppliers/[id]/edit', 'suppliers/[id]/ledger', 'suppliers/[id]/statement'],
  payments: ['payments/index', 'payments/receive', 'payments/pay-supplier', 'payments/outstanding', 'payments/allocate', 'payments/history', 'payments/[id]/index', 'payments/[id]/receipt', 'payments/refund'],
  expensesReturns: ['expenses/index', 'expenses/new', 'expenses/[id]/index', 'expenses/[id]/edit', 'expenses/categories', 'expenses/recurring', 'returns/index', 'returns/new', 'returns/[id]/index', 'returns/[id]/credit-note'],
  accounts: ['accounts/index', 'accounts/new', 'accounts/transfer', 'accounts/transaction', 'accounts/closing', 'accounts/[id]/index', 'accounts/[id]/statement', 'import-export/index', 'import-export/import', 'import-export/export'],
  reports: ['reports/index', 'reports/profit-loss', 'reports/cash-flow', 'reports/receivables', 'reports/payables', 'reports/expenses', 'reports/sales', 'reports/sales-breakdown', 'reports/inventory', 'reports/balance-sheet', 'reports/general-ledger', 'reports/margins', 'reports/targets', 'reports/performance', 'reports/statements'],
  backup: ['backup/index', 'backup/queue', 'backup/history', 'backup/conflicts', 'backup/manual', 'backup/restore', 'backup/recovery', 'backup/settings', 'backup/sync-settings'],
  settings: ['settings/index', 'settings/profile', 'settings/business', 'settings/business-edit', 'settings/businesses', 'settings/add-business', 'settings/invoice', 'settings/inventory', 'settings/payment-methods', 'settings/currency', 'settings/date-format', 'settings/language', 'settings/appearance', 'settings/help', 'settings/about'],
  security: ['security/index', 'security/pin-setup', 'security/lock', 'security/biometric', 'security/auto-lock', 'security/roles', 'security/employees', 'security/invite', 'security/permissions', 'security/sessions', 'design-system'],
};

const STUB = [
  "import { RouteStub } from '@/components/navigation/RouteStub';",
  '',
  'export default function Screen() {',
  '  return <RouteStub />;',
  '}',
  '',
].join('\n');

if (process.argv[1] === import.meta.filename) {
  let created = 0;
  let total = 0;
  for (const routes of Object.values(ROUTES)) {
    for (const route of routes) {
      total += 1;
      const file = path.join(app, route + '.tsx');
      if (fs.existsSync(file)) continue;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, STUB);
      created += 1;
    }
  }
  console.log('routes:', total, 'stubs created:', created);
}
