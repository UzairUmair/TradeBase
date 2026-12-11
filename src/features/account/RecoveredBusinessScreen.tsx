import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { AppButton, AppText, Card } from '@/components/ui';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { readRecoveredBusiness, recoverCloudBusiness, recoveredSections, type RecoveredSection } from '@/sync/recoveredBusiness';
import { AccountFrame } from './AccountFrame';

type Page = NonNullable<Awaited<ReturnType<typeof readRecoveredBusiness>>>;

export function RecoveredBusinessScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation('account');
  const business = useAccountSessionStore(s => s.businesses.find(row => row.id === id && !row.archivedAt && !row.localAvailable));
  const userId = useAccountSessionStore(s => s.user?.id);
  const online = useAccountSessionStore(s => s.online);
  const [section, setSection] = useState<RecoveredSection>('customers');
  const [after, setAfter] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [content, setContent] = useState<{ key: string; page?: Page; failed?: boolean }>();
  const key = JSON.stringify([userId, business?.id, section, after, attempt, online]);
  const page = content?.key === key ? content.page : undefined;
  const failed = content?.key === key && content.failed;

  useEffect(() => {
    if (!userId || !business?.id) return;
    const businessId = business.id;
    let current = true;
    void (async () => {
      let value = await readRecoveredBusiness(businessId, section, after);
      if (!value && online) {
        await recoverCloudBusiness(businessId);
        value = await readRecoveredBusiness(businessId, section, after);
      }
      if (current) setContent(value ? { key, page: value } : { key, failed: true });
    })().catch(() => { if (current) setContent({ key, failed: true }); });
    return () => { current = false; };
  }, [userId, business?.id, online, section, after, key]);

  return <AccountFrame title={business?.name ?? t('cloudHistory')} subtitle={t('cloudHistoryReadOnly')}>
    {!business || !userId || failed ? <AppText accessibilityRole="alert">{t('cloudHistoryUnavailable')}</AppText> : null}
    {business && userId && !failed && !page ? <AppText accessibilityRole="progressbar">{t('restoringCloudHistory')}</AppText> : null}
    {failed && online ? <AppButton label={t('retry')} onPress={() => setAttempt(attempt + 1)} /> : null}
    {page ? <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {recoveredSections.map(tab => <AppButton key={tab} label={t(`cloudHistorySections.${tab}`)}
          variant={section === tab ? 'primary' : 'secondary'} onPress={() => { setSection(tab); setAfter(''); }} />)}
      </View>
      {!page.rows.length ? <AppText>{t('cloudHistoryEmpty')}</AppText> : null}
      {page.rows.map(row => <Card key={row.id}>
        <AppText variant="bodyMedium">{row.label}</AppText>
        {row.cancelled === 1 ? <AppText color="warning">{t('cloudHistoryInvoiceCancelled')}</AppText> : null}
        {row.detail ? <AppText>{row.detail}</AppText> : null}
        {typeof row.quantityMilli === 'number' ? <AppText>{t('cloudHistoryStockQuantity', { quantity: row.quantityMilli / 1000 })}</AppText> : null}
        {typeof row.amount === 'number' && business ? <AppText>{(row.amount / 100).toFixed(2)} {business.currencyCode}</AppText> : null}
      </Card>)}
      {page.next ? <AppButton label={t('moreCloudHistory')} onPress={() => setAfter(page.next!)} /> : null}
      {after ? <AppButton variant="secondary" label={t('firstCloudHistoryPage')} onPress={() => setAfter('')} /> : null}
    </> : null}
    <AppButton variant="secondary" label={t('businessesTitle')} onPress={() => router.replace('/businesses')} />
  </AccountFrame>;
}
