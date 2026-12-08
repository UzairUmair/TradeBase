import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { AppButton, AppText, AppTextInput } from '@/components/ui';
import { cloudAuth, cloudEmailCodesEnabled, firebaseEnabled } from '@/cloud/runtime';
import { useCloudSecretCleanup } from '@/cloud/CloudRecoveryScreen';
import { revalidateAccount } from '@/services/accountCoordinator';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { AccountFrame } from './AccountFrame';
import { useAccountAction } from './useAccountAction';

export function maskAccountEmail(email: string) {
  const [local, domain] = email.split('@');
  return domain ? `${local.slice(0, 1)}•••@${domain}` : '';
}
export function VerifyEmailScreen() {
  const { t } = useTranslation('account');
  const params = useLocalSearchParams<{ email?: string }>();
  const user = useAccountSessionStore((s) => s.user);
  const pendingEmail = useAccountSessionStore((s) => s.pendingEmail);
  const [email, setEmail] = useState(typeof params.email === 'string' ? params.email : pendingEmail || user?.email || '');
  const [code, setCode] = useState('');
  const [notice, setNotice] = useState('');
  const { busy, error, setError, run } = useAccountAction();
  useCloudSecretCleanup(useCallback(() => setCode(''), []));
  const checking = useRef(false);
  useEffect(() => {
    if (!firebaseEnabled) return;
    let active = true;
    const check = async () => {
      if (checking.current) return;
      checking.current = true;
      try { await cloudAuth.checkEmailConfirmation(); if (active) { await revalidateAccount(); router.replace('/businesses'); } }
      catch { /* Pending verification is expected; explicit Check remains available. */ }
      finally { checking.current = false; }
    };
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void check(); });
    const timer = setInterval(() => { void check(); }, 10000);
    return () => { active = false; clearInterval(timer); subscription.remove(); };
  }, []);
  const validEmail = () => {
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return true;
    setError(t('invalidEmail')); return false;
  };
  return <AccountFrame title={t('verifyTitle')} subtitle={t('verifySubtitle', { email: maskAccountEmail(email) })}>
    <AppTextInput label={t('email')} value={email} onChangeText={setEmail} autoComplete="email" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} editable={!busy} />
    {cloudEmailCodesEnabled ? <><AppTextInput label={t('verificationCode')} value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" secureTextEntry maxLength={6} editable={!busy} />
      <AppButton label={t('verify')} loading={busy} disabled={busy || !/^\d{6}$/.test(code)} onPress={() => { if (validEmail()) void run(async () => { await cloudAuth.confirmSignup(email.trim(), code); setCode(''); await revalidateAccount(); router.replace('/businesses'); }); }} /></> : <AppText>{t('verifyLinkHint')}</AppText>}
    <AppButton label={t('resend')} variant="secondary" disabled={busy} onPress={() => { if (validEmail()) void run(async () => { await cloudAuth.requestSignupConfirmation(email.trim()); setNotice(t('emailRequested')); }); }} />
    <AppButton label={t('checkConfirmation')} variant="ghost" disabled={busy} onPress={() => void run(async () => { if (firebaseEnabled) await cloudAuth.checkEmailConfirmation(); await revalidateAccount(); router.replace('/businesses'); })} />
    {error ? <AppText color="danger" accessibilityRole="alert">{error}</AppText> : null}
    {notice ? <AppText accessibilityLiveRegion="polite">{notice}</AppText> : null}
    <AppButton label={t('backToLogin')} variant="ghost" disabled={busy} onPress={() => router.replace('/(auth)/sign-in')} />
  </AccountFrame>;
}
