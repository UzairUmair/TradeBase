export const LOCAL_LOCK_SUPPORTED = false;
export interface SecurityConfig { biometricEnabled: boolean; autoLockMinutes: number }
const unavailable = async (): Promise<never> => { throw new Error('PIN and biometric locks require the native mobile app.'); };
export async function loadSecurityConfig(): Promise<SecurityConfig | null> { return null; }
export const unlockWithPin = (_pin: string): Promise<void> => unavailable();
export const unlockWithBiometrics = (): Promise<void> => unavailable();
export const configureLocalLock = (_input: SecurityConfig & { currentPin: string; newPin?: string }): Promise<SecurityConfig> => unavailable();
export const disableLocalLock = (_pin: string): Promise<void> => unavailable();
