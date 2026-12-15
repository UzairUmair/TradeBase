import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { Platform } from 'react-native';
import { AppButton, AppHeader, AppText, AppTextInput, Card, ScreenContainer } from '@/components/ui';
import { cloudApiOrigin, cloudConfig } from './config';
import { cloudAuth, cloudBusinessCreation, cloudEmailCodesEnabled } from './runtime';
import type { BusinessCreation } from './businessCreation';
import { useCloudSecretCleanup } from './CloudRecoveryScreen';

export function CloudAccountScreen() {
  const status = useSyncExternalStore(cloudAuth.subscribe, cloudAuth.getStatus, cloudAuth.getStatus);
  const userId = status.user?.id;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmationRequired, setConfirmationRequired] = useState(false);
  const [confirmationCode, setConfirmationCode] = useState('');
  const [resendBlocked, setResendBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [testName, setTestName] = useState('');
  const [testCurrency, setTestCurrency] = useState('PKR');
  const [businessOperation, setBusinessOperation] = useState<BusinessCreation | null>(null);
  const running = useRef(false);
  useCloudSecretCleanup(useCallback(() => { setPassword(''); setConfirmationCode(''); }, []));
  useEffect(() => {
    if (!resendBlocked) return;
    const timer = setTimeout(() => setResendBlocked(false), 60000);
    return () => clearTimeout(timer);
  }, [resendBlocked]);
  useFocusEffect(useCallback(() => {
    let active = true;
    setBusinessOperation(null); setTestName(''); setTestCurrency('PKR'); setMessage('');
    if (userId) void cloudBusinessCreation.load().then((saved) => {
      if (active && saved) { setBusinessOperation(saved); setTestName(saved.name); setTestCurrency(saved.currency); }
    }).catch((error: unknown) => { if (active) setMessage(error instanceof Error ? error.message : 'Saved operation could not be read.'); });
    return () => { active = false; };
  }, [userId]));
  const run = async (action: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true); setMessage('');
    try { await action(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Cloud action could not be completed.'); }
    finally { setPassword(''); setConfirmationCode(''); running.current = false; setBusy(false); }
  };
  const authenticate = (signup: boolean) => run(async () => {
    const result = await cloudAuth.authenticate(email, password, signup);
    setConfirmationRequired(result === 'confirmation-required');
    if (result === 'confirmation-required') setResendBlocked(true);
    setMessage(result === 'confirmation-required' ? (cloudEmailCodesEnabled ? 'If signup is eligible, check your email and enter its six-digit signup confirmation code below. No cloud session is active yet.' : 'Email confirmation is required. Email-code confirmation is not configured in this build. If your email is already confirmed, sign in above.') : 'Cloud account verified.');
  });
  return (
    <ScreenContainer header={<AppHeader title="Cloud account" />}>
      <Card tone="mint">
        <AppText variant="h2">Your local workspace stays local</AppText>
        <AppText>Cloud account access is optional. Signing in does not upload, sync, associate or migrate any business records.</AppText>
      </Card>
      {!cloudConfig.enabled ? <Card><AppText>{cloudConfig.reason}</AppText></Card> : <>
        <AppText variant="caption">{cloudApiOrigin(cloudConfig)}</AppText>
        <AppText>{status.optedIn ? (status.user ? `Verified cloud account: ${status.user.email ?? status.user.id}` : 'Cloud enabled for this session · Signed out or unverified') : 'Local mode · Cloud access is off'}</AppText>
        {!status.optedIn ? <AppButton label="Enable cloud account access" disabled={busy} onPress={() => run(() => cloudAuth.optIn())} /> : <>
          {!status.user ? <>
            <AppTextInput label="Cloud email" value={email} onChangeText={(value) => { setEmail(value); setConfirmationCode(''); }} autoCapitalize="none" autoComplete="email" keyboardType="email-address" editable={!busy} />
            <AppTextInput label="Cloud password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="current-password" editable={!busy} />
            <AppButton label="Sign in to cloud" disabled={busy} onPress={() => authenticate(false)} />
            <AppButton label="Create cloud account" variant="secondary" disabled={busy} onPress={() => authenticate(true)} />
            {!cloudEmailCodesEnabled ? <Card><AppText>Email-code confirmation is not available in this build. Ask your cloud administrator to enable email-code templates. If your email is already confirmed, sign in above.</AppText></Card> : !confirmationRequired ? <AppButton label="Confirm signup email with code" variant="secondary" disabled={busy} onPress={() => { setConfirmationRequired(true); setPassword(''); }} /> : <Card>
              <AppText variant="h2">Confirm your cloud email</AppText>
              <AppText>Enter the six-digit signup code sent to the cloud email above. If a link has expired, request a new code here.</AppText>
              <AppTextInput label="Six-digit signup confirmation code" value={confirmationCode} onChangeText={setConfirmationCode} keyboardType="number-pad" autoComplete="off" secureTextEntry maxLength={6} editable={!busy} />
              <AppButton label="Confirm cloud email" disabled={busy || !/^\d{6}$/.test(confirmationCode)} onPress={() => run(async () => {
                await cloudAuth.confirmSignup(email, confirmationCode);
                setConfirmationRequired(false);
                setMessage('Cloud email confirmed and account verified.');
              })} />
              <AppButton label={resendBlocked ? 'Wait before requesting another signup code' : 'Resend signup confirmation code'} variant="secondary" disabled={busy || resendBlocked || !email.trim()} onPress={() => run(async () => {
                setResendBlocked(true);
                await cloudAuth.requestSignupConfirmation(email);
                setMessage('If signup is eligible, a new confirmation email will arrive. Enter its six-digit code here.');
              })} />
              <AppText variant="caption">Resend is manual and limited to once per minute on this screen. Expired or already used codes require a new code.</AppText>
            </Card>}
            <AppButton label="Restore saved cloud session" variant="secondary" disabled={busy} onPress={() => run(() => cloudAuth.restore())} />
            <AppButton label="Forgot cloud password" variant="secondary" disabled={busy} onPress={() => router.push('./recovery')} />
            {cloudEmailCodesEnabled ? <AppText variant="caption">Confirm signup with the code in your email. For password recovery, enter the recovery email code on the recovery screen.</AppText> : null}
          </> : <>
            <AppButton label="Verify account with server" variant="secondary" disabled={busy} onPress={() => run(() => cloudAuth.getUser())} />
            <AppButton label="Refresh cloud session" variant="secondary" disabled={busy} onPress={() => run(() => cloudAuth.refresh())} />
            <Card>
              <AppText variant="h2">Create a separate test business</AppText>
              <AppText>Use synthetic details only. This creates a new cloud business, with no connection to your local workspace.</AppText>
              <AppTextInput label="Synthetic cloud business name" value={testName} onChangeText={setTestName} editable={!busy && businessOperation?.status !== 'pending'} maxLength={200} />
              <AppTextInput label="Test currency code" value={testCurrency} onChangeText={setTestCurrency} autoCapitalize="characters" maxLength={3} editable={!busy && businessOperation?.status !== 'pending'} />
              <AppButton label={businessOperation?.status === 'pending' ? 'Retry saved business creation' : businessOperation?.status === 'confirmed' ? 'Show saved business result' : 'Create synthetic business in cloud'} variant="secondary" disabled={busy || !testName.trim()} onPress={() => run(async () => {
                try {
                  const result = await cloudBusinessCreation.create(testName, testCurrency);
                  setBusinessOperation(result);
                  setMessage(`Separate cloud test business confirmed: ${result.businessId}. Local records remain on this device.`);
                } finally {
                  const saved = await cloudBusinessCreation.load();
                  setBusinessOperation(saved);
                  if (saved) { setTestName(saved.name); setTestCurrency(saved.currency); }
                }
              })} />
              {businessOperation ? <AppText>Saved operation: {businessOperation.status}{businessOperation.businessId ? ` · Business ${businessOperation.businessId}` : ' · Retry the saved details to resolve an uncertain response.'}</AppText> : null}
              {businessOperation?.status === 'confirmed' ? <AppButton label="Start a new synthetic business operation" variant="secondary" disabled={busy || !testName.trim()} onPress={() => run(async () => {
                try { const result = await cloudBusinessCreation.create(testName, testCurrency, true); setBusinessOperation(result); setMessage(`New cloud business confirmed: ${result.businessId}`); }
                finally { const saved = await cloudBusinessCreation.load(); setBusinessOperation(saved); if (saved) { setTestName(saved.name); setTestCurrency(saved.currency); } }
              })} /> : null}
              <AppText variant="caption">The operation and its details are saved on this device before sending. Retries after navigation or restart reuse its ID. Resolve pending creation before starting another.</AppText>
            </Card>
          </>}
          <AppButton label="Sign out of cloud" variant="secondary" disabled={busy} onPress={() => run(() => cloudAuth.signOut())} />
          <AppButton label="Turn off cloud access" variant="secondary" disabled={busy} onPress={() => run(() => cloudAuth.optOut())} />
        </>}
      </>}
      <AppText variant="caption">{Platform.OS === 'web' ? 'Web credentials stay in this tab’s memory and are lost on reload.' : 'Only the refresh credential is saved in device secure storage. Restore is manual.'}</AppText>
      {message ? <AppText accessibilityLiveRegion="polite">{message}</AppText> : null}
    </ScreenContainer>
  );
}
