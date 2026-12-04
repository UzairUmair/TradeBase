import { useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { AppButton, AppText, AppTextInput } from '@/components/ui';
import { loadSecurityConfig, unlockWithBiometrics, unlockWithPin } from '@/services/securityService';
import { useSecurityStore } from '@/stores/securityStore';
import { colors } from '@/theme';

/** Mounted above navigation so deep links and Back cannot bypass the lock. */
export function AppLockBoundary({ children }: { children: React.ReactNode }) {
  const { config, status } = useSecurityStore();
  const [error, setError] = useState(''); const [attempt, setAttempt] = useState(0);
  const [pin, setPin] = useState(''); const [busy, setBusy] = useState(false);
  const [covered, setCovered] = useState(AppState.currentState !== 'active' && AppState.currentState !== null);
  const lastInteraction = useRef(0); const backgroundAt = useRef<number | null>(null);
  const submitting = useRef(false);
  const [hasUnlocked, setHasUnlocked] = useState(false);
  useEffect(() => {
    let active = true;
    loadSecurityConfig().then(value => { if (active) { if (!value) setHasUnlocked(true); useSecurityStore.setState({ config: value, status: value ? 'locked' : 'unlocked' }); } })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Local lock could not be opened.'); });
    return () => { active = false; };
  }, [attempt]);
  useEffect(() => {
    return useSecurityStore.subscribe((state, previous) => {
      if (state.status !== 'unlocked' && state.status !== previous.status) setPin('');
    });
  }, []);
  useEffect(() => {
    lastInteraction.current = Date.now();
    const listener = AppState.addEventListener('change', state => {
      if (state !== 'active') { setPin(''); backgroundAt.current ??= Date.now(); setCovered(true); }
      else {
        if (config && backgroundAt.current !== null && Date.now() - backgroundAt.current >= config.autoLockMinutes * 60000) useSecurityStore.setState({ status: 'locked' });
        backgroundAt.current = null; setCovered(false);
      }
    });
    const timer = setInterval(() => {
      if (config && useSecurityStore.getState().status === 'unlocked' && Date.now() - lastInteraction.current >= config.autoLockMinutes * 60000) useSecurityStore.setState({ status: 'locked' });
    }, 1000);
    return () => { listener.remove(); clearInterval(timer); };
  }, [config]);
  const unlock = async (biometric: boolean) => {
    if (submitting.current) return; submitting.current = true; setBusy(true); setError('');
    try {
      if (biometric) await unlockWithBiometrics(); else await unlockWithPin(pin);
      setPin(''); setHasUnlocked(true); lastInteraction.current = Date.now(); useSecurityStore.setState({ status: 'unlocked' });
    } catch (cause) { setPin(''); setError(cause instanceof Error ? cause.message : 'Unlock failed.'); }
    finally { submitting.current = false; setBusy(false); }
  };
  const hidden = status !== 'unlocked' || !!(covered && config);
  return <View style={{ flex: 1 }} onTouchStart={() => { lastInteraction.current = Date.now(); }}>
    {hasUnlocked && <View style={{ flex: 1, display: hidden ? 'none' : 'flex' }} accessibilityElementsHidden={hidden} importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}>{children}</View>}
    {hidden && <View style={{ flex: 1, backgroundColor: colors.background, padding: 32, justifyContent: 'center', gap: 16 }}>
    <AppText variant="h2">{status === 'loading' ? 'Opening local lock…' : 'TradeBase is locked'}</AppText>
    {status === 'locked' && <>
      <AppTextInput label="Six-digit PIN" value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry maxLength={6}/>
      <AppButton label="Unlock" loading={busy} onPress={() => unlock(false)}/>
      {config?.biometricEnabled && <AppButton label="Unlock with biometrics" variant="secondary" loading={busy} onPress={() => unlock(true)}/>}
    </>}
    {!!error && <AppText color="danger">{error}</AppText>}
    {status === 'loading' && !!error && <AppButton label="Retry local lock" onPress={() => { setError(''); setAttempt(value => value + 1); }}/>}
    </View>}
  </View>;
}
