import { useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { AppButton, AppTextInput, AppText } from '@/components/ui';
import { authService } from '@/services';
import { AuthFrame } from './AuthFrame';

type Mode = 'sign-in' | 'register' | 'forgot-password' | 'verify' | 'reset-password';
const titles: Record<Mode, string> = { 'sign-in': 'Welcome back', register: 'Let’s get you started', 'forgot-password': 'Forgot your password?', verify: 'Check your email', 'reset-password': 'Choose a new password' };
const subtitles: Record<Mode, string> = { 'sign-in': 'Sign in to your demo business workspace.', register: 'A simpler way to manage your business starts here.', 'forgot-password': 'We’ll simulate a reset code for your demo email.', verify: 'No email was sent. Use demo code 123456 to continue.', 'reset-password': 'Try the password reset experience. Nothing is saved.' };
const validEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

export function AuthScreen({ mode }: { mode: Mode }) {
  const params = useLocalSearchParams<{ email?: string; purpose?: string }>();
  const initialEmail = typeof params.email === 'string' ? params.email : '';
  const [email, setEmail] = useState(initialEmail);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [done, setDone] = useState(false);
  const isPassword = mode === 'sign-in' || mode === 'register' || mode === 'reset-password';
  const emailValue = email.trim().toLowerCase();
  async function submit() {
    setError(''); setNotice('');
    if (mode !== 'reset-password' && !validEmail(emailValue)) { setError('Enter a valid demo email address.'); return; }
    if (mode === 'register' && name.trim().length < 2) { setError('Enter a name with at least 2 characters.'); return; }
    if (isPassword && password.length < 8) { setError('Use a made-up password with at least 8 characters.'); return; }
    if ((mode === 'register' || mode === 'reset-password') && password !== confirm) { setError('The passwords don’t match.'); return; }
    if (mode === 'verify' && !/^\d{6}$/.test(code)) { setError('Enter the 6-digit demo code.'); return; }
    setBusy(true);
    try {
      if (mode === 'reset-password') { setPassword(''); setConfirm(''); setDone(true); return; }
      if (mode === 'forgot-password') {
        const result = await authService.requestPasswordReset(emailValue);
        if (!result.ok) { setError('Could not request a reset. Please try again.'); return; }
        router.push({ pathname: '/(auth)/verify', params: { email: emailValue, purpose: 'reset' } }); return;
      }
      if (mode === 'verify') {
        const result = await authService.verifyCode(emailValue, code);
        if (!result.ok) { setError('That code did not work. Try 123456.'); return; }
        if (params.purpose === 'reset') router.replace('/(auth)/reset-password');
        else router.replace('/(setup)/business-profile');
        return;
      }
      const result = mode === 'register'
        ? await authService.signUpWithPassword({ name: name.trim(), email: emailValue, password })
        : await authService.signInWithPassword(emailValue, password);
      if (!result.ok) { setError(mode === 'register' ? 'This demo email is already in use. Try another address.' : 'These demo credentials didn’t work. Try demo@example.pk.'); return; }
      setPassword(''); setConfirm('');
      if (mode === 'register') router.push({ pathname: '/(auth)/verify', params: { email: emailValue, purpose: 'register' } });
      else router.replace('/(tabs)');
    } catch { setError('Something went wrong. Please try again.'); }
    finally { setBusy(false); }
  }
  async function google() {
    setBusy(true); setError('');
    try { const result = await authService.signInWithGoogle(); if (result.ok) router.replace('/(tabs)'); else setError('Demo Google sign-in did not finish. Try again.'); }
    catch { setError('Demo Google sign-in failed. Try again.'); }
    finally { setBusy(false); }
  }
  async function resend() {
    if (!validEmail(emailValue)) { setError('Enter a valid demo email address.'); return; }
    setBusy(true); setError('');
    try { const result = await authService.requestPasswordReset(emailValue); if (result.ok) setNotice('Demo code refreshed: 123456. No email was sent.'); else setError('Could not refresh the code. Try again.'); }
    catch { setError('Could not refresh the code. Try again.'); }
    finally { setBusy(false); }
  }
  return <AuthFrame title={done ? 'Reset complete' : titles[mode]} subtitle={done ? 'Your demo reset is complete. No real password was changed. Sign in with any made-up password of 8 or more characters.' : subtitles[mode]}>
    {!done && <>
      {mode === 'register' && <AppTextInput label="Your name" accessibilityLabel="Your name" value={name} onChangeText={setName} editable={!busy} autoCapitalize="words" placeholder="Alex Khan" />}
      {mode !== 'reset-password' && <AppTextInput label="Demo email address" accessibilityLabel="Demo email address" value={email} onChangeText={setEmail} editable={!busy} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} placeholder="demo@example.pk" />}
      {isPassword && <View style={{ gap: 8 }}><AppTextInput label="Demo password" accessibilityLabel="Demo password" value={password} onChangeText={setPassword} editable={!busy} secureTextEntry={!visible} autoCapitalize="none" autoCorrect={false} placeholder="At least 8 characters" /><AppButton variant="ghost" size="sm" label={visible ? 'Hide password' : 'Show password'} onPress={() => setVisible(!visible)} /></View>}
      {(mode === 'register' || mode === 'reset-password') && <AppTextInput label="Confirm demo password" accessibilityLabel="Confirm demo password" value={confirm} onChangeText={setConfirm} editable={!busy} secureTextEntry={!visible} autoCapitalize="none" autoCorrect={false} />}
      {mode === 'verify' && <AppTextInput label="Verification code" accessibilityLabel="Verification code" value={code} onChangeText={setCode} editable={!busy} keyboardType="number-pad" maxLength={6} placeholder="123456" />}
      {!!error && <AppText color="danger" accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</AppText>}
      {!!notice && <AppText color="primary" accessibilityLiveRegion="polite">{notice}</AppText>}
      <AppButton block size="lg" loading={busy} label={{ 'sign-in': 'Sign in', register: 'Create demo account', 'forgot-password': 'Send demo reset code', verify: 'Verify and continue', 'reset-password': 'Complete demo reset' }[mode]} onPress={submit} />
      {mode === 'verify' && <AppButton variant="ghost" label="Resend demo code" disabled={busy} onPress={resend} />}
      {mode === 'sign-in' && <AppButton variant="ghost" label="Forgot password?" disabled={busy} onPress={() => router.push('/(auth)/forgot-password')} />}
      {(mode === 'sign-in' || mode === 'register') && <><AppText align="center" color="textMuted" variant="caption">OR CONTINUE WITH</AppText><AppButton variant="secondary" label="Google · simulated sign-in" disabled={busy} onPress={google} /></>}
    </>}
    <AppButton variant="ghost" disabled={busy} label={mode === 'sign-in' ? 'New here? Create an account' : 'Back to sign in'} onPress={() => router.replace(mode === 'sign-in' ? '/(auth)/register' : '/(auth)/sign-in')} />
  </AuthFrame>;
}
