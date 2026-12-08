export const LOCAL_LOCK_SUPPORTED = false;
export interface SecurityConfig { biometricEnabled: boolean; autoLockMinutes: number }
export interface SecurityAccountIdentity { projectUrl: string; userId: string }
const unavailable = async (): Promise<never> => { throw new Error('PIN and biometric locks require the native mobile app.'); };
export const accountSecurityKey = (_identity: SecurityAccountIdentity): Promise<string> => unavailable();
export async function loadSecurityConfig(_identity?: SecurityAccountIdentity): Promise<SecurityConfig | null> { return null; }
export const unlockWithPin = (_pin: string, _identity?: SecurityAccountIdentity): Promise<void> => unavailable();
export const unlockWithBiometrics = (_identity?: SecurityAccountIdentity): Promise<void> => unavailable();
export const configureLocalLock = (_input: SecurityConfig & { currentPin: string; newPin?: string }): Promise<SecurityConfig> => unavailable();
export const disableLocalLock = (_pin: string): Promise<void> => unavailable();
