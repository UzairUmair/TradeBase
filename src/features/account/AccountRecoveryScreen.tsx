import { useCallback, useRef, useState } from 'react';
import { Mail } from 'lucide-react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { AppButton, AppText, AppTextInput } from '@/components/ui';
import { cloudConfig } from '@/cloud/config';
import { cloudAuth, cloudEmailCodesEnabled, cloudRecoveryCallback, firebaseEnabled } from '@/cloud/runtime';
import { useCloudSecretCleanup } from '@/cloud/CloudRecoveryScreen';
import { AccountFrame } from './AccountFrame';
import { useAccountAction } from './useAccountAction';

export function AccountRecoveryScreen() {
  const { t } = useTranslation('account');
  const params = useLocalSearchParams();
  const callback = ['code', 'error', 'error_description', 'access_token', 'token_hash', '#'].some((key) => params[key] !== undefined);
  const [email, setEmail] = useState('');
  const [proof, setProof] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [visible, setVisible] = useState(false);
  const [step, setStep] = useState<'ready' | 'review' | 'waiting' | 'done'>('ready');
  const [notice, setNotice] = useState('');
  const sent = useRef(false);
  const revision = useRef(0);
  const { busy, error, setError, run } = useAccountAction();
  const clear = useCallback(() => { setProof(''); setPassword(''); setConfirm(''); setVisible(false); }, []);
  useCloudSecretCleanup(useCallback(() => { clear(); ++revision.current; }, [clear]));
  const available = cloudConfig.enabled && (firebaseEnabled || cloudEmailCodesEnabled || !!cloudRecoveryCallback);
  const send = () => {
    if (sent.current) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError(t('invalidEmail')); return; }
    sent.current = true; setStep('review');
    const current = ++revision.current;
    void run(async () => {
      if (!cloudAuth.getStatus().optedIn) await cloudAuth.optIn();
      if (!firebaseEnabled && cloudRecoveryCallback) await cloudAuth.requestPKCEPasswordRecovery(email.trim());
      else await cloudAuth.requestPasswordRecovery(email.trim());
      if (current === revision.current) { setStep('waiting'); setNotice(t('emailRequested')); }
    });
  };
  const save = () => {
    if (!proof.trim()) { setError(t('proofRequired')); return; }
    if (password.length < 8) { setError(t('invalidPassword')); return; }
    if (password !== confirm) { setError(t('passwordMismatch')); return; }
    const current = ++revision.current; setStep('review');
    void run(async () => {
      try {
        if (!firebaseEnabled && cloudRecoveryCallback) await cloudAuth.completePKCEPasswordRecovery(email.trim(), proof, password);
        else await cloudAuth.completePasswordRecovery(email.trim(), proof, password);
        if (current === revision.current) { setStep('done'); setNotice(t(cloudAuth.getRecoveryCleanupStatus() === 'unconfirmed' ? 'resetCleanupUnconfirmed' : 'resetDone')); }
      } finally { clear(); }
    });
  };
  return <AccountFrame illustration={step === 'waiting' ? 'mail' : 'lock'} title={t('recoveryTitle')} subtitle={t('recoverySubtitle')}>
    {callback ? <><AppText>{t('callbackInstructions')}</AppText><AppButton label={t('backToLogin')} onPress={() => router.replace('/(auth)/sign-in')} /></> : !available ? <AppText accessibilityRole="alert">{t('recoveryUnavailable')}</AppText> : <>
      {step !== 'done' ? <AppTextInput compactLabel icon={Mail} label={t('email')} value={email} onChangeText={setEmail} autoComplete="email" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} editable={!busy && step === 'ready'} /> : null}
      {step === 'ready' ? <>{!firebaseEnabled && <AppText>{t(cloudRecoveryCallback ? 'recoveryLinkInstructions' : 'recoveryCodeInstructions')}</AppText>}<AppButton label={t('sendRecovery')} loading={busy} disabled={busy} onPress={send} /></> : null}
      {step === 'waiting' && firebaseEnabled ? <AppText>{t('firebaseRecoveryInstructions')}</AppText> : null}
      {step === 'waiting' && !firebaseEnabled ? <>
        <AppText>{t(firebaseEnabled ? 'firebaseRecoveryInstructions' : cloudRecoveryCallback ? 'pasteInstructions' : 'recoveryCodeInstructions')}</AppText>
        <AppTextInput label={t(firebaseEnabled || cloudRecoveryCallback ? 'recoveryLink' : 'verificationCode')} value={proof} onChangeText={setProof} keyboardType={firebaseEnabled || cloudRecoveryCallback ? 'url' : 'number-pad'} secureTextEntry autoComplete="off" autoCapitalize="none" autoCorrect={false} maxLength={firebaseEnabled || cloudRecoveryCallback ? 2048 : 6} editable={!busy} />
        <AppTextInput label={t('newPassword')} value={password} onChangeText={setPassword} secureTextEntry={!visible} autoComplete="new-password" autoCapitalize="none" autoCorrect={false} editable={!busy} helper={t('passwordHint')} />
        <AppTextInput label={t('confirmPassword')} value={confirm} onChangeText={setConfirm} secureTextEntry={!visible} autoComplete="new-password" autoCapitalize="none" autoCorrect={false} editable={!busy} />
        <AppButton variant="ghost" label={t(visible ? 'hidePassword' : 'showPassword')} onPress={() => setVisible(!visible)} />
        <AppButton label={t('savePassword')} loading={busy} disabled={busy} onPress={save} />
      </> : null}
      {step === 'review' ? <AppText>{t('recoveryReview')}</AppText> : null}
      {error ? <AppText color="danger" accessibilityRole="alert">{error}</AppText> : null}
      {notice ? <AppText accessibilityLiveRegion="polite">{notice}</AppText> : null}
      {(step === 'review' || step === 'waiting') && !busy ? <AppButton variant="secondary" label={t('startOver')} onPress={() => { ++revision.current; cloudAuth.discardPasswordRecovery(); clear(); sent.current = false; setStep('ready'); setNotice(''); }} /> : null}
      <AppButton variant="ghost" label={t('backToLogin')} disabled={busy} onPress={() => { cloudAuth.discardPasswordRecovery(); clear(); router.replace('/(auth)/sign-in'); }} />
      {!firebaseEnabled ? <AppText variant="caption" color="textMuted">{t('secretCleanup')}</AppText> : null}
    </>}
  </AccountFrame>;
}
