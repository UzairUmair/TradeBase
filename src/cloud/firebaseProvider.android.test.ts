import { requireOptionalNativeModule } from 'expo';
import { createFirebaseProvider } from './firebaseProvider.android';
import { memoryStorage } from './storage';

jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireOptionalNativeModule: jest.fn(),
}));

const requireModule = jest.mocked(requireOptionalNativeModule);
const clientId = process.env.EXPO_PUBLIC_FIREBASE_GOOGLE_WEB_CLIENT_ID;
const config = {
  apiKey: 'synthetic-publishable-key', projectId: 'tradebase-5a52c',
  supabaseUrl: 'https://test.example.invalid', supabaseKey: 'synthetic-public',
  authDomain: 'tradebase-5a52c.firebaseapp.com', appId: 'synthetic-app-id',
};

beforeEach(() => {
  requireModule.mockReset();
  process.env.EXPO_PUBLIC_FIREBASE_GOOGLE_WEB_CLIENT_ID = '1234-synthetic.apps.googleusercontent.com';
});

afterEach(() => {
  if (clientId === undefined) delete process.env.EXPO_PUBLIC_FIREBASE_GOOGLE_WEB_CLIENT_ID;
  else process.env.EXPO_PUBLIC_FIREBASE_GOOGLE_WEB_CLIENT_ID = clientId;
});

test('Android sign-in rejects a missing OAuth audience before opening the native provider', async () => {
  delete process.env.EXPO_PUBLIC_FIREBASE_GOOGLE_WEB_CLIENT_ID;
  const storage = memoryStorage();
  await expect(createFirebaseProvider(config, storage).signInWithGoogle()).rejects.toMatchObject({
    issue: 'providerUnavailable', diagnosticCode: 'google_web_client_missing',
  });
  expect(requireModule).not.toHaveBeenCalled();
  expect(await storage.read()).toBeNull();
});

test('Android startup is safe when the installed build lacks the optional native module', async () => {
  requireModule.mockReturnValue(null);
  const auth = createFirebaseProvider(config, memoryStorage());
  await expect(auth.restore()).resolves.toBeNull();
  expect(requireModule).not.toHaveBeenCalled();
  await expect(auth.signInWithGoogle()).rejects.toMatchObject({
    issue: 'providerUnavailable', diagnosticCode: 'google_native_module_missing',
  });
});

test('Android chooser cancellation is localized and strips provider details', async () => {
  const getIdToken = jest.fn(async () => { throw Object.assign(new Error('private detail'), { code: 'ERR_GOOGLE_CANCELLED' }); });
  requireModule.mockReturnValue({ getIdToken });
  await expect(createFirebaseProvider(config, memoryStorage()).signInWithGoogle()).rejects.toMatchObject({
    message: 'googleCancelled', issue: 'googleCancelled', diagnosticCode: 'google_cancelled',
  });
  expect(getIdToken).toHaveBeenCalledWith('1234-synthetic.apps.googleusercontent.com');
});
