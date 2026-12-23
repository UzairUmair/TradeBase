import Svg, { Path } from 'react-native-svg';
import { Reveal } from '@/components/brand/BrandMotion';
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
  const uploading = useSyncStatus(state => state.businessId === db.business.id && state.state === 'syncing');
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

    <Reveal>
      <DashboardBusiness name={db.business.name} />
    </Reveal>
    <Reveal delay={60} style={{backgroundColor:colors.primaryDeep,overflow:'hidden',borderRadius:radius.xl,padding:spacing.xl,gap:spacing.md}}>
      <View pointerEvents="none" style={{position:'absolute',top:0,end:0,width:'45%',height:78}}>
        <Svg width="100%" height="100%" viewBox="0 0 200 80" preserveAspectRatio="none">
          <Path d="M0 0C64 12 67 64 121 45S178 56 200 79V0Z" fill={colors.primary}/>
          <Path d="M34 0C76 14 77 53 129 32S182 38 200 54V0Z" fill={colors.secondary}/>
          <Path d="M61 0C100 19 98 37 141 19S186 16 200 31V0Z" fill={colors.accent}/>
        </Svg>
      </View>
      <PressableScale style={{gap:4}} onPress={() => router.push('/invoices')}>
        <AppText color="onPrimary" variant="title" style={{maxWidth:'58%'}}>{t('sales')}</AppText>
        <FinancialAmount value={metrics.sales} color="onPrimary" variant="amountXl" animate/>
      </PressableScale>
      <View style={{height:1,backgroundColor:colors.onPrimaryMuted}}/>
      <View style={{flexDirection:'row',flexWrap:'wrap',gap:12}}>
        <PressableScale style={{flexGrow:1,flexBasis:116}} onPress={()=>router.push('/payments')}>
          <AppText variant="labelStrong" color="onPrimary">{t('financeV2:received')}</AppText>
          <FinancialAmount color="onPrimary" value={metrics.cashReceived} variant="amountMd"/>
        </PressableScale>
        <PressableScale style={{flexGrow:1,flexBasis:116,borderStartWidth:1,borderColor:colors.onPrimaryMuted,paddingStart:12}} onPress={()=>router.push('/reports/receivables')}>
          <AppText variant="labelStrong" color="onPrimary">{t('common:daily.collect')}</AppText>
          <FinancialAmount color="onPrimary" value={snapshot.receivables} variant="amountMd"/>
        </PressableScale>
      </View>
    </Reveal>
    <Reveal delay={120} style={{gap:12}}>
    <AppButton label={t('nav:create.newInvoice')} icon={Plus} onPress={() => router.push('/invoices/new')} />
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
      {quickActions.map(action => <PressableScale key={action.key} accessibilityLabel={t(action.key)} onPress={() => router.push(action.href)} style={{ flexGrow: 1, flexBasis: '42%', flexDirection:'row', minWidth: 132, minHeight: 54, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, padding: spacing.sm, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg }}>
        <IconTile icon={action.icon} size={30} tone="brand" /><AppText style={{flexShrink:1}} variant="label" align="center">{t(action.key)}</AppText>
      </PressableScale>)}
    </View>
    </Reveal>
    <Reveal delay={180} style={{gap:12}}>
    <View style={{ gap: spacing.sm }}>
      <SectionHeader title={t('money')} />
      <ListGroup>
        {amountRow(t('dashboard:netProfit'), metrics.netProfit, '/reports/profit-loss')}
        {amountRow(t('owed'), snapshot.receivables, '/reports/receivables')}
        {amountRow(t('owe'), snapshot.payables, '/reports/payables')}
      </ListGroup>
    </View>
    <SectionHeader title={t('activity')} />
    {activity.length ? <ListGroup>{activity.map(item => <TransactionRow key={item.id} title={item.title} subtitle={item.subtitle} amount={item.amount} direction={item.direction} onPress={() => router.push(item.route as Href)} />)}</ListGroup> : <Card><AppText variant="h2">{t('noActivity')}</AppText><AppText color="textSecondary">{t('noActivityBody')}</AppText></Card>}
    </Reveal>
    <SyncStatusIndicator showLabel />
    {pending && <Card>
      <AppText variant="bodyMedium">{t('account:waitingCloud',{amount:pending.pending,record:t('account:'+waiting)})}</AppText>
      <AppText color="warning">{t('account:keepPhone')}</AppText>
      {pending.firstError && <AppText variant="caption">{t('account:uploadIssue',{code:['network','server','integrity','authorization','unsupported','validation','rate_limited'].includes(pending.firstError) ? pending.firstError : 'review'})}</AppText>}
      <AppButton variant="secondary" label={t(uploading ? 'common:sync.syncingShort' : 'account:checkUpload')} loading={uploading || refreshing} onPress={()=>void onRefresh()} />
      {refreshing && !uploading ? <AppText variant="caption" color="textSecondary">{t('dashboard:requestingUploadCheck')}</AppText> : null}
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
