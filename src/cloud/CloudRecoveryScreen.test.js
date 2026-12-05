const { beforeEach, afterEach, expect, test } = require('@jest/globals');
/* global jest */
const { JSDOM } = require('jsdom');
const mockDOM = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:8081/' });
global.window = mockDOM.window;
global.document = mockDOM.window.document;
global.HTMLInputElement = mockDOM.window.HTMLInputElement;
global.Event = mockDOM.window.Event;
const React = require('react');
const { createRoot } = require('react-dom/client');
const { act } = React;

let mockParams = {};
const mockAuth = {
  subscribe: jest.fn(() => () => {}), getStatus: () => mockStatus,
  optIn: jest.fn(), cancelPasswordRecovery: jest.fn(), discardPasswordRecovery: jest.fn(),
  requestPKCEPasswordRecovery: jest.fn(), requestPasswordRecovery: jest.fn(),
  completePKCEPasswordRecovery: jest.fn(), completePasswordRecovery: jest.fn(),
  getRecoveryCleanupStatus: jest.fn(() => 'revoked'),
};
const mockStatus = { optedIn: true, user: null };
jest.mock('./runtime', () => ({ cloudAuth: mockAuth, cloudEmailCodesEnabled: false, cloudRecoveryCallback: 'http://localhost:8081/cloud/recovery' }));
jest.mock('./config', () => ({ cloudConfig: { enabled: true } }));
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (effect) => require('react').useEffect(effect, [effect]),
  router: { replace: jest.fn() },
}));
jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  AppState: { addEventListener: () => ({ remove() {} }) },
}));
jest.mock('@/components/ui', () => {
  const React = require('react');
  return {
    ScreenContainer: ({ children }) => React.createElement('main', null, children),
    AppHeader: () => null,
    Card: ({ children }) => React.createElement('section', null, children),
    AppText: ({ children }) => React.createElement('p', null, children),
    AppButton: ({ label, onPress, disabled }) => React.createElement('button', { disabled, onClick: onPress }, label),
    AppTextInput: ({ label, value, onChangeText, editable }) => React.createElement('input', {
      'aria-label': label, value, disabled: editable === false, onChange: (event) => onChangeText(event.target.value),
    }),
  };
});
const { CloudRecoveryScreen } = require('./CloudRecoveryScreen');
let container;
let root;
const button = (label) => [...container.querySelectorAll('button')].find((node) => node.textContent === label);
const input = (label) => container.querySelector(`input[aria-label="${label}"]`);
const fill = async (label, value) => act(async () => {
  const node = input(label);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, value);
  node.dispatchEvent(new Event('input', { bubbles: true }));
});
const click = async (label) => act(async () => button(label).click());
const render = async () => act(async () => root.render(React.createElement(CloudRecoveryScreen)));
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  mockParams = {};
  jest.clearAllMocks();
  mockAuth.requestPKCEPasswordRecovery.mockResolvedValue(undefined);
  mockAuth.completePKCEPasswordRecovery.mockResolvedValue(undefined);
  mockAuth.getRecoveryCleanupStatus.mockReturnValue('revoked');
  container = document.createElement('div'); document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test.each([{ code: 'synthetic-code' }, { error: 'expired_link' }])('callback arrival never sends or exchanges recovery credentials (%j)', async (params) => {
  mockParams = params;
  await render();
  expect(container.textContent).toContain('Return to your original recovery tab');
  expect(container.textContent).toContain('Copy the full address');
  expect(container.querySelectorAll('input')).toHaveLength(0);
  expect(mockAuth.requestPKCEPasswordRecovery).not.toHaveBeenCalled();
  expect(mockAuth.completePKCEPasswordRecovery).not.toHaveBeenCalled();
});

test('one explicit send stays locked until a separate start-over and send', async () => {
  await render();
  expect(mockAuth.requestPKCEPasswordRecovery).not.toHaveBeenCalled();
  await fill('Cloud account email', 'synthetic@example.test');
  await click('Send recovery email');
  expect(mockAuth.requestPKCEPasswordRecovery).toHaveBeenCalledTimes(1);
  expect(button('Recovery email already requested').disabled).toBe(true);
  expect(input('Cloud account email').disabled).toBe(true);
  expect(container.textContent).toContain('2. Check your inbox');
  await click('Recovery email already requested');
  await click('Start over (no email sent)');
  expect(mockAuth.requestPKCEPasswordRecovery).toHaveBeenCalledTimes(1);
  await click('Send recovery email');
  expect(mockAuth.requestPKCEPasswordRecovery).toHaveBeenCalledTimes(2);
});

test('switching tabs clears typed secrets and cancels work without discarding the pending verifier', async () => {
  await render(); await fill('Cloud account email', 'synthetic@example.test'); await click('Send recovery email');
  await fill('Recovery link address', 'http://localhost:8081/cloud/recovery?code=synthetic');
  await fill('New cloud password', 'synthetic-password');
  await fill('Confirm new cloud password', 'synthetic-password');
  mockAuth.discardPasswordRecovery.mockClear();
  await act(async () => window.dispatchEvent(new Event('blur')));
  expect(input('Recovery link address').value).toBe('');
  expect(input('New cloud password').value).toBe('');
  expect(input('Confirm new cloud password').value).toBe('');
  expect(mockAuth.cancelPasswordRecovery).toHaveBeenCalled();
  expect(mockAuth.discardPasswordRecovery).not.toHaveBeenCalled();
  expect(button('Recovery email already requested').disabled).toBe(true);
});

test('failed send stays blocked and cancelling ignores late success', async () => {
  let settle;
  mockAuth.requestPKCEPasswordRecovery.mockImplementationOnce(() => new Promise((resolve) => { settle = resolve; }));
  await render(); await fill('Cloud account email', 'synthetic@example.test'); await click('Send recovery email');
  await click('Cancel recovery');
  await act(async () => settle());
  expect(container.textContent).toContain('Recovery cancelled.');
  expect(container.textContent).not.toContain('2. Check your inbox');
  expect(button('Recovery email already requested').disabled).toBe(true);
  await click('Start over (no email sent)');
  mockAuth.requestPKCEPasswordRecovery.mockRejectedValueOnce(new Error('Request could not be confirmed.'));
  await click('Send recovery email');
  expect(container.textContent).toContain('Request could not be confirmed.');
  expect(button('Recovery email already requested').disabled).toBe(true);
});

test('password success explains uncertain cleanup and offers explicit sign-in navigation', async () => {
  mockAuth.getRecoveryCleanupStatus.mockReturnValue('unconfirmed');
  await render(); await fill('Cloud account email', 'synthetic@example.test'); await click('Send recovery email');
  await fill('Recovery link address', 'http://localhost:8081/cloud/recovery?code=synthetic');
  await fill('New cloud password', 'synthetic-password');
  await fill('Confirm new cloud password', 'synthetic-password');
  await click('Save new cloud password');
  expect(mockAuth.completePKCEPasswordRecovery).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain('Your cloud password was updated.');
  expect(container.textContent).toContain('could not be confirmed closed');
  expect(input('New cloud password')).toBeNull();
  await click('Go to Cloud account');
  expect(require('expo-router').router.replace).toHaveBeenCalledWith('/cloud/account');
});

test('password mismatch explains the correction without consuming recovery or sending another email', async () => {
  await render(); await fill('Cloud account email', 'synthetic@example.test'); await click('Send recovery email');
  await fill('Recovery link address', 'http://localhost:8081/cloud/recovery?code=synthetic');
  await fill('New cloud password', 'synthetic-password');
  await fill('Confirm new cloud password', 'different-password');
  await click('Save new cloud password');
  expect(container.textContent).toContain('The passwords do not match.');
  expect(input('Recovery link address').value).toContain('?code=synthetic');
  expect(mockAuth.completePKCEPasswordRecovery).not.toHaveBeenCalled();
  expect(mockAuth.requestPKCEPasswordRecovery).toHaveBeenCalledTimes(1);
});
