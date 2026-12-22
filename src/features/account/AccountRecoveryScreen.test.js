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
  getStatus: () => ({ optedIn: true }), optIn: jest.fn(), cancelPasswordRecovery: jest.fn(), discardPasswordRecovery: jest.fn(),
  requestPKCEPasswordRecovery: jest.fn(), completePKCEPasswordRecovery: jest.fn(), getRecoveryCleanupStatus: () => 'revoked',
};
const mockCompleteGoogleBrowserSession = jest.fn();
jest.mock('@/cloud/runtime', () => ({ cloudAuth: mockAuth, cloudEmailCodesEnabled: false, cloudRecoveryCallback: 'http://localhost:8081/cloud/recovery', completeGoogleBrowserSession: mockCompleteGoogleBrowserSession }));
jest.mock('@/cloud/config', () => ({ cloudConfig: { enabled: true } }));
jest.mock('@/sync/recoveredBusiness', () => ({ recoverCloudBusiness: jest.fn() }));
jest.mock('@/sync/recoveredBillingAction', () => ({ readRecoveredBillingAction: jest.fn(async () => null) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key) => key }) }));
jest.mock('expo-router', () => ({ useLocalSearchParams: () => mockParams, useFocusEffect: (effect) => require('react').useEffect(effect, [effect]), router: { replace: jest.fn(), push: jest.fn() } }));
jest.mock('react-native', () => ({ View: ({ children }) => require('react').createElement('div', null, children), Platform: { OS: 'web' }, AppState: { addEventListener: () => ({ remove() {} }) } }));
const mockLoadPending = jest.fn();
const mockCreateBusiness = jest.fn();
const mockArchiveBusiness = jest.fn();
const mockOpenBusiness = jest.fn();
let mockSession = { online: true, businesses: [], phase: 'business_selection', user: null };
let mockActiveBusinessId = '';
jest.mock('@/services/accountCoordinator', () => ({ loadPendingBusinessCreation: (...args) => mockLoadPending(...args), createAccountBusiness: (...args) => mockCreateBusiness(...args), setAccountBusinessArchived: (...args) => mockArchiveBusiness(...args), openBusiness: (...args) => mockOpenBusiness(...args) }));
jest.mock('@/stores/accountSessionStore', () => ({ useAccountSessionStore: (selector) => selector(mockSession) }));
jest.mock('@/stores/appStore', () => ({ useAppStore: (selector) => selector({ activeBusinessId: mockActiveBusinessId }) }));
jest.mock('@/components/settings/BusinessLogoField', () => ({ BusinessLogoField: () => null }));
jest.mock('@/components/brand/SceneArt', () => ({ SceneArt: () => null }));
jest.mock('lucide-react-native', () => ({ Building2: () => null, Plus: () => null }));
jest.mock('@/theme', () => ({ colors: { primary: '#087A5C' } }));
jest.mock('./AccountFrame', () => ({ AccountFrame: ({ children }) => require('react').createElement('main', null, children) }));
jest.mock('@/components/ui', () => {
  const React = require('react');
  return {
    LoadingState: ({ label }) => React.createElement('div', { role: 'progressbar' }, label),
    AppText: ({ children }) => React.createElement('p', null, children),
    Card: ({ children }) => React.createElement('section', null, children),
    BottomSheet: ({ visible, children }) => visible ? React.createElement('section', { role: 'dialog' }, children) : null,
    AppButton: ({ label, onPress, disabled, loading }) => React.createElement('button', { 'aria-busy': !!loading, disabled, onClick: onPress }, label),
    AppTextInput: ({ label, value, onChangeText, editable }) => React.createElement('input', { 'aria-label': label, value, disabled: editable === false, onChange: (event) => onChangeText(event.target.value) }),
  };
});
const { AccountRecoveryScreen } = require('./AccountRecoveryScreen');
const { GoogleCallbackScreen } = require('./GoogleCallbackScreen');
const { CreateBusinessScreen } = require('./CreateBusinessScreen');
const { MyBusinessesScreen } = require('./MyBusinessesScreen');
let container;
let root;
const button = (label) => [...container.querySelectorAll('button')].find((node) => node.textContent === label);
const fill = async (label, value) => act(async () => {
  const node = container.querySelector(`input[aria-label="${label}"]`);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, value);
  node.dispatchEvent(new Event('input', { bubbles: true }));
});
const click = async (label) => act(async () => button(label).click());
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  mockParams = {}; jest.clearAllMocks();
  mockSession = { online: true, businesses: [], phase: 'business_selection', user: null }; mockActiveBusinessId = '';
  mockAuth.requestPKCEPasswordRecovery.mockResolvedValue(undefined);
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
test('callback arrival never automatically requests email or exchanges credentials', async () => {
  mockParams = { code: 'synthetic-code' };
  await act(async () => root.render(React.createElement(AccountRecoveryScreen)));
  expect(container.textContent).toContain('callbackInstructions');
  expect(container.querySelectorAll('input')).toHaveLength(0);
  expect(mockAuth.requestPKCEPasswordRecovery).not.toHaveBeenCalled();
  expect(mockAuth.completePKCEPasswordRecovery).not.toHaveBeenCalled();
});
test('recovery email requires an explicit send after each separate start over', async () => {
  await act(async () => root.render(React.createElement(AccountRecoveryScreen)));
  expect(mockAuth.requestPKCEPasswordRecovery).not.toHaveBeenCalled();
  await fill('email', 'synthetic@example.test'); await click('sendRecovery');
  expect(mockAuth.requestPKCEPasswordRecovery).toHaveBeenCalledTimes(1);
  expect(button('sendRecovery')).toBeUndefined();
  await click('startOver');
  expect(mockAuth.requestPKCEPasswordRecovery).toHaveBeenCalledTimes(1);
  await click('sendRecovery');
  expect(mockAuth.requestPKCEPasswordRecovery).toHaveBeenCalledTimes(2);
});
test('provider response bodies never appear in recovery errors', async () => {
  mockAuth.requestPKCEPasswordRecovery.mockRejectedValue(new Error('private-provider-body'));
  await act(async () => root.render(React.createElement(AccountRecoveryScreen)));
  await fill('email', 'synthetic@example.test'); await click('sendRecovery');
  expect(container.textContent).toContain('operationFailed');
  expect(container.textContent).not.toContain('private-provider-body');
  expect(button('sendRecovery')).toBeUndefined();
});
test('Google callback only completes the popup session and never displays returned credentials', async () => {
  mockParams = { code: 'private-code', access_token: 'private-token' };
  await act(async () => root.render(React.createElement(GoogleCallbackScreen)));
  expect(mockCompleteGoogleBrowserSession).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain('googleCallbackInstructions');
  expect(container.textContent).not.toContain('private-code');
  expect(container.textContent).not.toContain('private-token');
  expect(mockAuth.completePKCEPasswordRecovery).not.toHaveBeenCalled();
});
test.each(['pending', 'confirmed'])('saved %s business setup locks its payload and resumes that operation', async (status) => {
  mockLoadPending.mockResolvedValue({ name: 'Saved business', currency: 'AED', status });
  mockCreateBusiness.mockResolvedValue(undefined);
  await act(async () => root.render(React.createElement(CreateBusinessScreen)));
  const name = container.querySelector('input[aria-label="businessName"]');
  expect(name.value).toBe('Saved business');
  expect(name.disabled).toBe(true);
  expect(button('PKR').disabled).toBe(true);
  expect(container.textContent).toContain(status === 'pending' ? 'resumeCloudBusiness' : 'resumeLocalBusiness');
  await click('resumeBusinessCreation');
  expect(mockCreateBusiness).toHaveBeenCalledWith({ name: 'Saved business', currencyCode: 'AED' });
});
test('uncertain first business create reloads its saved operation and locks further edits', async () => {
  mockLoadPending.mockResolvedValueOnce(null).mockResolvedValueOnce({ name: 'Saved business', currency: 'PKR', status: 'pending' });
  mockCreateBusiness.mockRejectedValue(new Error('private-provider-body'));
  await act(async () => root.render(React.createElement(CreateBusinessScreen)));
  await fill('businessName', 'Saved business');
  await click('createBusiness');
  expect(container.querySelector('input').disabled).toBe(true);
  expect(button('resumeBusinessCreation')).toBeDefined();
  expect(container.textContent).not.toContain('private-provider-body');
});
const lifecycleBusiness = (extra = {}) => ({ id: 'business-one', name: 'Business one', currencyCode: 'PKR', role: 'owner', localAvailable: false, archivedAt: null, ...extra });
test('a cloud-only listing offers backup recovery instead of an unavailable open action', async () => {
  mockSession.businesses = [lifecycleBusiness()];
  await act(async () => root.render(React.createElement(MyBusinessesScreen)));
  expect(button('openBusiness')).toBeUndefined();
  await click('restoreWorkspace');
  expect(require('expo-router').router.push).toHaveBeenCalledWith('/account/workspace-restore');
  expect(mockCreateBusiness).not.toHaveBeenCalled();
});
test.each([false, true])('published recovery opens automatically only for a single business (multiple: %s)', async multiple => {
  const { cloudConfig } = require('@/cloud/config');
  cloudConfig.workerUrl = 'https://worker.example.invalid';
  try {
    mockOpenBusiness.mockResolvedValue(undefined);
    mockSession.user = { id: 'qa-owner' };
    mockSession.businesses = [lifecycleBusiness(), ...(multiple ? [lifecycleBusiness({id:'business-two'})] : [])];
    await act(async () => root.render(React.createElement(MyBusinessesScreen)));
    expect(mockOpenBusiness).not.toHaveBeenCalled();
    mockSession.businesses = mockSession.businesses.map(business => ({...business,localAvailable:true}));
    await act(async () => root.render(React.createElement(MyBusinessesScreen)));
    if (multiple) expect(mockOpenBusiness).not.toHaveBeenCalled();
    else {
      expect(mockOpenBusiness).toHaveBeenCalledWith('business-one');
      expect(require('expo-router').router.replace).toHaveBeenCalledWith('/(tabs)');
    }
  } finally { delete cloudConfig.workerUrl; }
});

test('archive requires a separate confirmation and a reason; cancel does not mutate', async () => {
  mockSession.businesses = [lifecycleBusiness()];
  mockArchiveBusiness.mockResolvedValue(undefined);
  await act(async () => root.render(React.createElement(MyBusinessesScreen)));
  await click('archiveBusiness');
  expect(mockArchiveBusiness).not.toHaveBeenCalled();
  expect(button('confirmArchive').disabled).toBe(true);
  await fill('lifecycleReason', 'Season closed');
  await click('cancelLifecycle');
  expect(mockArchiveBusiness).not.toHaveBeenCalled();
  await click('archiveBusiness');
  await fill('lifecycleReason', '  Season closed  ');
  await click('confirmArchive');
  expect(mockArchiveBusiness).toHaveBeenCalledTimes(1);
  expect(mockArchiveBusiness).toHaveBeenCalledWith('business-one', true, 'Season closed');
  expect(container.querySelector('[role="dialog"]')).toBeNull();
});
test.each([{ online: false, role: 'owner', active: '' }, { online: true, role: 'member', active: '' }, { online: true, role: 'admin', active: 'business-one' }])('archive permission and current-business restrictions %j', async ({ online, role, active }) => {
  mockSession.online = online; mockActiveBusinessId = active;
  mockSession.businesses = [lifecycleBusiness({ role })];
  await act(async () => root.render(React.createElement(MyBusinessesScreen)));
  const archive = button('archiveBusiness');
  if (role === 'member') expect(archive).toBeUndefined();
  else expect(archive.disabled).toBe(true);
  expect(mockArchiveBusiness).not.toHaveBeenCalled();
});
test('archived business cannot open; restore requires confirmation and preserves safe error copy', async () => {
  mockSession.businesses = [lifecycleBusiness({ role: 'admin', archivedAt: '2026-12-07', localAvailable: false })];
  mockArchiveBusiness.mockRejectedValue(new Error('private-provider-body'));
  await act(async () => root.render(React.createElement(MyBusinessesScreen)));
  expect(button('openBusiness')).toBeUndefined();
  expect(button('openCloudHistory')).toBeUndefined();
  await click('restoreBusiness');
  expect(mockArchiveBusiness).not.toHaveBeenCalled();
  await fill('lifecycleReason', 'Reopened'); await click('confirmRestore');
  expect(mockArchiveBusiness).toHaveBeenCalledWith('business-one', false, 'Reopened');
  expect(container.querySelector('[role="dialog"]')).not.toBeNull();
  expect(container.textContent).toContain('operationFailed');
  expect(container.textContent).not.toContain('private-provider-body');
});
test('an inactive local business can request a cloud archive after confirmation', async () => {
  mockSession.businesses = [lifecycleBusiness({ localAvailable: true })];
  await act(async () => root.render(React.createElement(MyBusinessesScreen)));
  expect(button('archiveBusiness').disabled).toBe(false);
  await click('archiveBusiness');
  expect(mockArchiveBusiness).not.toHaveBeenCalled();
  await fill('lifecycleReason', 'Closed'); await click('confirmArchive');
  expect(mockArchiveBusiness).toHaveBeenCalledWith('business-one', true, 'Closed');
});

test('business setup shows progress only while checking the saved operation', async () => {
  let finish;
  mockLoadPending.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await act(async () => root.render(React.createElement(CreateBusinessScreen)));
  expect(container.querySelector('[role="progressbar"]').textContent).toBe('checkingPendingBusiness');
  expect(button('createBusiness').disabled).toBe(true);
  expect(button('createBusiness').getAttribute('aria-busy')).toBe('false');
  await act(async () => finish(null));
  expect(container.querySelector('[role="progressbar"]')).toBeNull();
  expect(container.querySelector('input[aria-label="businessName"]').disabled).toBe(false);
});
