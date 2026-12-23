/* global jest */
const { beforeEach, afterEach, test, expect } = require('@jest/globals');
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:8082/' });
global.window = dom.window;
global.document = dom.window.document;
global.HTMLInputElement = dom.window.HTMLInputElement;
global.Event = dom.window.Event;
const React = require('react');
const { createRoot } = require('react-dom/client');
const { act } = React;
const mockSession = { phase: 'auth_required', error: 'workspaceFailed' };
const mockLogin = jest.fn();
const mockRegister = jest.fn();
const mockSignOut = jest.fn();
const mockRevalidate = jest.fn();

jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  View: ({ children }) => require('react').createElement('div', null, children),
  TextInput: () => null,
}));
jest.mock('lucide-react-native', () => ({ Eye: () => null, EyeOff: () => null }));
jest.mock('expo-router', () => ({ router: { replace: jest.fn(), push: jest.fn() } }));
jest.mock('@/cloud/config', () => ({ cloudConfig: { enabled: true } }));
jest.mock('@/cloud/runtime', () => ({ firebaseEnabled: false }));
jest.mock('@/cloud/CloudRecoveryScreen', () => ({ useCloudSecretCleanup: () => undefined }));
jest.mock('@/cloud/authDiagnostics', () => ({ authIssue: () => 'operationFailed' }));
jest.mock('@/services/accountCoordinator', () => ({
  login: (...args) => mockLogin(...args), register: (...args) => mockRegister(...args),
  signOut: (...args) => mockSignOut(...args), revalidateAccount: (...args) => mockRevalidate(...args),
  cancelGoogle: jest.fn(), startGoogle: jest.fn(), unlockOfflineAccount: jest.fn(),
}));
jest.mock('@/stores/accountSessionStore', () => ({ useAccountSessionStore: Object.assign(selector => selector(mockSession), { getState: () => mockSession }) }));
jest.mock('./AccountFrame', () => ({ AccountFrame: ({ children }) => require('react').createElement('main', null, children) }));
jest.mock('./GoogleButton', () => ({ GoogleButton: () => null }));
jest.mock('@/components/ui', () => ({
  LoadingState: () => null,
  IconButton: () => null,
  AppText: ({ children }) => require('react').createElement('p', null, children),
  AppButton: ({ label, loading, disabled, onPress }) => require('react').createElement('button', { disabled: disabled || loading, 'aria-busy': !!loading, onClick: onPress }, label),
  AppTextInput: ({ label, error, value, onChangeText, editable, secureTextEntry, ref }) => require('react').createElement('label', null, label,
    require('react').createElement('input', { ref, 'aria-label': label, value, type: secureTextEntry ? 'password' : 'text', disabled: editable === false, onChange: e => onChangeText(e.target.value) }),
    error ? require('react').createElement('span', { role: 'alert' }, error) : null),
}));
const i18n = require('@/localization').default;
const { AccountAuthScreen } = require('./AccountAuthScreen');
const { AccountRetryScreen } = require('./AccountRetryScreen');
let root, container;
const button = label => [...container.querySelectorAll('button')].find(node => node.textContent === label);
const fill = async (label, value) => act(async () => {
  const input = container.querySelector(`input[aria-label="${label}"]`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
beforeEach(async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  jest.clearAllMocks();
  mockSession.phase = 'auth_required';
  await i18n.changeLanguage('en');
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('sign-in validation belongs to its field and makes no authentication request', async () => {
  await act(async () => root.render(require('react').createElement(AccountAuthScreen)));
  await act(async () => button('Sign in with email').click());
  const email = container.querySelector('input[aria-label="Email address"]');
  const password = container.querySelector('input[aria-label="Password"]');
  expect(email.parentElement.textContent).toContain('Enter a valid email address.');
  expect(password.parentElement.textContent).toContain('Enter your password.');
  expect(mockLogin).not.toHaveBeenCalled();
  await act(async () => i18n.changeLanguage('ur'));
  expect(email.parentElement.querySelector('[role="alert"]').textContent).toBe(i18n.t('account:invalidEmail'));
  expect(password.parentElement.querySelector('[role="alert"]').textContent).toBe(i18n.t('account:passwordRequired'));
  await act(async () => i18n.changeLanguage('en'));
  await fill('Email address', 'synthetic@example.test');
  expect(email.parentElement.querySelector('[role="alert"]')).toBeNull();
  expect(password.parentElement.querySelector('[role="alert"]')).not.toBeNull();
});

test('signup mismatch stays beside confirmation and preserves entered values', async () => {
  await act(async () => root.render(require('react').createElement(AccountAuthScreen, { signup: true })));
  await fill('Your name', 'Synthetic Shop'); await fill('Email address', 'synthetic@example.test');
  await fill('Password', 'synthetic-password'); await fill('Confirm password', 'not-matching');
  await act(async () => button('Create account').click());
  const confirm = container.querySelector('input[aria-label="Confirm password"]');
  expect(confirm.parentElement.textContent).toContain('The passwords do not match.');
  expect(container.querySelector('input[aria-label="Password"]').value).toBe('synthetic-password');
  expect(mockRegister).not.toHaveBeenCalled();
});

test('sign out shows progress on its own action rather than Retry', async () => {
  let complete;
  mockSignOut.mockImplementation(() => new Promise(resolve => { complete = resolve; }));
  await act(async () => root.render(require('react').createElement(AccountRetryScreen)));
  await act(async () => button('Back to sign in').click());
  expect(button('Back to sign in').getAttribute('aria-busy')).toBe('true');
  expect(button('Retry').getAttribute('aria-busy')).toBe('false');
  expect(button('Retry').disabled).toBe(true);
  await act(async () => complete());
  expect(button('Back to sign in').getAttribute('aria-busy')).toBe('false');
});
