import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Platform, View, TextInput } from 'react-native';
import { Eye, EyeOff } from 'lucide-react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { AppButton, AppText, AppTextInput, IconButton } from '@/components/ui';
import { cloudConfig } from '@/cloud/config';
import { firebaseEnabled } from '@/cloud/runtime';
import { useCloudSecretCleanup } from '@/cloud/CloudRecoveryScreen';
import { cancelGoogle, login, register, signOut, startGoogle, unlockOfflineAccount } from '@/services/accountCoordinator';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { AccountFrame } from './AccountFrame';
import { useAccountAction } from './useAccountAction';
import { GoogleButton } from './GoogleButton';
import { AccountRetryScreen } from './AccountRetryScreen';

export function AccountAuthScreen({ signup = false }: { signup?: boolean }) {
  const { t } = useTranslation('account');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [visible, setVisible] = useState(false);
  const [pin, setPin] = useState('');
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);
  const confirmRef = useRef<ComponentRef<typeof TextInput>>(null);
  const { busy, error, setError, run } = useAccountAction();
  useCloudSecretCleanup(useCallback(() => { setPassword(''); setConfirm(''); setPin(''); setVisible(false); }, []));
  const phase = useAccountSessionStore(s => s.phase);
  useEffect(() => {
    if (firebaseEnabled && Platform.OS === 'web' && window.crossOriginIsolated && phase === 'auth_required') window.location.replace(signup ? '/register' : '/sign-in');
  }, [phase, signup]);
  const initializing = ['initializing', 'checking_credentials', 'authenticated_online'].includes(phase);
  const disabled = busy || initializing || phase === 'oauth' || phase === 'configuration_error' || !cloudConfig.enabled;
  const submit = () => {
    if (disabled) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError(t('invalidEmail')); return; }
    if (signup && name.trim().length < 2) { setError(t('invalidName')); return; }
    if (password.length < (signup ? 8 : 1)) { setError(t('invalidPassword')); return; }
    if (signup && password !== confirm) { setError(t('passwordMismatch')); return; }
    void run(async () => {
      if (signup) await register(name.trim(), email.trim(), password);
      else await login(email.trim(), password);
      setPassword(''); setConfirm('');
      if (useAccountSessionStore.getState().phase !== 'authenticated_online') router.replace('/');
    });
  };
  const visibility = <IconButton icon={visible ? EyeOff : Eye} label={t(visible ? 'hidePassword' : 'showPassword')} size={44} disabled={disabled} onPress={() => setVisible(value => !value)} />;
  if (phase === 'error') return <AccountRetryScreen />;
  if (phase === 'offline_unlock') return <AccountFrame title={t('offlineTitle')} subtitle={t('offlineSubtitle')}>
    <AppTextInput label={t('devicePin')} value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry autoComplete="off" maxLength={12} editable={!busy} />
    {error ? <AppText color="danger" accessibilityRole="alert">{error}</AppText> : null}
    <AppButton label={t('unlockOffline')} loading={busy} disabled={busy || !pin} onPress={() => void run(async () => { try { await unlockOfflineAccount(pin); router.replace('/businesses'); } finally { setPin(''); } })} />
    <AppButton label={t('unlockBiometric')} variant="secondary" disabled={busy} onPress={() => void run(async () => { await unlockOfflineAccount(); router.replace('/businesses'); })} />
    <AppButton label={t('signOut')} variant="ghost" disabled={busy} onPress={() => void run(signOut)} />
  </AccountFrame>;
  return <AccountFrame title={t(signup ? 'signupTitle' : 'loginTitle')} subtitle={t(signup ? 'signupSubtitle' : 'loginSubtitle')}>
    {initializing ? <AppText accessibilityLiveRegion="polite">{t('initializing')}</AppText> : null}
    {!cloudConfig.enabled || phase === 'configuration_error' ? <AppText accessibilityRole="alert" color="danger">{t('configurationError')}</AppText> : null}
    {phase === 'oauth' ? <>
      <AppText accessibilityLiveRegion="polite">{t('googleWaiting')}</AppText>
      <AppButton variant="ghost" label={t('cancelGoogle')} onPress={() => { void cancelGoogle().catch(() => setError(t('operationFailed'))); }} />
    </> : null}
    {signup ? <AppTextInput label={t('name')} value={name} onChangeText={setName} autoComplete="name" autoCapitalize="words" editable={!disabled} maxLength={100} /> : null}
    <AppTextInput label={t('email')} value={email} onChangeText={value => { setEmail(value); setError(''); }} autoComplete="email" textContentType="emailAddress" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} editable={!disabled} returnKeyType="next" onSubmitEditing={() => passwordRef.current?.focus()} />
    <AppTextInput ref={passwordRef} label={t('password')} value={password} onChangeText={value => { setPassword(value); setError(''); }} autoComplete={signup ? 'new-password' : 'current-password'} textContentType={signup ? 'newPassword' : 'password'} secureTextEntry={!visible} right={visibility} autoCapitalize="none" autoCorrect={false} editable={!disabled} returnKeyType={signup ? 'next' : 'go'} onSubmitEditing={signup ? () => confirmRef.current?.focus() : submit} />
    {signup ? <AppTextInput ref={confirmRef} label={t('confirmPassword')} value={confirm} onChangeText={setConfirm} autoComplete="new-password" secureTextEntry={!visible} right={visibility} autoCapitalize="none" autoCorrect={false} editable={!disabled} helper={t('passwordHint')} returnKeyType="go" onSubmitEditing={submit} /> : <AppButton size="sm" style={{ alignSelf: 'flex-end', marginTop: -6 }} variant="ghost" label={t('forgotPassword')} disabled={busy} onPress={() => router.push('/(auth)/forgot-password')} />}
    {error ? <AppText color="danger" accessibilityRole="alert">{error}</AppText> : null}
    <AppButton block label={t(signup ? 'createAccount' : 'login')} loading={busy} disabled={disabled} onPress={submit} />
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 2 }}><View style={{ flex: 1, height: 1, backgroundColor: '#E3EBE7' }} /><AppText variant="caption" color="textMuted">{t('or')}</AppText><View style={{ flex: 1, height: 1, backgroundColor: '#E3EBE7' }} /></View>
    <GoogleButton label={t('google')} disabled={disabled} onPress={() => void run(async () => { await startGoogle(); if (['business_selection', 'no_businesses', 'ready'].includes(useAccountSessionStore.getState().phase)) router.replace('/'); })} />
    {!signup ? <AppText variant="caption" align="center" color="textSecondary">{t('noAccount')}</AppText> : null}
    <AppButton size="sm" variant="ghost" label={t(signup ? 'backToLogin' : 'signupLink')} disabled={busy} onPress={() => router.replace(signup ? '/(auth)/sign-in' : '/(auth)/register')} />
  </AccountFrame>;
}
