import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { AppButton, AppText, AppTextInput } from '@/components/ui';
import { configureLocalLock, disableLocalLock, LOCAL_LOCK_SUPPORTED } from '@/services/securityService';
import { useSecurityStore } from '@/stores/securityStore';

export function SecurityPanel() {
  const config = useSecurityStore(s => s.config);
  const [currentPin, setCurrentPin] = useState(''); const [newPin, setNewPin] = useState(''); const [confirmPin, setConfirmPin] = useState('');
  const [biometric, setBiometric] = useState(config?.biometricEnabled ?? false); const [minutes, setMinutes] = useState(config?.autoLockMinutes ?? 5);
  const [task, setTask] = useState<string>(); const busy = !!task; const lock = useRef(false);
  const [error, setError] = useState(''); const [message, setMessage] = useState('');
  useEffect(() => {
    const clearPins = () => { setCurrentPin(''); setNewPin(''); setConfirmPin(''); };
    const unsubscribe = useSecurityStore.subscribe((state, previous) => {
      if (state.status !== 'unlocked' && state.status !== previous.status) clearPins();
    });
    const listener = AppState.addEventListener('change', state => {
      if (state !== 'active') clearPins();
    });
    return () => { unsubscribe(); listener.remove(); };
  }, []);
  const run = async (disable: boolean) => {
    if (lock.current) return; lock.current = true; setTask(disable ? 'disable' : 'save'); setError(''); setMessage('');
    try {
      if (disable) { await disableLocalLock(currentPin); useSecurityStore.setState({ config: null, status: 'unlocked' }); }
      else {
        if (newPin !== confirmPin) throw new Error('New PIN and confirmation must match.');
        const value = await configureLocalLock({ currentPin, newPin: newPin || undefined, biometricEnabled: biometric, autoLockMinutes: minutes });
        useSecurityStore.setState({ config: value, status: 'unlocked' });
      }
      setCurrentPin(''); setNewPin(''); setConfirmPin(''); setMessage(disable ? 'Local lock disabled.' : 'Local lock saved in secure device storage.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update local lock.'); }
    finally { lock.current = false; setTask(undefined); }
  };
  if (!LOCAL_LOCK_SUPPORTED) return <AppText>PIN and biometric unlock are available in the native mobile app. This browser workspace has no app lock.</AppText>;
  return <>
    <AppText>A six-digit PIN protects access through the app. It does not encrypt the SQLite database or exported files. Lock credentials stay in this device’s secure storage and are excluded from workspace backups. There is no forgotten-PIN reset; retain your PIN and a safe backup.</AppText>
    {config && <AppTextInput label="Current PIN" value={currentPin} onChangeText={setCurrentPin} keyboardType="number-pad" secureTextEntry maxLength={6}/>}
    <AppTextInput label={config ? 'New PIN (leave blank to keep)' : 'New six-digit PIN'} value={newPin} onChangeText={setNewPin} keyboardType="number-pad" secureTextEntry maxLength={6}/>
    <AppTextInput label="Confirm new PIN" value={confirmPin} onChangeText={setConfirmPin} keyboardType="number-pad" secureTextEntry maxLength={6}/>
    <AppButton label={`Biometric unlock: ${biometric ? 'on' : 'off'}`} variant="secondary" onPress={() => setBiometric(value => !value)}/>
    <AppText>Auto-lock after inactivity or time in the background:</AppText>
    {[1, 5, 15].map(value => <AppButton key={value} label={`${value} minutes${minutes === value ? ' ✓' : ''}`} variant="secondary" onPress={() => setMinutes(value)}/>)}
    <AppButton label="Save local lock" disabled={busy} loading={task === 'save'} onPress={() => run(false)}/>
    {config && <><AppButton label="Lock now" variant="secondary" onPress={() => useSecurityStore.setState({ status: 'locked' })}/><AppButton label="Disable local lock" variant="secondary" disabled={busy} loading={task === 'disable'} onPress={() => run(true)}/></>}
    {!!error && <AppText color="danger">{error}</AppText>}{!!message && <AppText>{message}</AppText>}
  </>;
}
