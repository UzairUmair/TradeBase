import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Platform, View, TextInput } from 'react-native';
import { Eye, EyeOff, UserRound, Mail, LockKeyhole } from 'lucide-react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { LoadingState, AppButton, AppText, AppTextInput, IconButton } from '@/components/ui';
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
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'name' | 'email' | 'password' | 'confirm', 'invalidEmail' | 'invalidName' | 'invalidPassword' | 'passwordMismatch'>>>({});
  const clearFieldError = (field: 'name' | 'email' | 'password' | 'confirm') => {
    setFieldErrors(current => ({ ...current, [field]: undefined }));
    setError('');
  };
  const [pin, setPin] = useState('');
  const emailRef = useRef<ComponentRef<typeof TextInput>>(null);
  const nameRef = useRef<ComponentRef<typeof TextInput>>(null);
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);
  const confirmRef = useRef<ComponentRef<typeof TextInput>>(null);
  const { pending, busy, error, setError, run } = useAccountAction();
  useCloudSecretCleanup(useCallback(() => { setPassword(''); setConfirm(''); setPin(''); setVisible(false); }, [setPassword, setConfirm, setPin, setVisible]));
  const phase = useAccountSessionStore(s => s.phase);
  useEffect(() => {
    if (firebaseEnabled && Platform.OS === 'web' && window.crossOriginIsolated && phase === 'auth_required') window.location.replace(signup ? '/register' : '/sign-in');
  }, [phase, signup]);
  const initializing = ['initializing', 'checking_credentials', 'authenticated_online'].includes(phase);
  const disabled = busy || initializing || phase === 'oauth' || phase === 'configuration_error' || !cloudConfig.enabled;
  const submit = () => {
    if (disabled) return;
    const nextErrors: typeof fieldErrors = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) nextErrors.email = 'invalidEmail';
    if (signup && name.trim().length < 2) nextErrors.name = 'invalidName';
    if (password.length < (signup ? 8 : 1)) nextErrors.password = 'invalidPassword';
    if (signup && password !== confirm) nextErrors.confirm = 'passwordMismatch';
    setFieldErrors(nextErrors);
    setError('');
    if (Object.keys(nextErrors).length) {
      const target = nextErrors.name ? nameRef : nextErrors.email ? emailRef : nextErrors.password ? passwordRef : confirmRef;
      target.current?.focus();
      return;
    }
    void run(async () => {
      if (signup) await register(name.trim(), email.trim(), password);
      else await login(email.trim(), password);
      setPassword(''); setConfirm('');
      if (Platform.OS === 'web' && useAccountSessionStore.getState().phase !== 'authenticated_online') router.replace('/');
    });
  };
  const visibility = <IconButton icon={visible ? EyeOff : Eye} label={t(visible ? 'hidePassword' : 'showPassword')} size={44} disabled={disabled} onPress={() => setVisible(value => !value)} />;
  if (phase === 'error') return <AccountRetryScreen />;
  if (phase === 'offline_unlock') return <AccountFrame title={t('offlineTitle')} subtitle={t('offlineSubtitle')}>
    <AppTextInput label={t('devicePin')} value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry autoComplete="off" maxLength={12} editable={!busy} />
    {error ? <AppText color="danger" accessibilityRole="alert">{error}</AppText> : null}
    <AppButton label={t('unlockOffline')} loading={pending === 'submit'} disabled={busy || !pin} onPress={() => void run(async () => { try { await unlockOfflineAccount(pin); } finally { setPin(''); } })} />
    <AppButton label={t('unlockBiometric')} loading={pending === 'bio'} variant="secondary" disabled={busy} onPress={() => void run(unlockOfflineAccount, 'bio')} />
    <AppButton label={t('signOut')} loading={pending === 'logout'} variant="ghost" disabled={busy} onPress={() => void run(signOut, 'logout')} />
  </AccountFrame>;
  return <AccountFrame welcome signup={signup} title={t(signup ? 'signupTitle' : 'loginTitle')} subtitle={t(signup ? 'signupSubtitle' : 'loginSubtitle')}>
    {initializing ? <LoadingState compact label={t('initializing')} /> : null}
    {!cloudConfig.enabled || phase === 'configuration_error' ? <AppText accessibilityRole="alert" color="danger">{t('configurationError')}</AppText> : null}
    {phase === 'oauth' ? <>
      <AppText accessibilityLiveRegion="polite">{t('googleWaiting')}</AppText>
      <AppButton variant="ghost" label={t('cancelGoogle')} onPress={() => { void cancelGoogle().catch(() => setError(t('operationFailed'))); }} />
    </> : null}
    {signup ? <AppTextInput ref={nameRef} compactLabel icon={UserRound} label={t('name')} error={fieldErrors.name && t(fieldErrors.name)} value={name} onChangeText={value => { setName(value); clearFieldError('name'); }} autoComplete="name" autoCapitalize="words" editable={!disabled} maxLength={100} /> : null}
    <AppTextInput ref={emailRef} compactLabel icon={Mail} label={t('email')} error={fieldErrors.email && t(fieldErrors.email)} value={email} onChangeText={value => { setEmail(value); clearFieldError('email'); }} autoComplete="email" textContentType="emailAddress" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} editable={!disabled} returnKeyType="next" onSubmitEditing={() => passwordRef.current?.focus()} />
    <AppTextInput ref={passwordRef} compactLabel icon={LockKeyhole} label={t('password')} error={fieldErrors.password && t(fieldErrors.password)} value={password} onChangeText={value => { setPassword(value); clearFieldError('password'); if (fieldErrors.confirm) setFieldErrors(current => ({ ...current, confirm: undefined })); }} autoComplete={signup ? 'new-password' : 'current-password'} textContentType={signup ? 'newPassword' : 'password'} secureTextEntry={!visible} right={visibility} autoCapitalize="none" autoCorrect={false} editable={!disabled} returnKeyType={signup ? 'next' : 'go'} onSubmitEditing={signup ? () => confirmRef.current?.focus() : submit} />
    {signup ? <AppTextInput ref={confirmRef} compactLabel icon={LockKeyhole} label={t('confirmPassword')} error={fieldErrors.confirm && t(fieldErrors.confirm)} value={confirm} onChangeText={value => { setConfirm(value); clearFieldError('confirm'); }} autoComplete="new-password" secureTextEntry={!visible} right={visibility} autoCapitalize="none" autoCorrect={false} editable={!disabled} helper={t('passwordHint')} returnKeyType="go" onSubmitEditing={submit} /> : <AppButton size="sm" style={{ alignSelf: 'flex-end', marginTop: -6 }} variant="ghost" label={t('forgotPassword')} disabled={busy} onPress={() => router.push('/(auth)/forgot-password')} />}
    {error ? <AppText color="danger" accessibilityRole="alert">{error}</AppText> : null}
    <AppButton block label={t(signup ? 'createAccount' : 'login')} loading={pending === 'submit'} disabled={disabled} onPress={submit} />


    {!signup && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 2 }}><View style={{ flex: 1, height: 1, backgroundColor: '#E3EBE7' }} /><AppText variant="caption" color="textMuted">{t('or')}</AppText><View style={{ flex: 1, height: 1, backgroundColor: '#E3EBE7' }} /></View>}
    {!signup && <GoogleButton loading={pending === 'google'} label={t('google')} disabled={disabled} onPress={() => void run(async () => { await startGoogle(); if (Platform.OS === 'web' && ['business_selection', 'no_businesses', 'ready'].includes(useAccountSessionStore.getState().phase)) router.replace('/'); }, 'google')} />}
    <AppButton size="sm" variant="ghost" label={t(signup ? 'backToLogin' : 'signupLink')} disabled={busy} onPress={() => router.replace(signup ? '/(auth)/sign-in' : '/(auth)/register')} />
  </AccountFrame>;
}
