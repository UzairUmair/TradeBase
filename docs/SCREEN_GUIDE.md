# Building screens in TradeBase

The working agreement for anyone adding or changing a screen. Read it fully before writing code.

## 1. Ground rules

- **Phase one is UI only.** No backend, database, auth, camera, printer, file system or network. Every action that would need one is *simulated* and must say so: call `toast.simulated('Print preview only', '…')` or show a `SimulatedTag`. Never present simulated behaviour as real (no "Uploaded to cloud", no "Encrypted").
- **One design system.** Use only tokens from `@/theme` and components from `@/components/ui`, `@/components/charts`, `@/components/documents`, `@/components/forms`, `@/components/brand`. No hex colours, raw font sizes or ad-hoc shadows in screens. If something is missing, compose it from existing parts inside your feature folder (`src/features/<module>/`); do not edit the shared kit.
- **One data source.** Read data with `useData()` and derive every figure with selectors from `@/mock` (see `src/mock/README.md`). Never hardcode a number, name or total in a screen, and never recompute totals differently from `docTotals`.
- **One brand config.** Never type the product name. Use `brand.name` from `@/config/brand`, or `{{appName}}` inside translation strings.
- **Text is translated.** Every user-facing string goes through `t()`. English lives in `src/localization/en/<namespace>.ts`, Urdu in `src/localization/ur/<namespace>.ts` (same keys). Translate at least titles, section headers, primary actions, field labels, statuses and empty states into Urdu; anything missing falls back to English. Shared words already exist in `common` (`actions.*`, `fields.*`, `totals.*`, `status.*`, `paymentMethods.*`, `period.*`, `states.*`, `validation.*`, `confirm.*`, `feedback.*`) — reuse them. Usage: `const { t } = useTranslation('customers')`, then `t('title')` and `t('common:actions.save')`.
- **Copy** is concise, calm and professional. Sentence case. No exclamation marks, no emoji, no marketing language, no explanatory subtitles that restate the title.
- TypeScript strict, no `any`, no `@ts-ignore`. Keep route files thin: split anything over ~250 lines into `src/features/<module>/`.

## 2. Screen anatomy

```tsx
export default function CustomersScreen() {
  const { t } = useTranslation('customers');
  const db = useData();
  const { loading, error, retry } = useSimulatedLoad();
  return (
    <ScreenContainer
      header={<AppHeader title={t('title')} right={<IconButton icon={Plus} label={t('add')} onPress={…} />} />}
      footer={<StickyFooter summary={…}><AppButton label={t('common:actions.save')} /></StickyFooter>}
    >
      {loading ? <LoadingSkeleton layout="list" /> : error ? <ErrorState onRetry={retry} /> : …}
    </ScreenContainer>
  );
}
```

- `ScreenContainer` supplies safe areas, gutters, max width, keyboard avoidance, the offline banner and pull-to-refresh (`useSimulatedRefresh`). Use `scroll={false}` with a `FlatList` for long lists (pass `contentContainerStyle` gutters yourself via `useResponsive().gutter`); `width="wide"` for dashboards and grids; `inTabs` only for the four tab screens.
- `AppHeader variant="stack"` (default) for pushed screens, `variant="root"` only on tab screens.
- Focused flows (create/edit forms, previews, POS, onboarding) live outside `(tabs)`, so the tab bar is already hidden.
- Primary action of a form or flow goes in a `StickyFooter`; show the running total there when there is one.

## 3. States every screen needs

| State | Component |
| --- | --- |
| First load | `useSimulatedLoad()` + `LoadingSkeleton` (layout matching the content) |
| No records | `EmptyState` with a matching `illustration` and a create action |
| Search/filter miss | `NoResults` with a clear action |
| Failure | `ErrorState` with retry (lists that can fail show it via a demo control where the spec asks for it) |
| Validation | zod + react-hook-form through `@/components/forms`; errors appear under fields |
| Success | `toast.success(…)`; dedicated success screens only where the spec names one |
| Destructive / financial | `ConfirmationDialog` (`destructive` for delete/cancel/reverse) stating the impact first |
| Unknown id | `EmptyState` + back action (never a blank screen) |

Edge cases to keep working: long names (`numberOfLines`), large amounts (`FinancialAmount` shrinks and compacts), zero balances (`StatusBadge status="settled"`), negative profit (`tone="auto"`), missing product image (`ProductThumb image={null}`).

## 4. Money, dates, numbers

- Money is always `<FinancialAmount value={n} />` (tabular, masks with the privacy toggle). For strings (labels, charts) use `useFormatters().money(n)`.
- Dates: `useFormatters().date(iso)`; `formatDayMonth`, `formatRelativeDay`, `formatDateRange` from `@/utils/format`. "Today" is `DEMO_TODAY`; never call `new Date()` for business logic.
- Receivable (customer owes us) and payable (we owe supplier) must never be confused: customers use round avatars and `CustomerCard`; suppliers use square avatars and `SupplierCard`. Transfers between own accounts are `direction="neutral"`, never income or expense.
- Status never relies on colour alone: `StatusBadge` pairs colour with an icon and a word.

## 5. Interaction

- Navigate with `router.push('/customers/abc')` (typed routes; every href must exist — see `SCREEN_INVENTORY.md`). Use `goBack()` from the kit for custom back handling.
- Session mutations: `const { add, update, remove } = useDataActions()`; ids from `newId('inv')`. Changes last until the demo is reset.
- Menus and pickers are sheets: `ActionSheet`, `BottomSheet`, `SelectField`, `DateField`. No native alerts or dropdowns.
- Haptics are built into the kit's controls; add `haptics.success()` only for real confirmations.
- Animation: use the kit's built-in motion. Anything custom uses `motion` tokens, Reanimated, and respects `useReducedMotion()`.

## 6. Responsive

`useResponsive()` gives `isCompact` (<360), `isTablet` (≥768), `isWide` (≥1024), `gutter`, `columns`. Phones 320–430dp must not clip or overflow: let text wrap or truncate, wrap metric rows with `flexWrap`, avoid fixed widths. On tablets do not simply stretch — use two columns, a master–detail split or a wider grid where it helps.

## 7. Accessibility

Kit controls set roles and labels; `IconButton` requires `label`. Give custom pressables an `accessibilityLabel`, keep touch targets ≥ 44–48dp, and never drop text below the `caption` size.

## 8. Before you finish

1. `npx tsc --noEmit` — no errors in your files.
2. `npx expo lint` on your files — no errors.
3. Screenshot your main screens against the shared dev server (already running on :8081 — do not start another):
   `node scripts/shot.mjs /customers /tmp/shots/customers.png` (add `--w 360`, `--w 768 --h 1024`, `--lang ur`, `--sync offline`, `--click "Label"`). Open the PNG and fix what looks wrong: clipped text, cramped rows, misaligned figures, weak hierarchy.
