import { useSyncStatus } from '@/sync/status';
import { requestAutomaticSyncCheck } from '@/sync/runtime';
import { SyncStatusIndicator } from '@/components/ui/Layout';
import { router, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { Plus, Banknote, FileText, PackagePlus, ShoppingCart, Users, Wallet } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { AppButton, AppText, Card, FinancialAmount, IconTile, InfoBanner, ListGroup, ListRow, PressableScale, ScreenContainer, SectionHeader, TransactionRow } from '@/components/ui';
import { useData, useDataActions, useFormatters } from '@/hooks/useData';

import { useAppStore } from '@/stores/appStore';
import { dashboardSnapshot, recentActivity } from '@/mock';
import { GettingStartedChecklist } from '@/components/onboarding/GettingStartedChecklist';
import { colors, radius, spacing } from '@/theme';
import { todayLocal } from '@/utils/localDate';

import { DashboardBusiness, DashboardHeader } from './DashboardHeader';

const quickActions = [
  { key: 'receive', icon: Wallet, href: '/payments/receive' },
  { key: 'expense', icon: Banknote, href: '/expenses/new' },
] as const;

const otherActions = [
  { key: 'addProduct', icon: PackagePlus, href: '/products/new' },
  { key: 'buy', icon: ShoppingCart, href: '/purchases/new' },
  { key: 'customers', icon: Users, href: '/customers' },
  { key: 'bills', icon: FileText, href: '/invoices' },
] as const;

export function SimpleDashboard() {
  const { t } = useTranslation('beginner');
  const db = useData();
  const { money } = useFormatters();
  const hidden = useAppStore(s => s.hideAmounts);
  const amountRow = (title: string, value: number, href: Href) => (
    <ListRow
      title={title}
      accessibilityLabel={`${title}: ${hidden ? t('common:hidden') : money(value)}`}
      chevron
      onPress={() => router.push(href)}
      trailing={<FinancialAmount value={value} compact={Math.abs(value) >= 1_000_000} />}
    />
  );
  const pending = useSyncStatus(state=>state.businessId===db.business.id && state.summary.pending ? state.summary : null);
  const first = pending?.firstKind?.split('.')[0];
  const waiting = first === 'opening' ? 'stockStart' : first === 'catalog' ? 'stockItem' : first === 'invoice' ? 'billUpload' : 'recordUpload';
  const dataActions = useDataActions();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const refreshingRef = useRef(false);
  const onRefresh = async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true; setRefreshing(true); setRefreshFailed(false);
    try { requestAutomaticSyncCheck(); await dataActions.refresh(); } catch { setRefreshFailed(true); }
    finally { refreshingRef.current = false; setRefreshing(false); }
  };
  const day = todayLocal();
  const snapshot = dashboardSnapshot(db, 'today', { from: day, to: day });
  const metrics = snapshot.metrics.current;
  const activity = recentActivity(db, 5);
  return <ScreenContainer inTabs width="wide" gap="lg" header={<DashboardHeader />} refreshing={refreshing} onRefresh={onRefresh}>

    {refreshFailed ? <InfoBanner tone="warning" title={t('dashboard:refreshFailedTitle')} message={t('dashboard:refreshFailedBody')} actionLabel={t('common:actions.retry')} onAction={() => void onRefresh()} /> : null}

    <View style={{ gap: spacing.sm }}>
      <DashboardBusiness name={db.business.name} />
      <SectionHeader title={t('today')} />
      <ListGroup>
        {amountRow(t('dashboard:totalSales'), metrics.sales, '/invoices')}
        {amountRow(t('dashboard:cashReceived'), metrics.cashReceived, '/payments')}
        {amountRow(t('dashboard:netProfit'), metrics.netProfit, '/reports/profit-loss')}
      </ListGroup>
    </View>
    <AppButton label={t('nav:create.newInvoice')} icon={Plus} onPress={() => router.push('/invoices/new')} />
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
      {quickActions.map(action => <PressableScale key={action.key} accessibilityLabel={t(action.key)} onPress={() => router.push(action.href)} style={{ flexGrow: 1, flexBasis: '42%', flexDirection:'row', minWidth: 132, minHeight: 54, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, padding: spacing.sm, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg }}>
        <IconTile icon={action.icon} size={30} tone="brand" /><AppText style={{flexShrink:1}} variant="label" align="center">{t(action.key)}</AppText>
      </PressableScale>)}
    </View>
    <View style={{ gap: spacing.sm }}>
      <SectionHeader title={t('money')} />
      <ListGroup>
        {amountRow(t('owed'), snapshot.receivables, '/reports/receivables')}
        {amountRow(t('owe'), snapshot.payables, '/reports/payables')}
      </ListGroup>
    </View>
    <SectionHeader title={t('activity')} />
    {activity.length ? <ListGroup>{activity.map(item => <TransactionRow key={item.id} title={item.title} subtitle={item.subtitle} amount={item.amount} direction={item.direction} onPress={() => router.push(item.route as Href)} />)}</ListGroup> : <Card><AppText variant="h2">{t('noActivity')}</AppText><AppText color="textSecondary">{t('noActivityBody')}</AppText></Card>}
    <SyncStatusIndicator showLabel />
    {pending && <Card>
      <AppText variant="bodyMedium">{t('account:waitingCloud',{amount:pending.pending,record:t('account:'+waiting)})}</AppText>
      <AppText color="warning">{t('account:keepPhone')}</AppText>
      {pending.firstError && <AppText variant="caption">{t('account:uploadIssue',{code:['network','server','integrity','authorization','unsupported','validation','rate_limited'].includes(pending.firstError) ? pending.firstError : 'review'})}</AppText>}
      <AppButton variant="secondary" label={t('account:checkUpload')} loading={refreshing} onPress={()=>void onRefresh()} />
    </Card>}
    <GettingStartedChecklist />
    {snapshot.lowStockCount + snapshot.outOfStockCount > 0 ? <AppButton label={t('dashboard:stockAlerts')} variant="secondary" onPress={() => router.push({ pathname: '/inventory/stock', params: { filter: 'low' } })} /> : null}
    {snapshot.overdueInvoiceCount > 0 ? <AppButton label={t('dashboard:overdueCount', { count: snapshot.overdueInvoiceCount })} variant="secondary" onPress={() => router.push('/payments/outstanding')} /> : null}

    <ListGroup>
      {otherActions.map(action => (
        <ListRow key={action.key} title={t(action.key)} icon={action.icon} chevron onPress={() => router.push(action.href)} />
      ))}
    </ListGroup>
  </ScreenContainer>;
}
