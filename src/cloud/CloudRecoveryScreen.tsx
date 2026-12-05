import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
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
  const params = useLocalSearchParams();
  const isCallback = ['code', 'error', 'error_description', 'access_token', 'token_hash', '#'].some((key) => params[key] !== undefined);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [step, setStep] = useState<'ready' | 'waiting' | 'review' | 'done'>('ready');
  const [emailRequested, setEmailRequested] = useState(false);
  const running = useRef(false);
  const sendLocked = useRef(false);
  const revision = useRef(0);
  const focused = useRef(false);
  const clearInputs = useCallback(() => { setCode(''); setPassword(''); setConfirmation(''); }, []);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    setBusy(running.current);
    setStep((current) => current === 'waiting' ? 'review' : current);
    return () => { focused.current = false; ++revision.current; cloudAuth.discardPasswordRecovery(); };
  }, []));
  useCloudSecretCleanup(useCallback(() => {
    clearInputs();
    ++revision.current;
    if (running.current && focused.current) {
      setStep('review');
      setMessage('Recovery was interrupted. An email or password change may already have been sent. Check your inbox or try signing in before starting over.');
    }
  }, [clearInputs]));
  const run = async (action: () => Promise<string>, onSuccess?: () => void) => {
    if (running.current) return;
    const current = ++revision.current;
    running.current = true; setBusy(true); setMessage('');
    try {
      const result = await action();
      if (focused.current && current === revision.current) { setMessage(result); onSuccess?.(); }
    } catch (error) {
      if (focused.current && current === revision.current) setMessage(error instanceof Error ? error.message : 'Recovery could not be confirmed. Check your inbox or try signing in before starting over.');
    } finally {
      running.current = false;
      if (focused.current) { clearInputs(); setBusy(false); }
    }
  };
  const send = () => {
    if (running.current || sendLocked.current || step !== 'ready') return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setMessage('Enter the email address you use for your cloud account.'); return; }
    sendLocked.current = true;
    setEmailRequested(true);
    setStep('review');
    void run(async () => {
      if (cloudRecoveryCallback) await cloudAuth.requestPKCEPasswordRecovery(email);
      else await cloudAuth.requestPasswordRecovery(email);
      return 'Email requested. If this address is eligible, a recovery email will arrive. Check your inbox and spam or junk folder. No second email has been requested.';
    }, () => setStep('waiting'));
  };
  const resetPassword = () => {
    if (running.current || step !== 'waiting') return;
    if (!code.trim()) { setMessage(cloudRecoveryCallback ? 'Paste the full address from the recovery tab first.' : 'Enter the six-digit code from your recovery email first.'); return; }
    if (password.length < 8) { setMessage('Choose a new cloud password with at least eight characters.'); return; }
    if (password !== confirmation) { setMessage('The passwords do not match. Enter the same new password in both fields.'); return; }
    setStep('review');
    void run(async () => {
      if (cloudRecoveryCallback) await cloudAuth.completePKCEPasswordRecovery(email, code, password);
      else await cloudAuth.completePasswordRecovery(email, code, password);
      const cleanup = cloudAuth.getRecoveryCleanupStatus() === 'unconfirmed'
        ? ' The temporary recovery session could not be confirmed closed by the server. This app has not kept its credentials.' : '';
      return `Your cloud password was updated. Go to Cloud account and sign in with your new password.${cleanup}`;
    }, () => setStep('done'));
  };
  const startOver = () => {
    if (running.current) return;
    ++revision.current; cloudAuth.discardPasswordRecovery(); clearInputs();
    sendLocked.current = false; setEmailRequested(false); setStep('ready');
    setMessage('Ready to start again. Starting over has not sent another email. Check the address, then choose Send recovery email only if you want another email.');
  };
  return <ScreenContainer header={<AppHeader title="Recover cloud password" />}>
    <Card tone="mint"><AppText variant="h2">Get back into your cloud account</AppText><AppText>Choose a new password for your optional cloud account. Your local app PIN stays the same.</AppText></Card>
    {isCallback ? <Card>
      <AppText variant="h2">Return to your original recovery tab</AppText>
      <AppText>This is the page opened by your email link. It does not change your password or sign you in automatically.</AppText>
      <AppText>1. Copy the full address from this browser tab’s address bar.</AppText>
      <AppText>2. Switch to the original TradeBase tab where you requested the email. Keep that tab open and do not refresh it.</AppText>
      <AppText>3. Paste the address into Recovery link address, then enter your new password there. Finish within five minutes of requesting the email.</AppText>
      <AppText variant="caption">If the link shows an error, or the original tab was closed or replaced, this recovery cannot finish here. Return to Cloud account to review your next step. Opening this page does not request another email.</AppText>
      <AppButton label="Go to Cloud account" variant="secondary" onPress={() => router.replace('/cloud/account')} />
    </Card> : !cloudConfig.enabled ? <AppText>{cloudConfig.reason}</AppText> : !cloudEmailCodesEnabled && !cloudRecoveryCallback ? <Card><AppText>Recovery email is not available in this build yet. Ask the person who manages your cloud account to finish setting up password recovery.</AppText></Card> : !status.optedIn ? <Card>
      <AppText>First, enable cloud account access for this session. This does not send a recovery email.</AppText>
      <AppButton label="Enable cloud account access" disabled={busy} onPress={() => void run(async () => { await cloudAuth.optIn(); return 'Cloud access enabled. Enter your email below to begin.'; })} />
    </Card> : <>
      <Card>
        <AppText variant="h2">1. Request your recovery email</AppText>
        <AppText>Use the email address you registered for your cloud account.</AppText>
        <AppTextInput label="Cloud account email" value={email} onChangeText={(value) => { setEmail(value); clearInputs(); setMessage(''); cloudAuth.discardPasswordRecovery(); }} autoCapitalize="none" autoComplete="email" keyboardType="email-address" editable={!busy && step === 'ready'} />
        {cloudRecoveryCallback ? <AppText variant="caption">Keep this original tab open. Open your inbox in another tab, and open the email’s recovery link in a new tab too. Do not refresh or replace this tab.</AppText> : null}
        <AppButton label={busy && step === 'review' ? 'Recovery in progress…' : emailRequested ? 'Recovery email already requested' : 'Send recovery email'} disabled={busy || emailRequested || step !== 'ready' || !email.trim()} onPress={send} />
      </Card>
      {message ? <Card><AppText accessibilityLiveRegion="polite">{message}</AppText></Card> : null}
      {step === 'waiting' ? <>
        <Card>
          <AppText variant="h2">2. Check your inbox</AppText>
          <AppText>Look for the recovery email sent to {email.trim()}. Check spam or junk if it is not in your inbox.</AppText>
          {cloudRecoveryCallback ? <>
            <AppText>Open the email’s recovery link in a new browser tab. When the TradeBase recovery page opens, copy its full address from the address bar. Switch back to this original tab and paste it below.</AppText>
            <AppText variant="caption">The address should start with {cloudRecoveryCallback}?code=. Use the final TradeBase page address, not the link inside the email. Finish within five minutes of requesting the email.</AppText>
          </> : <AppText>Copy the six-digit recovery code from the email and enter it below.</AppText>}
          <AppTextInput label={cloudRecoveryCallback ? 'Recovery link address' : 'Six-digit recovery code'} helper={cloudRecoveryCallback ? 'Paste the full address from the new TradeBase tab.' : 'Use the recovery code from your email.'} value={code} onChangeText={setCode} keyboardType={cloudRecoveryCallback ? 'url' : 'number-pad'} autoCapitalize="none" autoCorrect={false} autoComplete="off" secureTextEntry maxLength={cloudRecoveryCallback ? 2048 : 6} editable={!busy} />
        </Card>
        <Card>
          <AppText variant="h2">3. Choose a new password</AppText>
          <AppTextInput label="New cloud password" helper="Use at least eight characters." value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="off" editable={!busy} />
          <AppTextInput label="Confirm new cloud password" helper="Enter the same new password again." value={confirmation} onChangeText={setConfirmation} secureTextEntry autoCapitalize="none" autoComplete="off" editable={!busy} />
          <AppButton label="Save new cloud password" disabled={busy || !code || !password || !confirmation} onPress={resetPassword} />
        </Card>
      </> : null}
      {step === 'review' && !busy ? <Card><AppText variant="h2">Check before starting over</AppText><AppText>If you already requested an email, check your inbox first. If you tried saving a password, try signing in with that password. A failed or interrupted request may still have reached the server.</AppText></Card> : null}
      {step === 'done' || step === 'review' ? <AppButton label="Go to Cloud account" variant="secondary" disabled={busy} onPress={() => router.replace('/cloud/account')} /> : null}
      {step !== 'ready' && step !== 'done' ? <AppButton label="Start over (no email sent)" variant="secondary" disabled={busy} onPress={startOver} /> : null}
      {step !== 'done' ? <AppButton label="Cancel recovery" variant="ghost" onPress={() => { ++revision.current; cloudAuth.discardPasswordRecovery(); clearInputs(); setStep('review'); setMessage('Recovery cancelled. If a password change was already sent, it may still have completed. No additional email has been requested.'); }} /> : null}
      <AppText variant="caption">For privacy, the code, pasted address and passwords clear when you switch tabs, leave this screen or background the app. Your original tab keeps the pending email request while you check your inbox. Starting over clears that request; sending another email requires a separate button press.</AppText>
    </>}
    {!status.optedIn && message && !isCallback ? <AppText accessibilityLiveRegion="polite">{message}</AppText> : null}
  </ScreenContainer>;
}
