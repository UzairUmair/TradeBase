# Android route inventory

Source only: 208 tracked app modules, not distinct screens or installed Android results. Build 15 history smoke evidence does not establish route acceptance.

From the repository root with dependencies installed, run `node scripts/android-route-coverage.cjs` to regenerate or append `--check` to detect drift. Reads working copies of Git-indexed files; add new paths to the index before regenerating. Record device evidence separately.

Follow a module to inspect guards, parameters and modes, then look up its linked implementation in the candidate index below. Group names and dynamic segments are preserved as filenames, not resolved URLs. Layouts use the _layout filename. Redirect modules contain only Redirect or loading JSX; screens may also redirect conditionally. Targets are literal Redirect hrefs, not imperative navigation. Implementation links follow direct JSX imports and default re-exports only; barrels and nested components may need further inspection.

## Layouts (28)

| Module | Direct sources | Redirect targets |
| --- | --- | --- |
| [app/(auth)/_layout.tsx](../app/%28auth%29/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/(onboarding)/_layout.tsx](../app/%28onboarding%29/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/(setup)/_layout.tsx](../app/%28setup%29/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/(tabs)/_layout.tsx](../app/%28tabs%29/_layout.tsx) | [BottomNavigation](../src/components/navigation/index.ts) | — |
| [app/_layout.tsx](../app/_layout.tsx) | [AppLockBoundary](../src/components/auth/AppLockBoundary.tsx), [DrawerNavigation](../src/components/navigation/index.ts), [CreateSheet](../src/components/navigation/index.ts), [ToastHost](../src/components/ui/index.ts) | — |
| [app/account/_layout.tsx](../app/account/_layout.tsx) | — | — |
| [app/accounting-periods/_layout.tsx](../app/accounting-periods/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/accounts/_layout.tsx](../app/accounts/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/activity/_layout.tsx](../app/activity/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/backup/_layout.tsx](../app/backup/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/customers/_layout.tsx](../app/customers/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/expenses/_layout.tsx](../app/expenses/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/import-export/_layout.tsx](../app/import-export/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/inventory/_layout.tsx](../app/inventory/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/invoices/_layout.tsx](../app/invoices/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/notifications/_layout.tsx](../app/notifications/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/payments/_layout.tsx](../app/payments/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/pos/_layout.tsx](../app/pos/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/products/_layout.tsx](../app/products/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/purchases/_layout.tsx](../app/purchases/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/quotations/_layout.tsx](../app/quotations/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/reports/_layout.tsx](../app/reports/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/returns/_layout.tsx](../app/returns/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/security/_layout.tsx](../app/security/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/services/_layout.tsx](../app/services/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/settings/_layout.tsx](../app/settings/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/suppliers/_layout.tsx](../app/suppliers/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |
| [app/warehouses/_layout.tsx](../app/warehouses/_layout.tsx) | [FinancialStack](../src/components/auth/FinancialStack.tsx) | — |

## Redirects (7)

| Module | Direct sources | Redirect targets |
| --- | --- | --- |
| [app/(auth)/verify.tsx](../app/%28auth%29/verify.tsx) | — | `/` |
| [app/(setup)/business-profile.tsx](../app/%28setup%29/business-profile.tsx) | — | `/business-create` |
| [app/cloud/account.tsx](../app/cloud/account.tsx) | — | `/account/profile` |
| [app/index.tsx](../app/index.tsx) | [LoadingState](../src/components/ui/index.ts) | `/(tabs)`, `/businesses`, `/(auth)/sign-in` |
| [app/settings/add-business.tsx](../app/settings/add-business.tsx) | — | `/business-create` |
| [app/settings/businesses.tsx](../app/settings/businesses.tsx) | — | `/businesses` |
| [app/settings/synchronization.tsx](../app/settings/synchronization.tsx) | — | `/settings` |

## Screens (173)

| Module | Direct sources | Redirect targets |
| --- | --- | --- |
| [app/(auth)/forgot-password.tsx](../app/%28auth%29/forgot-password.tsx) | [AccountRecoveryScreen](../src/features/account/AccountRecoveryScreen.tsx) | — |
| [app/(auth)/register.tsx](../app/%28auth%29/register.tsx) | [AccountAuthScreen](../src/features/account/AccountAuthScreen.tsx) | — |
| [app/(auth)/reset-password.tsx](../app/%28auth%29/reset-password.tsx) | [AccountRecoveryScreen](../src/features/account/AccountRecoveryScreen.tsx) | — |
| [app/(auth)/sign-in.tsx](../app/%28auth%29/sign-in.tsx) | [AccountAuthScreen](../src/features/account/AccountAuthScreen.tsx) | — |
| [app/(onboarding)/intro.tsx](../app/%28onboarding%29/intro.tsx) | [AuthFrame](../src/components/auth/AuthFrame.tsx), [AppText](../src/components/ui/index.ts), [AppButton](../src/components/ui/index.ts) | — |
| [app/(onboarding)/welcome.tsx](../app/%28onboarding%29/welcome.tsx) | [WelcomeScreen](../src/components/onboarding/WelcomeScreen.tsx) | — |
| [app/(setup)/checklist.tsx](../app/%28setup%29/checklist.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/(setup)/invoice-config.tsx](../app/%28setup%29/invoice-config.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/(setup)/opening-balances.tsx](../app/%28setup%29/opening-balances.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/(setup)/preferences.tsx](../app/%28setup%29/preferences.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/(tabs)/index.tsx](../app/%28tabs%29/index.tsx) | [DashboardScreen](../src/features/dashboard/DashboardScreen.tsx) | — |
| [app/(tabs)/inventory.tsx](../app/%28tabs%29/inventory.tsx) | [ProductsScreen](../src/components/inventory/Screens.tsx) | — |
| [app/(tabs)/more.tsx](../app/%28tabs%29/more.tsx) | [ScreenContainer](../src/components/ui/index.ts), [AppHeader](../src/components/ui/index.ts), [BusinessSwitcher](../src/components/ui/index.ts), [AppButton](../src/components/ui/index.ts), [AppText](../src/components/ui/index.ts), [ListGroup](../src/components/ui/index.ts), [ListRow](../src/components/ui/index.ts) | — |
| [app/(tabs)/products.tsx](../app/%28tabs%29/products.tsx) | [ProductsScreen](../src/components/inventory/Screens.tsx) | — |
| [app/(tabs)/reports.tsx](../app/%28tabs%29/reports.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/(tabs)/sales.tsx](../app/%28tabs%29/sales.tsx) | [DocumentList](../src/components/commerce/CommerceScreens.tsx), [SalesScreen](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/account/cloud-history.tsx](../app/account/cloud-history.tsx) | [RecoveredBusinessScreen](../src/features/account/RecoveredBusinessScreen.tsx) | — |
| [app/account/legacy-recovery.tsx](../app/account/legacy-recovery.tsx) | [LegacyRecoveryScreen](../src/features/account/LegacyRecoveryScreen.tsx) | — |
| [app/account/profile.tsx](../app/account/profile.tsx) | [AccountSettingsScreen](../src/features/account/AccountSettingsScreen.tsx) | — |
| [app/account/security.tsx](../app/account/security.tsx) | [AccountSettingsScreen](../src/features/account/AccountSettingsScreen.tsx) | — |
| [app/account/workspace-restore.tsx](../app/account/workspace-restore.tsx) | [AccountFrame](../src/features/account/AccountFrame.tsx), [BackupPanel](../src/components/settings/BackupPanel.tsx), [AppButton](../src/components/ui/index.ts) | `/backup/restore`, `/` |
| [app/accounting-periods/index.tsx](../app/accounting-periods/index.tsx) | [ScreenContainer](../src/components/ui/index.ts), [AppHeader](../src/components/ui/index.ts), [AccountingPeriodsPanel](../src/components/settings/AccountingPeriodsPanel.tsx) | — |
| [app/accounts/\[id\]/index.tsx](../app/accounts/[id]/index.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/accounts/\[id\]/statement.tsx](../app/accounts/[id]/statement.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/accounts/closing.tsx](../app/accounts/closing.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/accounts/index.tsx](../app/accounts/index.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/accounts/new.tsx](../app/accounts/new.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/accounts/transaction.tsx](../app/accounts/transaction.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/accounts/transfer.tsx](../app/accounts/transfer.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/activity/\[id\].tsx](../app/activity/[id].tsx) | [WorkspaceScreen](../src/components/workspace/WorkspaceScreen.tsx) | — |
| [app/activity/index.tsx](../app/activity/index.tsx) | [WorkspaceScreen](../src/components/workspace/WorkspaceScreen.tsx) | — |
| [app/auth-callback.tsx](../app/auth-callback.tsx) | [GoogleCallbackScreen](../src/features/account/GoogleCallbackScreen.tsx) | — |
| [app/backup/conflicts.tsx](../app/backup/conflicts.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/backup/history.tsx](../app/backup/history.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/backup/index.tsx](../app/backup/index.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/backup/manual.tsx](../app/backup/manual.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/backup/queue.tsx](../app/backup/queue.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/backup/recovery.tsx](../app/backup/recovery.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/backup/restore.tsx](../app/backup/restore.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/backup/settings.tsx](../app/backup/settings.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/backup/sync-settings.tsx](../app/backup/sync-settings.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/business-create.tsx](../app/business-create.tsx) | [CreateBusinessScreen](../src/features/account/CreateBusinessScreen.tsx) | — |
| [app/businesses.tsx](../app/businesses.tsx) | [MyBusinessesScreen](../src/features/account/MyBusinessesScreen.tsx) | — |
| [app/cloud/oauth.tsx](../app/cloud/oauth.tsx) | [GoogleCallbackScreen](../src/features/account/GoogleCallbackScreen.tsx) | — |
| [app/cloud/recovery.tsx](../app/cloud/recovery.tsx) | [AccountRecoveryScreen](../src/features/account/AccountRecoveryScreen.tsx) | — |
| [app/customers/\[id\]/advance.tsx](../app/customers/[id]/advance.tsx) | [CustomerDetail](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/customers/\[id\]/credit.tsx](../app/customers/[id]/credit.tsx) | [CustomerDetail](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/customers/\[id\]/edit.tsx](../app/customers/[id]/edit.tsx) | [CustomerForm](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/customers/\[id\]/index.tsx](../app/customers/[id]/index.tsx) | [CustomerDetail](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/customers/\[id\]/ledger.tsx](../app/customers/[id]/ledger.tsx) | [CustomerDetail](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/customers/\[id\]/payments.tsx](../app/customers/[id]/payments.tsx) | [CustomerDetail](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/customers/\[id\]/statement.tsx](../app/customers/[id]/statement.tsx) | [CustomerDetail](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/customers/index.tsx](../app/customers/index.tsx) | [CustomerList](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/customers/new.tsx](../app/customers/new.tsx) | [CustomerForm](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/design-system.tsx](../app/design-system.tsx) | [WorkspaceScreen](../src/components/workspace/WorkspaceScreen.tsx) | `/` |
| [app/expenses/\[id\]/edit.tsx](../app/expenses/[id]/edit.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/expenses/\[id\]/index.tsx](../app/expenses/[id]/index.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/expenses/categories.tsx](../app/expenses/categories.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/expenses/index.tsx](../app/expenses/index.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/expenses/new.tsx](../app/expenses/new.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/expenses/recurring.tsx](../app/expenses/recurring.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/import-export/export.tsx](../app/import-export/export.tsx) | [WorkspaceScreen](../src/components/workspace/WorkspaceScreen.tsx) | — |
| [app/import-export/import.tsx](../app/import-export/import.tsx) | [WorkspaceScreen](../src/components/workspace/WorkspaceScreen.tsx) | — |
| [app/import-export/index.tsx](../app/import-export/index.tsx) | [WorkspaceScreen](../src/components/workspace/WorkspaceScreen.tsx) | — |
| [app/inventory/adjust.tsx](../app/inventory/adjust.tsx) | [StockForm](../src/components/inventory/Screens.tsx) | — |
| [app/inventory/batches.tsx](../app/inventory/batches.tsx) | [InventoryScreen](../src/components/inventory/Screens.tsx) | — |
| [app/inventory/movements.tsx](../app/inventory/movements.tsx) | [InventoryScreen](../src/components/inventory/Screens.tsx) | — |
| [app/inventory/reconcile.tsx](../app/inventory/reconcile.tsx) | [StockForm](../src/components/inventory/Screens.tsx) | — |
| [app/inventory/stock.tsx](../app/inventory/stock.tsx) | [InventoryScreen](../src/components/inventory/Screens.tsx) | — |
| [app/inventory/transfer.tsx](../app/inventory/transfer.tsx) | [StockForm](../src/components/inventory/Screens.tsx) | — |
| [app/inventory/valuation.tsx](../app/inventory/valuation.tsx) | [InventoryScreen](../src/components/inventory/Screens.tsx) | — |
| [app/invoices/\[id\]/activity.tsx](../app/invoices/[id]/activity.tsx) | [DocumentDetail](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/invoices/\[id\]/index.tsx](../app/invoices/[id]/index.tsx) | [DocumentDetail](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/invoices/\[id\]/preview.tsx](../app/invoices/[id]/preview.tsx) | [DocumentDetail](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/invoices/index.tsx](../app/invoices/index.tsx) | [DocumentList](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/invoices/new.tsx](../app/invoices/new.tsx) | [DocumentComposer](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/invoices/success.tsx](../app/invoices/success.tsx) | [InvoiceSuccess](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/invoices/templates.tsx](../app/invoices/templates.tsx) | [InvoiceTemplates](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/notifications/\[id\].tsx](../app/notifications/[id].tsx) | [WorkspaceScreen](../src/components/workspace/WorkspaceScreen.tsx) | — |
| [app/notifications/index.tsx](../app/notifications/index.tsx) | [WorkspaceScreen](../src/components/workspace/WorkspaceScreen.tsx) | — |
| [app/notifications/preferences.tsx](../app/notifications/preferences.tsx) | [WorkspaceScreen](../src/components/workspace/WorkspaceScreen.tsx) | — |
| [app/notifications/reminders.tsx](../app/notifications/reminders.tsx) | [WorkspaceScreen](../src/components/workspace/WorkspaceScreen.tsx) | — |
| [app/notifications/stock-alerts.tsx](../app/notifications/stock-alerts.tsx) | [WorkspaceScreen](../src/components/workspace/WorkspaceScreen.tsx) | — |
| [app/payments/\[id\]/index.tsx](../app/payments/[id]/index.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/payments/\[id\]/receipt.tsx](../app/payments/[id]/receipt.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/payments/allocate.tsx](../app/payments/allocate.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/payments/history.tsx](../app/payments/history.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/payments/index.tsx](../app/payments/index.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/payments/outstanding.tsx](../app/payments/outstanding.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/payments/pay-supplier.tsx](../app/payments/pay-supplier.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/payments/receive.tsx](../app/payments/receive.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/pos/index.tsx](../app/pos/index.tsx) | [DocumentComposer](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/pos/receipt.tsx](../app/pos/receipt.tsx) | [DocumentDetail](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/products/\[id\]/edit.tsx](../app/products/[id]/edit.tsx) | [ProductForm](../src/components/inventory/Screens.tsx) | — |
| [app/products/\[id\]/index.tsx](../app/products/[id]/index.tsx) | [ProductDetail](../src/components/inventory/Screens.tsx) | — |
| [app/products/\[id\]/label.tsx](../app/products/[id]/label.tsx) | [ProductDetail](../src/components/inventory/Screens.tsx) | — |
| [app/products/\[id\]/variants.tsx](../app/products/[id]/variants.tsx) | [ProductVariantsScreen](../src/components/settings/ProductVariantsScreen.tsx) | — |
| [app/products/categories.tsx](../app/products/categories.tsx) | [CatalogScreen](../src/components/inventory/Screens.tsx) | — |
| [app/products/index.tsx](../app/products/index.tsx) | [ProductsScreen](../src/components/inventory/Screens.tsx) | — |
| [app/products/new.tsx](../app/products/new.tsx) | [ProductForm](../src/components/inventory/Screens.tsx) | — |
| [app/products/units.tsx](../app/products/units.tsx) | [CatalogScreen](../src/components/inventory/Screens.tsx) | — |
| [app/purchases/\[id\]/index.tsx](../app/purchases/[id]/index.tsx) | [PurchasesScreen](../src/components/inventory/Screens.tsx) | — |
| [app/purchases/\[id\]/preview.tsx](../app/purchases/[id]/preview.tsx) | [PurchasesScreen](../src/components/inventory/Screens.tsx) | — |
| [app/purchases/index.tsx](../app/purchases/index.tsx) | [PurchasesScreen](../src/components/inventory/Screens.tsx) | — |
| [app/purchases/new.tsx](../app/purchases/new.tsx) | [PurchaseForm](../src/components/inventory/Screens.tsx) | — |
| [app/quotations/\[id\]/index.tsx](../app/quotations/[id]/index.tsx) | [DocumentDetail](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/quotations/\[id\]/preview.tsx](../app/quotations/[id]/preview.tsx) | [DocumentDetail](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/quotations/index.tsx](../app/quotations/index.tsx) | [DocumentList](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/quotations/new.tsx](../app/quotations/new.tsx) | [DocumentComposer](../src/components/commerce/CommerceScreens.tsx) | — |
| [app/reports/balance-sheet.tsx](../app/reports/balance-sheet.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/reports/cash-flow.tsx](../app/reports/cash-flow.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/reports/expenses.tsx](../app/reports/expenses.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/reports/general-ledger.tsx](../app/reports/general-ledger.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/reports/index.tsx](../app/reports/index.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/reports/inventory.tsx](../app/reports/inventory.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/reports/margins.tsx](../app/reports/margins.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/reports/payables.tsx](../app/reports/payables.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/reports/performance.tsx](../app/reports/performance.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/reports/profit-loss.tsx](../app/reports/profit-loss.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/reports/receivables.tsx](../app/reports/receivables.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/reports/sales-breakdown.tsx](../app/reports/sales-breakdown.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/reports/sales.tsx](../app/reports/sales.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/reports/statements.tsx](../app/reports/statements.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/reports/targets.tsx](../app/reports/targets.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/reports/trial-balance.tsx](../app/reports/trial-balance.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/returns/\[id\]/credit-note.tsx](../app/returns/[id]/credit-note.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/returns/\[id\]/index.tsx](../app/returns/[id]/index.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/returns/index.tsx](../app/returns/index.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/returns/new.tsx](../app/returns/new.tsx) | [FinanceScreen](../src/components/finance/FinanceScreens.tsx) | — |
| [app/search.tsx](../app/search.tsx) | [WorkspaceScreen](../src/components/workspace/WorkspaceScreen.tsx) | — |
| [app/security/auto-lock.tsx](../app/security/auto-lock.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/security/biometric.tsx](../app/security/biometric.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/security/employees.tsx](../app/security/employees.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/security/index.tsx](../app/security/index.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/security/invite.tsx](../app/security/invite.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/security/lock.tsx](../app/security/lock.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/security/permissions.tsx](../app/security/permissions.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/security/pin-setup.tsx](../app/security/pin-setup.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/security/roles.tsx](../app/security/roles.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/security/sessions.tsx](../app/security/sessions.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/services/\[id\]/edit.tsx](../app/services/[id]/edit.tsx) | [ServiceEditorScreen](../src/components/settings/ServiceEditorScreen.tsx) | — |
| [app/services/index.tsx](../app/services/index.tsx) | [ScreenContainer](../src/components/ui/index.ts), [AppHeader](../src/components/ui/index.ts), [AppText](../src/components/ui/index.ts), [AppButton](../src/components/ui/index.ts), [AppTextInput](../src/components/ui/index.ts), [Card](../src/components/ui/index.ts), [FinancialAmount](../src/components/ui/index.ts), [StatusBadge](../src/components/ui/index.ts) | — |
| [app/services/new.tsx](../app/services/new.tsx) | [ServiceEditorScreen](../src/components/settings/ServiceEditorScreen.tsx) | — |
| [app/settings/about.tsx](../app/settings/about.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/settings/appearance.tsx](../app/settings/appearance.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/settings/attachments.tsx](../app/settings/attachments.tsx) | [ScreenContainer](../src/components/ui/index.ts), [AppHeader](../src/components/ui/index.ts), [AttachmentPanel](../src/components/settings/AttachmentPanel.tsx) | — |
| [app/settings/business-edit.tsx](../app/settings/business-edit.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/settings/business.tsx](../app/settings/business.tsx) | [BusinessSetupScreen](../src/components/settings/BusinessSetupScreen.tsx) | — |
| [app/settings/catalog.tsx](../app/settings/catalog.tsx) | [ScreenContainer](../src/components/ui/index.ts), [AppHeader](../src/components/ui/index.ts), [MasterManagementPanel](../src/components/settings/MasterManagementPanel.tsx) | — |
| [app/settings/currency.tsx](../app/settings/currency.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/settings/database-health.tsx](../app/settings/database-health.tsx) | [ScreenContainer](../src/components/ui/index.ts), [AppHeader](../src/components/ui/index.ts), [DatabaseHealthPanel](../src/components/settings/DatabaseHealthPanel.tsx) | — |
| [app/settings/date-format.tsx](../app/settings/date-format.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/settings/document-preferences.tsx](../app/settings/document-preferences.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/settings/help.tsx](../app/settings/help.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/settings/index.tsx](../app/settings/index.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/settings/inventory.tsx](../app/settings/inventory.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/settings/invoice.tsx](../app/settings/invoice.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/settings/language.tsx](../app/settings/language.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/settings/master-records.tsx](../app/settings/master-records.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/settings/opening-balances.tsx](../app/settings/opening-balances.tsx) | [ScreenContainer](../src/components/ui/index.ts), [AppHeader](../src/components/ui/index.ts), [OpeningBalancePanel](../src/components/settings/OpeningBalancePanel.tsx) | — |
| [app/settings/opening-settlements.tsx](../app/settings/opening-settlements.tsx) | [ScreenContainer](../src/components/ui/index.ts), [AppHeader](../src/components/ui/index.ts), [OpeningSettlementPanel](../src/components/settings/OpeningSettlementPanel.tsx) | — |
| [app/settings/payment-methods.tsx](../app/settings/payment-methods.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/settings/privacy.tsx](../app/settings/privacy.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/settings/profile.tsx](../app/settings/profile.tsx) | [SettingsScreen](../src/components/settings/SettingsScreen.tsx) | — |
| [app/settings/warehouses.tsx](../app/settings/warehouses.tsx) | [ScreenContainer](../src/components/ui/index.ts), [AppHeader](../src/components/ui/index.ts), [WarehouseManagementPanel](../src/components/settings/WarehouseManagementPanel.tsx) | — |
| [app/suppliers/\[id\]/edit.tsx](../app/suppliers/[id]/edit.tsx) | [SupplierForm](../src/components/inventory/Screens.tsx) | — |
| [app/suppliers/\[id\]/index.tsx](../app/suppliers/[id]/index.tsx) | [SuppliersScreen](../src/components/inventory/Screens.tsx) | — |
| [app/suppliers/\[id\]/ledger.tsx](../app/suppliers/[id]/ledger.tsx) | [SuppliersScreen](../src/components/inventory/Screens.tsx) | — |
| [app/suppliers/\[id\]/statement.tsx](../app/suppliers/[id]/statement.tsx) | [SuppliersScreen](../src/components/inventory/Screens.tsx) | — |
| [app/suppliers/index.tsx](../app/suppliers/index.tsx) | [SuppliersScreen](../src/components/inventory/Screens.tsx) | — |
| [app/suppliers/new.tsx](../app/suppliers/new.tsx) | [SupplierForm](../src/components/inventory/Screens.tsx) | — |
| [app/warehouses/\[id\].tsx](../app/warehouses/[id].tsx) | [WarehousesScreen](../src/components/inventory/Screens.tsx) | — |
| [app/warehouses/index.tsx](../app/warehouses/index.tsx) | [WarehousesScreen](../src/components/inventory/Screens.tsx) | — |

## Action and overlay candidates (65 files)

Links point to the first occurrence per file and label. Actions show JSX tag plus named handler (otherwise callback prop) for press, submit, save, delete, confirm, share, export, add, edit and select families, plus common router calls. Overlays use component name hints and Alert.alert. Includes shared and potentially unused non-test src TSX, not just route dependencies. Aliases, spreads and indirect calls can be missed. Check visibility, cancellation, back behavior and confirmation with synthetic data before recording any result.

| Source | Actions | Overlays |
| --- | --- | --- |
| [app/(onboarding)/intro.tsx](../app/%28onboarding%29/intro.tsx) | [AppButton.onPress](../app/%28onboarding%29/intro.tsx#L24), [router.push](../app/%28onboarding%29/intro.tsx#L24), [router.replace](../app/%28onboarding%29/intro.tsx#L26) | — |
| [app/(tabs)/more.tsx](../app/%28tabs%29/more.tsx) | [AppButton.onPress](../app/%28tabs%29/more.tsx#L15), [router.push](../app/%28tabs%29/more.tsx#L15), [ListRow.onPress](../app/%28tabs%29/more.tsx#L18) | — |
| [app/_layout.tsx](../app/_layout.tsx) | — | [DrawerNavigation](../app/_layout.tsx#L83), [CreateSheet](../app/_layout.tsx#L83) |
| [app/account/workspace-restore.tsx](../app/account/workspace-restore.tsx) | [router.replace](../app/account/workspace-restore.tsx#L17), [AppButton.onPress](../app/account/workspace-restore.tsx#L19) | — |
| [app/services/index.tsx](../app/services/index.tsx) | [AppButton.onPress](../app/services/index.tsx#L23), [router.push](../app/services/index.tsx#L25) | — |
| [src/cloud/CloudAccountScreen.tsx](../src/cloud/CloudAccountScreen.tsx) | [AppButton.onPress](../src/cloud/CloudAccountScreen.tsx#L61), [router.push](../src/cloud/CloudAccountScreen.tsx#L84) | — |
| [src/cloud/CloudRecoveryScreen.tsx](../src/cloud/CloudRecoveryScreen.tsx) | [AppButton.onPress](../src/cloud/CloudRecoveryScreen.tsx#L114), [router.replace](../src/cloud/CloudRecoveryScreen.tsx#L114), [AppButton.send](../src/cloud/CloudRecoveryScreen.tsx#L124), [AppButton.resetPassword](../src/cloud/CloudRecoveryScreen.tsx#L141), [AppButton.startOver](../src/cloud/CloudRecoveryScreen.tsx#L146) | — |
| [src/components/auth/AppLockBoundary.tsx](../src/components/auth/AppLockBoundary.tsx) | [AppButton.onPress](../src/components/auth/AppLockBoundary.tsx#L64) | — |
| [src/components/auth/AuthScreen.tsx](../src/components/auth/AuthScreen.tsx) | [router.push](../src/components/auth/AuthScreen.tsx#L41), [router.replace](../src/components/auth/AuthScreen.tsx#L46), [AppButton.onPress](../src/components/auth/AuthScreen.tsx#L77), [AppButton.submit](../src/components/auth/AuthScreen.tsx#L82), [AppButton.resend](../src/components/auth/AuthScreen.tsx#L83), [AppButton.google](../src/components/auth/AuthScreen.tsx#L85) | — |
| [src/components/charts/DonutChart.tsx](../src/components/charts/DonutChart.tsx) | [Pressable.onPress](../src/components/charts/DonutChart.tsx#L168) | — |
| [src/components/commerce/CommerceScreens.tsx](../src/components/commerce/CommerceScreens.tsx) | [router.push](../src/components/commerce/CommerceScreens.tsx#L34), [Card.onPress](../src/components/commerce/CommerceScreens.tsx#L41), [AppButton.onPress](../src/components/commerce/CommerceScreens.tsx#L56), [ListRow.onPress](../src/components/commerce/CommerceScreens.tsx#L59), [InvoiceCard.onPress](../src/components/commerce/CommerceScreens.tsx#L65), [FilterChip.onPress](../src/components/commerce/CommerceScreens.tsx#L79), [AppButton.convert](../src/components/commerce/CommerceScreens.tsx#L136), [router.replace](../src/components/commerce/CommerceScreens.tsx#L189), [AppButton.save](../src/components/commerce/CommerceScreens.tsx#L200), [Row.onPress](../src/components/commerce/CommerceScreens.tsx#L203), [QuickCatalogForm.onSaved](../src/components/commerce/CommerceScreens.tsx#L209), [CustomerCard.onPress](../src/components/commerce/CommerceScreens.tsx#L237) | — |
| [src/components/documents/ExportDocumentButton.tsx](../src/components/documents/ExportDocumentButton.tsx) | [AppButton.onPress](../src/components/documents/ExportDocumentButton.tsx#L13) | — |
| [src/components/documents/ExportTableButtons.tsx](../src/components/documents/ExportTableButtons.tsx) | [AppButton.onPress](../src/components/documents/ExportTableButtons.tsx#L22) | — |
| [src/components/documents/InvoiceExportPanel.tsx](../src/components/documents/InvoiceExportPanel.tsx) | [AppButton.onPress](../src/components/documents/InvoiceExportPanel.tsx#L70), [Pressable.onPress](../src/components/documents/InvoiceExportPanel.tsx#L76) | [BottomSheet](../src/components/documents/InvoiceExportPanel.tsx#L97) |
| [src/components/finance/CorrectionPanel.tsx](../src/components/finance/CorrectionPanel.tsx) | [AppButton.onPress](../src/components/finance/CorrectionPanel.tsx#L44) | — |
| [src/components/finance/FinanceExperience.tsx](../src/components/finance/FinanceExperience.tsx) | [Card.onPress](../src/components/finance/FinanceExperience.tsx#L15), [router.push](../src/components/finance/FinanceExperience.tsx#L15), [AppButton.onPress](../src/components/finance/FinanceExperience.tsx#L22) | — |
| [src/components/finance/FinanceScreens.tsx](../src/components/finance/FinanceScreens.tsx) | [router.push](../src/components/finance/FinanceScreens.tsx#L39), [FilterChip.onPress](../src/components/finance/FinanceScreens.tsx#L45), [ListRow.onPress](../src/components/finance/FinanceScreens.tsx#L81), [Button.onPress](../src/components/finance/FinanceScreens.tsx#L152), [Line.onPress](../src/components/finance/FinanceScreens.tsx#L183), [router.replace](../src/components/finance/FinanceScreens.tsx#L252), [Button.save](../src/components/finance/FinanceScreens.tsx#L285) | [ReportMenu](../src/components/finance/FinanceScreens.tsx#L321) |
| [src/components/inventory/QuickCatalogForm.tsx](../src/components/inventory/QuickCatalogForm.tsx) | [AppButton.onPress](../src/components/inventory/QuickCatalogForm.tsx#L57), [AppButton.save](../src/components/inventory/QuickCatalogForm.tsx#L61), [AppButton.onCancel](../src/components/inventory/QuickCatalogForm.tsx#L62) | — |
| [src/components/inventory/Screens.tsx](../src/components/inventory/Screens.tsx) | [router.push](../src/components/inventory/Screens.tsx#L60), [Card.onPress](../src/components/inventory/Screens.tsx#L97), [AppButton.onPress](../src/components/inventory/Screens.tsx#L132), [ProductCard.onPress](../src/components/inventory/Screens.tsx#L174), [Row.onPress](../src/components/inventory/Screens.tsx#L258), [router.back](../src/components/inventory/Screens.tsx#L347), [QuickCatalogForm.onSaved](../src/components/inventory/Screens.tsx#L358), [router.replace](../src/components/inventory/Screens.tsx#L358), [AppButton.save](../src/components/inventory/Screens.tsx#L360) | — |
| [src/components/navigation/Navigation.tsx](../src/components/navigation/Navigation.tsx) | [PressableScale.onPress](../src/components/navigation/Navigation.tsx#L49), [PressableScale.openCreate](../src/components/navigation/Navigation.tsx#L74), [router.push](../src/components/navigation/Navigation.tsx#L133), [Pressable.close](../src/components/navigation/Navigation.tsx#L227), [IconButton.close](../src/components/navigation/Navigation.tsx#L235) | [BottomSheet](../src/components/navigation/Navigation.tsx#L118), [Modal](../src/components/navigation/Navigation.tsx#L224) |
| [src/components/onboarding/GettingStartedChecklist.tsx](../src/components/onboarding/GettingStartedChecklist.tsx) | [AppButton.onPress](../src/components/onboarding/GettingStartedChecklist.tsx#L26), [router.push](../src/components/onboarding/GettingStartedChecklist.tsx#L26) | — |
| [src/components/onboarding/WelcomeScreen.tsx](../src/components/onboarding/WelcomeScreen.tsx) | [OptionRow.onPress](../src/components/onboarding/WelcomeScreen.tsx#L23), [AppButton.onPress](../src/components/onboarding/WelcomeScreen.tsx#L25), [router.push](../src/components/onboarding/WelcomeScreen.tsx#L25) | — |
| [src/components/settings/AccountingPeriodsPanel.tsx](../src/components/settings/AccountingPeriodsPanel.tsx) | [AppButton.onPress](../src/components/settings/AccountingPeriodsPanel.tsx#L74) | — |
| [src/components/settings/AppExperiencePanel.tsx](../src/components/settings/AppExperiencePanel.tsx) | [AppButton.onPress](../src/components/settings/AppExperiencePanel.tsx#L26) | — |
| [src/components/settings/AttachmentPanel.tsx](../src/components/settings/AttachmentPanel.tsx) | [AppButton.onPress](../src/components/settings/AttachmentPanel.tsx#L46) | [FilePicker](../src/components/settings/AttachmentPanel.tsx#L41) |
| [src/components/settings/BackupPanel.tsx](../src/components/settings/BackupPanel.tsx) | [router.replace](../src/components/settings/BackupPanel.tsx#L46), [AppButton.onPress](../src/components/settings/BackupPanel.tsx#L52), [router.push](../src/components/settings/BackupPanel.tsx#L79) | [FilePicker](../src/components/settings/BackupPanel.tsx#L85) |
| [src/components/settings/BusinessLogoField.tsx](../src/components/settings/BusinessLogoField.tsx) | [AppButton.onPress](../src/components/settings/BusinessLogoField.tsx#L86) | — |
| [src/components/settings/BusinessSetupScreen.tsx](../src/components/settings/BusinessSetupScreen.tsx) | [router.back](../src/components/settings/BusinessSetupScreen.tsx#L69), [router.replace](../src/components/settings/BusinessSetupScreen.tsx#L81), [AppButton.save](../src/components/settings/BusinessSetupScreen.tsx#L89), [AppButton.onPress](../src/components/settings/BusinessSetupScreen.tsx#L92), [router.push](../src/components/settings/BusinessSetupScreen.tsx#L92) | — |
| [src/components/settings/DatabaseHealthPanel.tsx](../src/components/settings/DatabaseHealthPanel.tsx) | [AppButton.onPress](../src/components/settings/DatabaseHealthPanel.tsx#L46) | — |
| [src/components/settings/DocumentPreferencesPanel.tsx](../src/components/settings/DocumentPreferencesPanel.tsx) | [AppButton.onPress](../src/components/settings/DocumentPreferencesPanel.tsx#L45), [AppButton.save](../src/components/settings/DocumentPreferencesPanel.tsx#L56) | — |
| [src/components/settings/MasterManagementPanel.tsx](../src/components/settings/MasterManagementPanel.tsx) | [AppButton.onPress](../src/components/settings/MasterManagementPanel.tsx#L54), [router.push](../src/components/settings/MasterManagementPanel.tsx#L62) | — |
| [src/components/settings/OpeningBalancePanel.tsx](../src/components/settings/OpeningBalancePanel.tsx) | [AppButton.prepare](../src/components/settings/OpeningBalancePanel.tsx#L125), [AppButton.post](../src/components/settings/OpeningBalancePanel.tsx#L140), [AppButton.onPress](../src/components/settings/OpeningBalancePanel.tsx#L141), [AppButton.reset](../src/components/settings/OpeningBalancePanel.tsx#L143) | — |
| [src/components/settings/OpeningSettlementPanel.tsx](../src/components/settings/OpeningSettlementPanel.tsx) | [AppButton.prepare](../src/components/settings/OpeningSettlementPanel.tsx#L77), [AppButton.post](../src/components/settings/OpeningSettlementPanel.tsx#L84), [AppButton.onPress](../src/components/settings/OpeningSettlementPanel.tsx#L85) | — |
| [src/components/settings/PartyManagementPanel.tsx](../src/components/settings/PartyManagementPanel.tsx) | [AppButton.onPress](../src/components/settings/PartyManagementPanel.tsx#L33) | — |
| [src/components/settings/ProductVariantsScreen.tsx](../src/components/settings/ProductVariantsScreen.tsx) | [AppButton.onPress](../src/components/settings/ProductVariantsScreen.tsx#L43), [AppButton.save](../src/components/settings/ProductVariantsScreen.tsx#L53), [router.push](../src/components/settings/ProductVariantsScreen.tsx#L58) | — |
| [src/components/settings/SecurityPanel.tsx](../src/components/settings/SecurityPanel.tsx) | [AppButton.onPress](../src/components/settings/SecurityPanel.tsx#L42) | — |
| [src/components/settings/ServiceEditorScreen.tsx](../src/components/settings/ServiceEditorScreen.tsx) | [router.replace](../src/components/settings/ServiceEditorScreen.tsx#L48), [AppButton.onPress](../src/components/settings/ServiceEditorScreen.tsx#L56), [AppButton.save](../src/components/settings/ServiceEditorScreen.tsx#L64) | — |
| [src/components/settings/SettingsMenu.tsx](../src/components/settings/SettingsMenu.tsx) | [SettingsRow.onPress](../src/components/settings/SettingsMenu.tsx#L21), [router.push](../src/components/settings/SettingsMenu.tsx#L21), [AppButton.onPress](../src/components/settings/SettingsMenu.tsx#L26) | — |
| [src/components/settings/SettingsScreen.tsx](../src/components/settings/SettingsScreen.tsx) | [AppButton.onPress](../src/components/settings/SettingsScreen.tsx#L87), [router.push](../src/components/settings/SettingsScreen.tsx#L91), [AppButton.saveBusiness](../src/components/settings/SettingsScreen.tsx#L155), [router.replace](../src/components/settings/SettingsScreen.tsx#L304) | [SettingsMenu](../src/components/settings/SettingsScreen.tsx#L134) |
| [src/components/settings/WarehouseManagementPanel.tsx](../src/components/settings/WarehouseManagementPanel.tsx) | [AppButton.onPress](../src/components/settings/WarehouseManagementPanel.tsx#L36) | — |
| [src/components/ui/Feedback.tsx](../src/components/ui/Feedback.tsx) | [AppButton.onAction](../src/components/ui/Feedback.tsx#L382), [AppButton.onSecondary](../src/components/ui/Feedback.tsx#L384) | — |
| [src/components/ui/FilePicker.tsx](../src/components/ui/FilePicker.tsx) | [AppButton.onPress](../src/components/ui/FilePicker.tsx#L10) | — |
| [src/components/ui/Financial.tsx](../src/components/ui/Financial.tsx) | [PressableScale.onPress](../src/components/ui/Financial.tsx#L181) | — |
| [src/components/ui/Inputs.tsx](../src/components/ui/Inputs.tsx) | [PressableScale.onPress](../src/components/ui/Inputs.tsx#L212), [IconButton.onPress](../src/components/ui/Inputs.tsx#L276), [AppButton.onPress](../src/components/ui/Inputs.tsx#L526), [CalendarMonth.setDraft](../src/components/ui/Inputs.tsx#L535) | [BottomSheet](../src/components/ui/Inputs.tsx#L353) |
| [src/components/ui/Layout.tsx](../src/components/ui/Layout.tsx) | [PressableScale.onPress](../src/components/ui/Layout.tsx#L129), [router.push](../src/components/ui/Layout.tsx#L130), [router.back](../src/components/ui/Layout.tsx#L171), [router.replace](../src/components/ui/Layout.tsx#L172), [PressableScale.openDrawer](../src/components/ui/Layout.tsx#L194), [IconButton.onPress](../src/components/ui/Layout.tsx#L202), [AppButton.onPress](../src/components/ui/Layout.tsx#L413) | [BottomSheet](../src/components/ui/Layout.tsx#L380) |
| [src/components/ui/Overlays.tsx](../src/components/ui/Overlays.tsx) | [Pressable.onClose](../src/components/ui/Overlays.tsx#L136), [IconButton.onClose](../src/components/ui/Overlays.tsx#L167), [PressableScale.onPress](../src/components/ui/Overlays.tsx#L216), [Pressable.onCancel](../src/components/ui/Overlays.tsx#L290), [AppButton.onCancel](../src/components/ui/Overlays.tsx#L304), [AppButton.onPress](../src/components/ui/Overlays.tsx#L305), [Pressable.onPress](../src/components/ui/Overlays.tsx#L341) | [Modal](../src/components/ui/Overlays.tsx#L133), [BottomSheet](../src/components/ui/Overlays.tsx#L212) |
| [src/components/ui/Pressables.tsx](../src/components/ui/Pressables.tsx) | [AnimatedPressable.onPressIn](../src/components/ui/Pressables.tsx#L50), [AnimatedPressable.onPressOut](../src/components/ui/Pressables.tsx#L50), [AnimatedPressable.onPress](../src/components/ui/Pressables.tsx#L50) | — |
| [src/components/ui/Rows.tsx](../src/components/ui/Rows.tsx) | [PressableScale.onPress](../src/components/ui/Rows.tsx#L89), [ListRow.onPress](../src/components/ui/Rows.tsx#L123), [IconButton.onAdd](../src/components/ui/Rows.tsx#L222), [PressableScale.onOpen](../src/components/ui/Rows.tsx#L411) | — |
| [src/components/ui/Surfaces.tsx](../src/components/ui/Surfaces.tsx) | [PressableScale.onPress](../src/components/ui/Surfaces.tsx#L43), [PressableScale.onAction](../src/components/ui/Surfaces.tsx#L94) | — |
| [src/components/workspace/DataTransferPanel.tsx](../src/components/workspace/DataTransferPanel.tsx) | [AppButton.onPress](../src/components/workspace/DataTransferPanel.tsx#L30) | [FilePicker](../src/components/workspace/DataTransferPanel.tsx#L36) |
| [src/components/workspace/WorkspaceScreen.tsx](../src/components/workspace/WorkspaceScreen.tsx) | [Card.onPress](../src/components/workspace/WorkspaceScreen.tsx#L79), [router.push](../src/components/workspace/WorkspaceScreen.tsx#L81), [AppButton.onPress](../src/components/workspace/WorkspaceScreen.tsx#L100) | — |
| [src/features/account/AccountAuthScreen.tsx](../src/features/account/AccountAuthScreen.tsx) | [router.replace](../src/features/account/AccountAuthScreen.tsx#L45), [IconButton.onPress](../src/features/account/AccountAuthScreen.tsx#L48), [AppButton.onPress](../src/features/account/AccountAuthScreen.tsx#L53), [GoogleButton.onPress](../src/features/account/AccountAuthScreen.tsx#L64), [AppTextInput.onSubmitEditing](../src/features/account/AccountAuthScreen.tsx#L67), [AppTextInput.submit](../src/features/account/AccountAuthScreen.tsx#L69), [router.push](../src/features/account/AccountAuthScreen.tsx#L69), [AppButton.submit](../src/features/account/AccountAuthScreen.tsx#L71) | — |
| [src/features/account/AccountFrame.tsx](../src/features/account/AccountFrame.tsx) | [AppButton.onPress](../src/features/account/AccountFrame.tsx#L18) | — |
| [src/features/account/AccountRecoveryScreen.tsx](../src/features/account/AccountRecoveryScreen.tsx) | [AppButton.onPress](../src/features/account/AccountRecoveryScreen.tsx#L54), [router.replace](../src/features/account/AccountRecoveryScreen.tsx#L54), [AppButton.send](../src/features/account/AccountRecoveryScreen.tsx#L56), [AppButton.save](../src/features/account/AccountRecoveryScreen.tsx#L64) | — |
| [src/features/account/AccountRetryScreen.tsx](../src/features/account/AccountRetryScreen.tsx) | [AppButton.onPress](../src/features/account/AccountRetryScreen.tsx#L16), [router.replace](../src/features/account/AccountRetryScreen.tsx#L18) | — |
| [src/features/account/AccountSettingsScreen.tsx](../src/features/account/AccountSettingsScreen.tsx) | [AppButton.onPress](../src/features/account/AccountSettingsScreen.tsx#L26), [router.push](../src/features/account/AccountSettingsScreen.tsx#L28), [router.replace](../src/features/account/AccountSettingsScreen.tsx#L30) | — |
| [src/features/account/CreateBusinessScreen.tsx](../src/features/account/CreateBusinessScreen.tsx) | [AppButton.onPress](../src/features/account/CreateBusinessScreen.tsx#L41), [router.replace](../src/features/account/CreateBusinessScreen.tsx#L49) | — |
| [src/features/account/GoogleButton.tsx](../src/features/account/GoogleButton.tsx) | [PressableScale.onPress](../src/features/account/GoogleButton.tsx#L7) | — |
| [src/features/account/GoogleCallbackScreen.tsx](../src/features/account/GoogleCallbackScreen.tsx) | [AppButton.onPress](../src/features/account/GoogleCallbackScreen.tsx#L29), [router.replace](../src/features/account/GoogleCallbackScreen.tsx#L29) | — |
| [src/features/account/LegacyRecoveryScreen.tsx](../src/features/account/LegacyRecoveryScreen.tsx) | [AppButton.onPress](../src/features/account/LegacyRecoveryScreen.tsx#L11), [router.replace](../src/features/account/LegacyRecoveryScreen.tsx#L11) | — |
| [src/features/account/MyBusinessesScreen.tsx](../src/features/account/MyBusinessesScreen.tsx) | [AppButton.onPress](../src/features/account/MyBusinessesScreen.tsx#L87), [router.replace](../src/features/account/MyBusinessesScreen.tsx#L87), [router.push](../src/features/account/MyBusinessesScreen.tsx#L92), [AppButton.closeConfirmation](../src/features/account/MyBusinessesScreen.tsx#L118) | [BottomSheet](../src/features/account/MyBusinessesScreen.tsx#L107) |
| [src/features/account/RecoveredBusinessScreen.tsx](../src/features/account/RecoveredBusinessScreen.tsx) | [AppButton.onPress](../src/features/account/RecoveredBusinessScreen.tsx#L64), [router.replace](../src/features/account/RecoveredBusinessScreen.tsx#L101) | — |
| [src/features/account/VerifyEmailScreen.tsx](../src/features/account/VerifyEmailScreen.tsx) | [router.replace](../src/features/account/VerifyEmailScreen.tsx#L34), [AppButton.onPress](../src/features/account/VerifyEmailScreen.tsx#L49) | — |
| [src/features/dashboard/DashboardScreen.tsx](../src/features/dashboard/DashboardScreen.tsx) | [router.push](../src/features/dashboard/DashboardScreen.tsx#L128), [ListRow.onPress](../src/features/dashboard/DashboardScreen.tsx#L134), [IconButton.toggleHide](../src/features/dashboard/DashboardScreen.tsx#L163), [MetricCard.onPress](../src/features/dashboard/DashboardScreen.tsx#L194), [PressableScale.onPress](../src/features/dashboard/DashboardScreen.tsx#L206), [TransactionRow.onPress](../src/features/dashboard/DashboardScreen.tsx#L347), [AppButton.onPress](../src/features/dashboard/DashboardScreen.tsx#L396) | [DateRangePicker](../src/features/dashboard/DashboardScreen.tsx#L113) |
| [src/features/dashboard/SimpleDashboard.tsx](../src/features/dashboard/SimpleDashboard.tsx) | [MetricCard.onPress](../src/features/dashboard/SimpleDashboard.tsx#L54), [router.push](../src/features/dashboard/SimpleDashboard.tsx#L54), [AppButton.onPress](../src/features/dashboard/SimpleDashboard.tsx#L58), [PressableScale.onPress](../src/features/dashboard/SimpleDashboard.tsx#L60), [TransactionRow.onPress](../src/features/dashboard/SimpleDashboard.tsx#L65), [ListRow.onPress](../src/features/dashboard/SimpleDashboard.tsx#L76) | — |
