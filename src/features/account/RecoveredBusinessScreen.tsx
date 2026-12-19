import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { LoadingState, AppButton, AppText, Card } from '@/components/ui';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { readRecoveredBusiness, readRecoveredInvoice, recoverCloudBusiness, recoveredSections, type RecoveredSection } from '@/sync/recoveredBusiness';
import { AccountFrame } from './AccountFrame';
import { InvoiceExportPanel } from '@/components/documents/InvoiceExportPanel';
import { defaultInvoiceTemplate, type InvoicePrintModel } from '@/services/invoicePresentation';
import { useAppStore } from '@/stores/appStore';
import { formatDate } from '@/utils/format';
import { useInvoiceTemplateChoice } from '@/hooks/useInvoiceTemplateChoice';
import { openBusiness } from '@/services/accountCoordinator';
import { useAccountAction } from './useAccountAction';

type Page = NonNullable<Awaited<ReturnType<typeof readRecoveredBusiness>>>;

export function RecoveredBusinessScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation('account');
  const membership = useAccountSessionStore(s => s.businesses.find(row => row.id === id && !row.archivedAt));
  const business = membership?.localAvailable ? undefined : membership;
  const { busy: opening, error: openError, run } = useAccountAction();
  const { choice: templateChoice } = useInvoiceTemplateChoice(business?.id);
  const userId = useAccountSessionStore(s => s.user?.id);
  const online = useAccountSessionStore(s => s.online);
  const language = useAppStore(state => state.language);
  const dateFormat = useAppStore(state => state.dateFormat);
  const [invoiceId, setInvoiceId] = useState<string>();
  const [invoice, setInvoice] = useState<{ key: string; model?: InvoicePrintModel }>();
  const [attempt, setAttempt] = useState(0);
  const invoiceKey = JSON.stringify([userId, business?.id, invoiceId, language, dateFormat, attempt]);
  useEffect(() => {
    if (!business?.id || !invoiceId || !userId) return;
    let current = true;
    void readRecoveredInvoice(business.id, invoiceId, language, iso => formatDate(iso, dateFormat))
      .then(model => { if (current) setInvoice({ key: invoiceKey, model }); })
      .catch(() => { if (current) setInvoice({ key: invoiceKey }); });
    return () => { current = false; };
  }, [business?.id, invoiceId, userId, language, dateFormat, invoiceKey]);
  const [section, setSection] = useState<RecoveredSection>('customers');
  const [after, setAfter] = useState('');
  const [refreshing,setRefreshing] = useState(false);
  const [refreshFailed,setRefreshFailed] = useState(false);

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

  if (membership?.localAvailable && userId) return <AccountFrame title={membership.name} subtitle={t('availableLocally')}>
    <AppButton label={t('openBusiness')} loading={opening} onPress={() => void run(async () => {
      await openBusiness(membership.id);
      router.replace('/(tabs)');
    }, 'open:' + membership.id)} />
    {openError ? <AppText accessibilityRole="alert" color="danger">{openError}</AppText> : null}
    <AppButton variant="secondary" label={t('businessesTitle')} disabled={opening} onPress={() => router.replace('/businesses')} />
  </AccountFrame>;

  if (business && userId && invoiceId) return <AccountFrame title={(invoice?.key === invoiceKey ? invoice.model?.number : undefined) ?? t('cloudHistory')} subtitle={t('cloudHistoryReadOnly')}>
    <AppButton variant="secondary" label={t('common:actions.back')} onPress={() => setInvoiceId(undefined)} />
    {invoice?.key !== invoiceKey ? <LoadingState compact label={t('common:states.invoice')} />
      : invoice.model ? <InvoiceExportPanel key={invoiceKey} model={invoice.model} initial={{ businessDefault: templateChoice?.businessDefault ?? defaultInvoiceTemplate, override: null }} />
        : <AppText accessibilityRole="alert">{t('cloudHistoryUnavailable')}</AppText>}
  </AccountFrame>;

  return <AccountFrame title={business?.name ?? t('cloudHistory')} subtitle={t('cloudHistoryReadOnly')}>
    {!business || !userId || failed ? <AppText accessibilityRole="alert">{t('cloudHistoryUnavailable')}</AppText> : null}
    {business && userId && !failed && !page ? <LoadingState compact label={t('restoringCloudHistory')} /> : null}
    {failed && online ? <AppButton label={t('retry')} onPress={() => setAttempt(attempt + 1)} /> : null}
    {page ? <>
      {online && <AppButton variant="secondary" label={t('refreshHistory')} loading={refreshing} onPress={async () => {
        if (refreshing || !business) return;
        setRefreshing(true); setRefreshFailed(false);
        try {
          await recoverCloudBusiness(business.id,true);
          setAfter(''); setAttempt(n=>n+1);
        } catch { setRefreshFailed(true); }
        finally { setRefreshing(false); }
      }} />}
      {refreshFailed && <AppText accessibilityRole="alert" color="warning">{t('refreshFailedHistory')}</AppText>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {recoveredSections.map(tab => <AppButton key={tab} label={t(`cloudHistorySections.${tab}`)}
          variant={section === tab ? 'primary' : 'secondary'} onPress={() => { setSection(tab); setAfter(''); }} />)}
      </View>
      {!page.rows.length ? <AppText>{t('cloudHistoryEmpty')}</AppText> : null}
      {page.rows.map(row => <Card key={row.id}>
        <AppText variant="bodyMedium">{row.label}</AppText>
        {section === 'financial_documents' && <AppButton variant="secondary" disabled={refreshing} label={t('previewInvoice')} onPress={() => setInvoiceId(row.id)} />}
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
