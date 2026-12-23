/* global jest */
const { test, expect, afterEach } = require('@jest/globals');
const { JSDOM } = require('jsdom');
global.window = new JSDOM('<body></body>').window;
global.document = window.document;
global.IS_REACT_ACT_ENVIRONMENT = true;
const { act, createElement } = require('react');
const { createRoot } = require('react-dom/client');

jest.mock('react-native', () => ({ Platform: { OS: 'android' }, View: 'div' }));
jest.mock('expo-router', () => ({ router: {} }));
jest.mock('lucide-react-native', () => ({}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: key => key }) }));
jest.mock('@/cloud/config', () => ({ cloudConfig: { enabled: true } }));
jest.mock('@/cloud/runtime', () => ({ firebaseEnabled: false }));
jest.mock('@/cloud/CloudRecoveryScreen', () => ({ useCloudSecretCleanup: () => {} }));
jest.mock('@/stores/accountSessionStore', () => ({ useAccountSessionStore: select => select({ phase: 'auth_required' }) }));
jest.mock('@/services/accountCoordinator', () => ({ register: jest.fn(), login: jest.fn() }));
jest.mock('./AccountFrame', () => ({ AccountFrame: ({ children }) => children }));
jest.mock('./GoogleButton', () => ({ GoogleButton: () => null }));
jest.mock('./AccountRetryScreen', () => ({}));
jest.mock('@/components/ui', () => {
  const h = require('react').createElement;
  return {
    AppText: ({ children }) => children,
    IconButton: () => null,
    AppButton: ({ label, onPress, disabled }) => h('button', { onClick: onPress, disabled }, label),
    AppTextInput: ({ ref, label, value, error, onChangeText }) => h('input', {
      ref, id: label, value, 'data-error': error, onChange: e => onChangeText(e.target.value),
    }),
  };
});
const { AccountAuthScreen } = require('./AccountAuthScreen');
const { register, login } = require('@/services/accountCoordinator');
let root;
async function render(signup) {
  root = createRoot(document.body);
  await act(async () => root.render(createElement(AccountAuthScreen, { signup })));
  return [...document.querySelectorAll('button')].find(b => b.textContent === (signup ? 'createAccount' : 'login'));
}
afterEach(async () => {
  await act(async () => root.unmount());
  jest.clearAllMocks();
});
async function fill(id, value) {
  await act(async () => {
    const input = document.getElementById(id);
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
}
test('signup focuses the first invalid field and rejects mismatched passwords', async () => {
  const button = await render(true);
  for (const [id, error, value] of [
    ['name', 'invalidName', ' Test '], ['email', 'invalidEmail', ' test@example.invalid '],
    ['password', 'passwordHint', 'abcdefgh'], ['confirmPassword', 'passwordMismatch', 'abcdefgh'],
  ]) {
    await act(async () => button.click());
    expect(document.activeElement.id).toBe(id);
    expect(document.activeElement.dataset.error).toBe(error);
    expect(register).not.toHaveBeenCalled();
    await fill(id, value);
    expect(document.activeElement.dataset.error).toBeUndefined();
  }
  await act(async () => button.click());
  expect(register).toHaveBeenCalledWith('Test', 'test@example.invalid', 'abcdefgh');
});
test('login requires a password and ignores repeated taps until failure releases the lock', async () => {
  const button = await render(false);
  await fill('email', 'test@example.invalid');
  await act(async () => button.click());
  expect(document.activeElement.dataset.error).toBe('passwordRequired');
  expect(login).not.toHaveBeenCalled();
  await fill('password', 'x');
  let reject;
  login.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
  await act(async () => { button.click(); button.click(); });
  expect(login).toHaveBeenCalledTimes(1);
  expect(button.disabled).toBe(true);
  await act(async () => reject(new Error('provider detail')));
  expect(document.body.textContent).toContain('authFailed');
  expect(document.body.textContent).not.toContain('provider detail');
  await act(async () => button.click());
  expect(login).toHaveBeenCalledTimes(2);
});
