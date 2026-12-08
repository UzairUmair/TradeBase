import { useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { AppButton, AppText } from '@/components/ui';
import { completeGoogleBrowserSession, firebaseEnabled } from '@/cloud/runtime';
import { AccountFrame } from './AccountFrame';

/** Deliver the one-time code to the original runtime, including under COOP. */
export function GoogleCallbackScreen() {
  const { t } = useTranslation('account');
  const [failed, setFailed] = useState(false);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let active = true;
    let cleanup: (() => void) | undefined;
    void Promise.resolve().then(async () => {
      if (!active) return;
      // Firebase's SDK completes in its hosted handler. Old app callback links
      // must never clear a valid restored session or consume a custom transaction.
      if (firebaseEnabled) setFailed(true);
      else cleanup = completeGoogleBrowserSession(success => { if (active) setFailed(!success); });
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; cleanup?.(); };
  }, []);
  return <AccountFrame title={t('googleCallbackTitle')} subtitle={t('googleCallbackSubtitle')}>
    <AppText accessibilityLiveRegion="polite">{t(failed ? 'googleCallbackFailed' : 'googleCallbackInstructions')}</AppText>
    <AppButton label={t('backToLogin')} variant="secondary" onPress={() => router.replace('/(auth)/sign-in')} />
  </AccountFrame>;
}
