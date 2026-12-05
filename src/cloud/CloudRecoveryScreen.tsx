import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { AppButton, AppHeader, AppText, AppTextInput, Card, ScreenContainer } from '@/components/ui';
import { cloudConfig } from './config';
import { cloudAuth, cloudEmailCodesEnabled, cloudRecoveryCallback } from './runtime';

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
  useFocusEffect(useCallback(() => () => cloudAuth.discardPasswordRecovery(), []));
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
    {!cloudConfig.enabled ? <AppText>{cloudConfig.reason}</AppText> : !cloudEmailCodesEnabled && !cloudRecoveryCallback ? <Card><AppText>Password recovery is not configured in this build. Your cloud administrator must configure a recovery callback address or email-code templates.</AppText></Card> : !status.optedIn ? <AppButton label="Enable cloud account access" disabled={busy} onPress={() => run(() => cloudAuth.optIn())} /> : <>
      <AppTextInput label="Cloud email" value={email} onChangeText={(value) => { setEmail(value); setCode(''); cloudAuth.discardPasswordRecovery(); }} autoCapitalize="none" autoComplete="email" keyboardType="email-address" editable={!busy} />
      {cloudRecoveryCallback ? <Card><AppText>Keep this screen open. Open the recovery email link in a separate browser tab, then copy its final app address back here within five minutes. Returning to this screen does not sign you in.</AppText></Card> : null}
      <AppButton label={cloudRecoveryCallback ? 'Send recovery link' : 'Send recovery code'} disabled={busy} onPress={() => run(async () => {
        if (cloudRecoveryCallback) await cloudAuth.requestPKCEPasswordRecovery(email);
        else await cloudAuth.requestPasswordRecovery(email);
        setMessage(cloudRecoveryCallback ? 'If this email is eligible, a recovery email will arrive. Open its link separately and return the final app address to this screen.' : 'If this email is eligible, a recovery email will arrive. Enter its code below.');
      })} />
      <AppTextInput label={cloudRecoveryCallback ? 'Final recovery callback URL' : 'Six-digit recovery code'} value={code} onChangeText={setCode} keyboardType={cloudRecoveryCallback ? 'url' : 'number-pad'} autoCapitalize="none" autoCorrect={false} autoComplete="off" secureTextEntry maxLength={cloudRecoveryCallback ? 2048 : 6} editable={!busy} />
      <AppTextInput label="New cloud password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="off" editable={!busy} />
      <AppTextInput label="Confirm new password" value={confirmation} onChangeText={setConfirmation} secureTextEntry autoCapitalize="none" autoComplete="off" editable={!busy} />
      <AppButton label="Reset cloud password" disabled={busy} onPress={() => run(async () => {
        if (password !== confirmation) throw new Error('New passwords must match.');
        if (cloudRecoveryCallback) await cloudAuth.completePKCEPasswordRecovery(email, code, password);
        else await cloudAuth.completePasswordRecovery(email, code, password);
        setMessage('Cloud password updated. Return to Cloud account and sign in with the new password.');
      })} />
      <AppButton label="Cancel recovery" variant="secondary" onPress={() => { cloudAuth.discardPasswordRecovery(); setCode(''); setPassword(''); setConfirmation(''); setMessage('Recovery cancelled. Request a new email to start again.'); }} />
      <AppText variant="caption">Codes, callback input and passwords clear when you leave or background this screen. Request a new email after an expired link, failed exchange or uncertain password update. Sending another link replaces the previous request.</AppText>
    </>}
    {message ? <AppText accessibilityLiveRegion="polite">{message}</AppText> : null}
  </ScreenContainer>;
}
