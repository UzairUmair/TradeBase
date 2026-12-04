import { useRef, useState, useSyncExternalStore } from 'react';
import { randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';
import { AppButton, AppHeader, AppText, AppTextInput, Card, ScreenContainer } from '@/components/ui';
import { cloudConfig } from './config';
import { cloudAuth } from './runtime';

export function CloudAccountScreen() {
  const status = useSyncExternalStore(cloudAuth.subscribe, cloudAuth.getStatus, cloudAuth.getStatus);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [testName, setTestName] = useState('');
  const [testCurrency, setTestCurrency] = useState('PKR');
  const businessOperation = useRef<{ name: string; currency: string; operation: string; userId: string } | null>(null);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true); setMessage('');
    try { await action(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Cloud action could not be completed.'); }
    finally { setPassword(''); setBusy(false); }
  };
  const authenticate = (signup: boolean) => run(async () => {
    const result = await cloudAuth.authenticate(email, password, signup);
    setMessage(result === 'confirmation-required' ? 'If signup is eligible, check your email to confirm your address, then return and sign in. No cloud session is active.' : 'Cloud account verified.');
  });
  return (
    <ScreenContainer header={<AppHeader title="Cloud account" />}>
      <Card tone="mint">
        <AppText variant="h2">Your local workspace stays local</AppText>
        <AppText>Cloud account access is optional. Signing in does not upload, sync, associate or migrate any business records.</AppText>
      </Card>
      {!cloudConfig.enabled ? <Card><AppText>{cloudConfig.reason}</AppText></Card> : <>
        <AppText variant="caption">{cloudConfig.url}</AppText>
        <AppText>{status.optedIn ? (status.user ? `Verified cloud account: ${status.user.email ?? status.user.id}` : 'Cloud enabled for this session · Signed out or unverified') : 'Local mode · Cloud access is off'}</AppText>
        {!status.optedIn ? <AppButton label="Enable cloud account access" disabled={busy} onPress={() => run(() => cloudAuth.optIn())} /> : <>
          {!status.user ? <>
            <AppTextInput label="Cloud email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" editable={!busy} />
            <AppTextInput label="Cloud password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="current-password" editable={!busy} />
            <AppButton label="Sign in to cloud" disabled={busy} onPress={() => authenticate(false)} />
            <AppButton label="Create cloud account" variant="secondary" disabled={busy} onPress={() => authenticate(true)} />
            <AppButton label="Restore saved cloud session" variant="secondary" disabled={busy} onPress={() => run(() => cloudAuth.restore())} />
            <AppText variant="caption">Email confirmation follows the configured cloud Auth policy. Confirm in your browser, then sign in here with your password. Email link sign-in and password recovery are not supported in this screen.</AppText>
          </> : <>
            <AppButton label="Verify account with server" variant="secondary" disabled={busy} onPress={() => run(() => cloudAuth.getUser())} />
            <AppButton label="Refresh cloud session" variant="secondary" disabled={busy} onPress={() => run(() => cloudAuth.refresh())} />
            <Card>
              <AppText variant="h2">Create a separate test business</AppText>
              <AppText>Use synthetic details only. This creates a new cloud business, with no connection to your local workspace.</AppText>
              <AppTextInput label="Synthetic cloud business name" value={testName} onChangeText={setTestName} editable={!busy} maxLength={200} />
              <AppTextInput label="Test currency code" value={testCurrency} onChangeText={setTestCurrency} autoCapitalize="characters" maxLength={3} editable={!busy} />
              <AppButton label="Create synthetic business in cloud" variant="secondary" disabled={busy || !testName.trim()} onPress={() => run(async () => {
                const name = testName.trim();
                const currency = testCurrency.trim().toUpperCase();
                const userId = status.user!.id;
                const previous = businessOperation.current;
                if (!previous || previous.name !== name || previous.currency !== currency || previous.userId !== userId) businessOperation.current = { name, currency, userId, operation: randomUUID() };
                const id = await cloudAuth.createSyntheticBusiness(name, currency, businessOperation.current!.operation);
                setMessage(`Separate cloud test business created: ${id}. Local records remain on this device.`);
              })} />
              <AppText variant="caption">Retrying the same details in this screen uses the same operation ID to avoid duplicate creation. Nothing is created until you press the button.</AppText>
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
