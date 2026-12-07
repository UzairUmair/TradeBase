import { useState } from 'react';
import { router } from 'expo-router';

import { AppButton, AppText, Card } from '@/components/ui';
import { useData } from '@/hooks/useData';
import { useExperienceStore } from '@/stores/experienceStore';
import { spacing } from '@/theme';

import { useFoundationTranslation } from './foundation';

export function GettingStartedChecklist() {
  const { t } = useFoundationTranslation();
  const db = useData();
  const hintKey = `setup:${db.business.id}`;
  const dismissedHints = useExperienceStore(state => state.dismissedHints);
  const dismissHint = useExperienceStore(state => state.dismissHint);
  const [dismissing, setDismissing] = useState(false);
  const [error, setError] = useState(false);
  const hasCatalog = db.products.length > 0 || db.services.length > 0;
  const hasBill = db.invoices.length > 0;
  if (dismissedHints.includes(hintKey) || (hasCatalog && hasBill)) return null;

  return <Card tone="mint" style={{ gap: spacing.md }}>
    <AppText variant="h3" accessibilityRole="header">{t('checklist')}</AppText>
    <AppText color="textSecondary">{t('checklistHelp')}</AppText>
    {!hasCatalog && <AppButton variant="secondary" label={t('addProduct')} onPress={() => router.push('/products/new')} />}
    {!hasBill && <AppButton variant="secondary" label={t('createBill')} onPress={() => router.push('/invoices/new')} />}
    {!db.customers.length && <AppButton variant="ghost" label={t('addCustomer')} onPress={() => router.push('/customers/new')} />}
    {error && <AppText color="danger" accessibilityRole="alert">{t('dismissError')}</AppText>}
    <AppButton variant="ghost" label={t('dismiss')} loading={dismissing} onPress={() => {
      setDismissing(true); setError(false);
      void dismissHint(hintKey).catch(() => setError(true)).finally(() => setDismissing(false));
    }} />
  </Card>;
}
