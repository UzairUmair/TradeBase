import { router, type Href } from 'expo-router';
import type { LucideIcon } from 'lucide-react-native';
import {
  ArrowDownToLine,
  Banknote,
  Eye,
  EyeOff,
  FilePlus2,
  FileText,
  Package,
  ShoppingCart,
  TrendingUp,
  Users,
  Wallet,
  Zap,
} from 'lucide-react-native';
import { useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { ProductThumb } from '@/components/brand/ProductThumb';
import { ChartCard, LineChart } from '@/components/charts';
import {
  AppButton,
  AppText,
  Card,
  DateRangePicker,
  Divider,
  EmptyState,
  InfoBanner,
  FinancialAmount,
  HeroStat,
  IconButton,
  IconTile,
  ListGroup,
  ListRow,
  MetricCard,
  PressableScale,
  ScreenContainer,
  SectionHeader,
  StatusBadge,
  SummaryCard,
  TransactionRow,
  usePeriod,
} from '@/components/ui';
import { useData, useDataActions, useFormatters } from '@/hooks/useData';
import { BusinessLogoPreview } from '@/components/settings/BusinessLogoField';
import { useResponsive } from '@/hooks/useResponsive';
import { autoBucket, dashboardSnapshot, lowStockProducts, outOfStockProducts, recentActivity, timeSeries } from '@/mock';
import { useAppStore } from '@/stores/appStore';
import { useExperienceStore } from '@/stores/experienceStore';
import { DashboardBusiness, DashboardHeader } from './DashboardHeader';
import { SimpleDashboard } from './SimpleDashboard';
import { colors, radius, spacing } from '@/theme';
import { addDays, formatCompact, formatRelativeDay } from '@/utils/format';

const QUICK: { key: string; labelKey: string; icon: LucideIcon; href: Href }[] = [
  { key: 'invoice', labelKey: 'nav:create.newInvoice', icon: FilePlus2, href: '/invoices/new' },
  { key: 'pos', labelKey: 'nav:create.quickSale', icon: Zap, href: '/pos' },
  { key: 'receive', labelKey: 'nav:create.receivePayment', icon: ArrowDownToLine, href: '/payments/receive' },
  { key: 'expense', labelKey: 'nav:create.recordExpense', icon: Banknote, href: '/expenses/new' },
];

const greetingKey = () => {
  const h = new Date().getHours();
  return h < 12 ? 'greeting.morning' : h < 17 ? 'greeting.afternoon' : 'greeting.evening';
};

export function DashboardScreen() {
  const experience = useExperienceStore(s => s.experience);
  return experience === 'simple' ? <SimpleDashboard /> : <AdvancedDashboard />;
}

function AdvancedDashboard() {
  const { t } = useTranslation('dashboard');
  const db = useData();
  const { money } = useFormatters();
  const { isTablet, isCompact } = useResponsive();
  const { period, range } = usePeriod();
  const hideAmounts = useAppStore((s) => s.hideAmounts);
  const toggleHide = useAppStore((s) => s.toggleHideAmounts);
  const actions = useDataActions();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const refreshingRef = useRef(false);
  const onRefresh = async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    setRefreshFailed(false);
    try { await actions.refresh(); }
    catch { setRefreshFailed(true); }
    finally { refreshingRef.current = false; setRefreshing(false); }
  };

  const isNew = db.invoices.length === 0 && db.products.length === 0;
  const header = <DashboardHeader />;

  const intro = (
    <View style={{ gap: spacing.md }}>
      <View>
        <AppText variant="label" color="textSecondary">
          {t(greetingKey())} {db.business.ownerName.trim().split(' ')[0]}
        </AppText>
        <DashboardBusiness name={db.business.name} />
      </View>
      <View style={styles.controls}>
        <BusinessLogoPreview business={db.business} />
        {isNew ? null : <DateRangePicker showRange={!isCompact} />}
      </View>
    </View>
  );

  if (isNew) {
    return (
      <ScreenContainer inTabs width="content" header={header}>
        {intro}
        <Card padding="xl" corner="xl">
          <EmptyState
            illustration="reports"
            title={t('empty.title', { name: db.business.name })}
            message={t('empty.body')}
            actionLabel={t('empty.startSetup')}
            onAction={() => router.push('/(setup)/checklist')}
          />
        </Card>
        <ListGroup>
          <ListRow icon={Package} iconTone="brand" title={t('empty.steps.product')} chevron onPress={() => router.push('/products/new')} />
          <ListRow icon={Users} iconTone="brand" title={t('empty.steps.customer')} chevron onPress={() => router.push('/customers/new')} />
          <ListRow icon={FileText} iconTone="brand" title={t('empty.steps.invoice')} chevron onPress={() => router.push('/invoices/new')} />
        </ListGroup>
      </ScreenContainer>
    );
  }

  const base = dashboardSnapshot(db, period, range);
  const m = base.metrics.current;
  const ch = base.metrics.change;

  // A single day makes a poor trend line, so "today" charts the last seven days.
  const chartRange = period === 'today' ? { from: addDays(range.to, -6), to: range.to } : range;
  const bucket = autoBucket(chartRange);
  const series = timeSeries(db, chartRange, bucket);
  const low = lowStockProducts(db);
  const out = outOfStockProducts(db);
  const alerts = [...out, ...low].slice(0, 4);
  const activity = recentActivity(db, 6);

  const hero = (
    <SummaryCard
      label={t('totalSales')}
      icon={TrendingUp}
      value={m.sales}
      change={ch.sales}
      changeSuffix={t('common:period.vsPrevious')}
      right={
        <IconButton
          icon={hideAmounts ? EyeOff : Eye}
          label={hideAmounts ? t('common:actions.showAmounts') : t('common:actions.hideAmounts')}
          variant="inverse"
          size={44}
          iconSize={18}
          onPress={toggleHide}
        />
      }>
      <View style={styles.heroStats}>
        <HeroStat label={t('netProfit')} value={m.netProfit} />
        <HeroStat label={t('invoices')} value={m.invoiceCount} kind="count" />
      </View>
    </SummaryCard>
  );

  const trend = (
    <ChartCard title={t('salesTrend')} subtitle={t(`salesTrendSub.${bucket}`)}>
      <LineChart
        labels={series.map((p) => p.label)}
        series={[{ key: 'sales', label: t('sales'), values: series.map((p) => p.sales) }]}
        area
        height={200}
        formatValue={(n) => (hideAmounts ? '•••' : formatCompact(n))}
      />
    </ChartCard>
  );

  const metrics = (
    <View style={styles.metricGrid}>
      <MetricCard label={t('grossProfit')} value={m.grossProfit} change={ch.grossProfit} onPress={() => router.push('/reports/profit-loss')} />
      <MetricCard label={t('netProfit')} value={m.netProfit} change={ch.netProfit} tone={m.netProfit < 0 ? 'auto' : 'none'} onPress={() => router.push('/reports/profit-loss')} />
      <MetricCard label={t('expenses')} value={m.expenses} change={ch.expenses} invertChange onPress={() => router.push('/expenses')} />
      <MetricCard label={t('purchases')} value={m.purchases} change={ch.purchases} invertChange onPress={() => router.push('/purchases')} />
    </View>
  );

  const quick = (
    <View style={{ gap: spacing.md }}>
      <SectionHeader title={t('quickActions')} />
      <View style={styles.quickRow}>
        {QUICK.map((q) => (
          <PressableScale key={q.key} haptic="select" onPress={() => router.push(q.href)} accessibilityLabel={t(q.labelKey)} style={styles.quick}>
            <IconTile icon={q.icon} size={32} tone="brand" />
            <AppText variant="caption" weight="medium" align="center" style={{ flexShrink: 1 }}>
              {t(q.labelKey)}
            </AppText>
          </PressableScale>
        ))}
      </View>
    </View>
  );

  const outstanding = (
    <View style={{ gap: spacing.md }}>
      <SectionHeader title={t('outstanding')} actionLabel={t('common:actions.viewAll')} onAction={() => router.push('/payments/outstanding')} />
      <Card padding="none">
        <View style={styles.split}>
          <PressableScale pressedScale={0.99} onPress={() => router.push('/reports/receivables')} style={styles.splitCell}>
            <AppText variant="label" color="textSecondary">
              {t('receivables')}
            </AppText>
            <FinancialAmount value={base.receivables} variant="amountMd" />
            <AppText variant="caption" color="textMuted">
              {t('receivablesHint')}
            </AppText>
          </PressableScale>
          <Divider vertical />
          <PressableScale pressedScale={0.99} onPress={() => router.push('/reports/payables')} style={styles.splitCell}>
            <AppText variant="label" color="textSecondary">
              {t('payables')}
            </AppText>
            <FinancialAmount value={base.payables} variant="amountMd" />
            <AppText variant="caption" color="textMuted">
              {t('payablesHint')}
            </AppText>
          </PressableScale>
        </View>
        <Divider />
        <View style={styles.note}>
          {base.overdueInvoiceCount > 0 ? (
            <>
              <StatusBadge status="overdue" />
              <AppText variant="label" weight="regular" color="textSecondary" style={{ flex: 1 }}>
                {t('overdueNote', { count: base.overdueInvoiceCount, amount: hideAmounts ? '••••' : money(base.overdueInvoiceAmount) })}
              </AppText>
            </>
          ) : (
            <AppText variant="label" weight="regular" color="textSecondary">
              {t('noOverdue')}
            </AppText>
          )}
        </View>
      </Card>
    </View>
  );

  const cash = (
    <Card padding="none">
      <View style={styles.note}><AppText variant="title">{t('cashFlow')}</AppText></View>
      <Divider />
      <View style={styles.split}>
        <View style={styles.splitCell}>
          <AppText variant="label" color="textSecondary">
            {t('cashReceived')}
          </AppText>
          <FinancialAmount value={m.cashReceived} variant="amountSm" />
        </View>
        <Divider vertical />
        <View style={styles.splitCell}>
          <AppText variant="label" color="textSecondary">
            {t('cashPaid')}
          </AppText>
          <FinancialAmount value={m.cashPaid} variant="amountSm" />
        </View>
      </View>
      <Divider />
      <View style={[styles.note, { justifyContent: 'space-between' }]}>
        <AppText variant="label" color="textSecondary">
          {t('netCash')}
        </AppText>
        <FinancialAmount value={m.netCashFlow} signed tone="auto" />
      </View>
    </Card>
  );

  const stock = (
    <View style={{ gap: spacing.md }}>
      <SectionHeader
        title={t('stockAlerts')}
        actionLabel={alerts.length ? t('common:actions.viewAll') : undefined}
        onAction={() => router.push({ pathname: '/inventory/stock', params: { filter: 'low' } })}
      />
      {alerts.length === 0 ? (
        <Card>
          <EmptyState compact illustration="inventory" title={t('stockHealthy')} message={t('stockHealthyBody')} />
        </Card>
      ) : (
        <ListGroup>
          {alerts.map((v) => (
            <ListRow
              key={v.product.id}
              leading={<ProductThumb image={v.product.image} size={40} />}
              title={v.product.name}
              subtitle={v.product.sku}
              onPress={() => router.push({ pathname: '/products/[id]', params: { id: v.product.id } })}
              trailing={
                <>
                  <StatusBadge status={v.status === 'out' ? 'outOfStock' : 'lowStock'} style={{ alignSelf: 'flex-end' }} />
                  {v.status === 'low' ? (
                    <AppText variant="caption" tabular color="textMuted" align="right">
                      {t('left', { qty: `${v.stock} ${v.unit?.short ?? ''}`.trim() })}
                    </AppText>
                  ) : null}
                </>
              }
            />
          ))}
        </ListGroup>
      )}
    </View>
  );

  const totals = (
    <View style={{ gap: spacing.md }}>
      <SectionHeader title={t('business')} />
      <View style={styles.metricGrid}>
        <MetricCard compact kind="count" icon={Users} iconTone="neutral" label={t('customers')} value={base.totals.customers} onPress={() => router.push('/customers')} />
        <MetricCard compact kind="count" icon={Package} iconTone="neutral" label={t('products')} value={base.totals.products} onPress={() => router.push('/products')} />
        <MetricCard compact kind="count" icon={FileText} iconTone="neutral" label={t('totalInvoices')} value={base.totals.invoices} onPress={() => router.push('/invoices')} />
        <MetricCard compact icon={Wallet} iconTone="neutral" label={t('funds')} value={base.totalFunds} onPress={() => router.push('/accounts')} />
      </View>
    </View>
  );

  const recent = (
    <View style={{ gap: spacing.md }}>
      <SectionHeader title={t('recent')} actionLabel={t('common:actions.viewAll')} onAction={() => router.push('/activity')} />
      {activity.length === 0 ? (
        <Card>
          <EmptyState compact title={t('noActivity')} message="" />
        </Card>
      ) : (
        <ListGroup>
          {activity.map((a) => (
            <TransactionRow
              key={a.id}
              title={a.title}
              subtitle={a.subtitle}
              amount={a.amount}
              direction={a.direction}
              icon={a.kind === 'invoice' ? FileText : a.kind === 'purchase' ? ShoppingCart : undefined}
              meta={formatRelativeDay(a.date)}
              onPress={() => router.push(a.route as Href)}
            />
          ))}
        </ListGroup>
      )}
    </View>
  );

  return (
    <ScreenContainer inTabs width="wide" gap="xl" header={header} refreshing={refreshing} onRefresh={onRefresh}>
      {intro}
      {refreshFailed ? <InfoBanner tone="warning" title={t('refreshFailedTitle')} message={t('refreshFailedBody')} actionLabel={t('common:actions.retry')} onAction={() => void onRefresh()} /> : null}
      {isTablet ? (
        <View style={styles.columns}>
          <View style={styles.colMain}>
            {hero}
            {trend}
            {metrics}
            {recent}
          </View>
          <View style={styles.colSide}>
            {quick}
            {outstanding}
            {cash}
            {stock}
            {totals}
          </View>
        </View>
      ) : (
        <>
          {hero}
          {quick}
          {trend}
          {metrics}
          {outstanding}
          {cash}
          {stock}
          {totals}
          {recent}
        </>
      )}
      <AppButton label={t('nav:items.reports')} variant="secondary" icon={TrendingUp} onPress={() => router.push('/reports')} />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  controls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  heroStats: {
    flexDirection: 'row',
    gap: spacing.lg,
    marginTop: spacing.sm,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.onPrimarySubtle,
  },
  metricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  quick: {
    flexGrow: 1,
    flexBasis: '42%',
    minWidth: 132,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  split: { flexDirection: 'row' },
  splitCell: { flex: 1, gap: 2, padding: spacing.lg },
  note: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  columns: { flexDirection: 'row', gap: spacing['2xl'], alignItems: 'flex-start' },
  colMain: { flex: 1.5, gap: spacing.xl },
  colSide: { flex: 1, gap: spacing.xl },
});
