import { router, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { Banknote, FileText, PackagePlus, ShoppingCart, Users, Wallet } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { AppButton, AppHeader, AppText, BusinessSwitcher, Card, FinancialAmount, IconTile, InfoBanner, ListGroup, ListRow, MetricCard, PressableScale, ScreenContainer, SectionHeader, TransactionRow } from '@/components/ui';
import { useData, useDataActions } from '@/hooks/useData';
import { BusinessLogoPreview } from '@/components/settings/BusinessLogoField';
import { dashboardSnapshot, recentActivity } from '@/mock';
import { GettingStartedChecklist } from '@/components/onboarding/GettingStartedChecklist';
import { colors, radius, spacing } from '@/theme';
import { todayLocal } from '@/utils/localDate';

const actions = [
  { key: 'addProduct', icon: PackagePlus, href: '/products/new' },
  { key: 'receive', icon: Wallet, href: '/payments/receive' },
  { key: 'expense', icon: Banknote, href: '/expenses/new' },
  { key: 'buy', icon: ShoppingCart, href: '/purchases/new' },
  { key: 'customers', icon: Users, href: '/customers' },
  { key: 'bills', icon: FileText, href: '/invoices' },
] as const;

export function SimpleDashboard() {
  const { t } = useTranslation('beginner');
  const db = useData();
  const dataActions = useDataActions();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const refreshingRef = useRef(false);
  const onRefresh = async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true; setRefreshing(true); setRefreshFailed(false);
    try { await dataActions.refresh(); } catch { setRefreshFailed(true); }
    finally { refreshingRef.current = false; setRefreshing(false); }
  };
  const day = todayLocal();
  const snapshot = dashboardSnapshot(db, 'today', { from: day, to: day });
  const metrics = snapshot.metrics.current;
  const activity = recentActivity(db, 5);
  return <ScreenContainer inTabs width="wide" gap="xl" header={<AppHeader variant="root" />} refreshing={refreshing} onRefresh={onRefresh}>
    <BusinessSwitcher variant="card" />
    {refreshFailed ? <InfoBanner tone="warning" title={t('dashboard:refreshFailedTitle')} message={t('dashboard:refreshFailedBody')} actionLabel={t('common:actions.retry')} onAction={() => void onRefresh()} /> : null}
    <BusinessLogoPreview business={db.business} />
    <View style={{ gap: spacing.md }}>
      <SectionHeader title={t('today')} />
      <Card tone="mint"><AppText color="textSecondary">{t('sales')}</AppText><FinancialAmount value={metrics.sales} variant="amountLg" /></Card>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }}>
        <MetricCard label={t('profit')} labelLines={2} style={{ minWidth: Math.abs(metrics.netProfit) >= 100_000 ? 240 : 0, flexBasis: '40%' }} value={metrics.netProfit} onPress={() => router.push({ pathname: '/reports/profit-loss', params: { period: 'today' } })} />
        <MetricCard label={t('expenses')} labelLines={2} style={{ minWidth: Math.abs(metrics.expenses) >= 100_000 ? 240 : 0, flexBasis: '40%' }} value={metrics.expenses} onPress={() => router.push('/expenses')} />
      </View>
      <AppText variant="caption" color="textSecondary">{t('profitHelp')}</AppText>
    </View>
    <AppButton label={t('createBill')} icon={FileText} onPress={() => router.push('/invoices/new')} />
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
      {actions.map(action => <PressableScale key={action.key} accessibilityLabel={t(action.key)} onPress={() => router.push(action.href)} style={{ flexGrow: 1, flexBasis: '30%', minWidth: 84, minHeight: 100, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, padding: spacing.sm, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg }}>
        <IconTile icon={action.icon} size={36} tone="brand" /><AppText variant="label" align="center">{t(action.key)}</AppText>
      </PressableScale>)}
    </View>
    <GettingStartedChecklist />
    <SectionHeader title={t('money')} />
    <ListGroup>
      <ListRow title={t('owed')} chevron onPress={() => router.push('/reports/receivables')} trailing={<FinancialAmount value={snapshot.receivables} />} />
      <ListRow title={t('owe')} chevron onPress={() => router.push('/reports/payables')} trailing={<FinancialAmount value={snapshot.payables} />} />
    </ListGroup>
    {snapshot.lowStockCount + snapshot.outOfStockCount > 0 ? <AppButton label={t('dashboard:stockAlerts')} variant="secondary" onPress={() => router.push({ pathname: '/inventory/stock', params: { filter: 'low' } })} /> : null}
    {snapshot.overdueInvoiceCount > 0 ? <AppButton label={t('dashboard:overdueNote', { count: snapshot.overdueInvoiceCount, amount: '' })} variant="secondary" onPress={() => router.push('/payments/outstanding')} /> : null}
    <SectionHeader title={t('activity')} />
    {activity.length ? <ListGroup>{activity.map(item => <TransactionRow key={item.id} title={item.title} subtitle={item.subtitle} amount={item.amount} direction={item.direction} onPress={() => router.push(item.route as Href)} />)}</ListGroup> : <Card><AppText variant="h2">{t('noActivity')}</AppText><AppText color="textSecondary">{t('noActivityBody')}</AppText></Card>}
    <AppText variant="caption" color="textSecondary">{t('device')}</AppText>
  </ScreenContainer>;
}
