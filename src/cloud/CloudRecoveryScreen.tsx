import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { AppButton, AppHeader, AppText, AppTextInput, Card, ScreenContainer } from '@/components/ui';
import { cloudConfig } from './config';
import { cloudAuth, cloudEmailCodesEnabled } from './runtime';

export function useCloudSecretCleanup(clear: () => void) {
  useFocusEffect(useCallback(() => {
    const clearSecrets = () => { clear(); cloudAuth.cancelPasswordRecovery(); };
    const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') clearSecrets(); });
    const blurSubscription = Platform.OS === 'android' ? AppState.addEventListener('blur', clearSecrets) : null;
    const visibility = () => { if (document.visibilityState !== 'visible') clearSecrets(); };
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('blur', clearSecrets);
      document.addEventListener('visibilitychange', visibility);
    }
    return () => {
      clearSecrets(); subscription.remove(); blurSubscription?.remove();
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.removeEventListener('blur', clearSecrets);
        document.removeEventListener('visibilitychange', visibility);
      }
    };
  }, [clear]));
}

export function CloudRecoveryScreen() {
  const status = useSyncExternalStore(cloudAuth.subscribe, cloudAuth.getStatus, cloudAuth.getStatus);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const running = useRef(false);
  useCloudSecretCleanup(useCallback(() => { setCode(''); setPassword(''); setConfirmation(''); }, []));
  const run = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true; setBusy(true); setMessage('');
    try { await action(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Cloud recovery could not be completed.'); }
    finally { setCode(''); setPassword(''); setConfirmation(''); running.current = false; setBusy(false); }
  };
  return <ScreenContainer header={<AppHeader title="Recover cloud password" />}>
    <Card><AppText>Recovery applies only to your optional cloud account. It does not unlock your local app PIN.</AppText></Card>
    {!cloudConfig.enabled ? <AppText>{cloudConfig.reason}</AppText> : !cloudEmailCodesEnabled ? <Card><AppText>Password recovery by email code is not available in this build. Contact your cloud administrator to enable email-code templates.</AppText></Card> : !status.optedIn ? <AppButton label="Enable cloud account access" disabled={busy} onPress={() => run(() => cloudAuth.optIn())} /> : <>
      <AppTextInput label="Cloud email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" editable={!busy} />
      <AppButton label="Send recovery code" disabled={busy} onPress={() => run(async () => {
        await cloudAuth.requestPasswordRecovery(email);
        setMessage('If this email is eligible, a recovery email will arrive. Enter its code below.');
      })} />
      <AppTextInput label="Six-digit recovery code" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="off" secureTextEntry maxLength={6} editable={!busy} />
      <AppTextInput label="New cloud password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="off" editable={!busy} />
      <AppTextInput label="Confirm new password" value={confirmation} onChangeText={setConfirmation} secureTextEntry autoCapitalize="none" autoComplete="off" editable={!busy} />
      <AppButton label="Reset cloud password" disabled={busy} onPress={() => run(async () => {
        if (password !== confirmation) throw new Error('New passwords must match.');
        await cloudAuth.completePasswordRecovery(email, code, password);
        setMessage('Cloud password updated. Return to Cloud account and sign in with the new password.');
      })} />
      <AppText variant="caption">Codes and passwords are cleared when you leave or background this screen. If verification fails or the code expires, request another code.</AppText>
    </>}
    {message ? <AppText accessibilityLiveRegion="polite">{message}</AppText> : null}
  </ScreenContainer>;
}
