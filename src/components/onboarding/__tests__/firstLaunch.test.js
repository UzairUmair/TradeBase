const { beforeEach, afterEach, expect, test } = require('@jest/globals');
/* global jest */
jest.mock('lucide-react-native', () => ({ ChevronDown: () => null, ChevronUp: () => null }));
const { JSDOM } = require('jsdom');
const mockDOM = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:8081/' });
global.window = mockDOM.window;
global.document = mockDOM.window.document;
global.HTMLInputElement = mockDOM.window.HTMLInputElement;
global.Event = mockDOM.window.Event;
const React = require('react');
const { createRoot } = require('react-dom/client');
const { act } = React;

const mockState = { activeBusinessId: 'existing', language: 'en', setActiveBusiness: jest.fn(), setStartupState: jest.fn(), setLanguage: jest.fn() };
const mockDataset = { business: { id: 'created' }, customers: [], products: [], services: [], invoices: [] };
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({ router: { replace: jest.fn(), push: jest.fn(), back: jest.fn() } }));
jest.mock('react-native', () => ({ StyleSheet: { create: value => value }, View: ({ children }) => require('react').createElement('div', null, children) }));
jest.mock('@/components/brand/BrandMotion', () => ({ Ribbons: () => null }));
jest.mock('@/components/brand', () => ({ Logo: () => null }));
jest.mock('@/theme', () => ({ spacing: { sm: 8, md: 12, lg: 16, '3xl': 32 } }));
jest.mock('@/stores/experienceStore', () => ({
  useExperienceStore: require('zustand').create(set => ({
    dismissedHints: [],
    dismissHint: jest.fn(async key => set(state => ({ dismissedHints: [...state.dismissedHints, key] }))),
  })),
}));
jest.mock('@/stores/appStore', () => ({ useAppStore: Object.assign(selector => selector(mockState), { getState: () => mockState }) }));
jest.mock('@/stores/dataStore', () => ({ useDataStore: { getState: () => ({ replaceDataset: mockReplace }) } }));
jest.mock('@/hooks/useData', () => ({
  useBusiness: () => ({ name: 'Existing business', currency: 'PKR', defaultTaxRate: 0, financialYearStart: '01-01', invoicePrefix: 'INV' }),
  useData: () => mockDataset,
}));
jest.mock('@/services/businessService', () => ({ createBusiness: jest.fn(), updateBusiness: jest.fn(), listBusinesses: jest.fn() }));
jest.mock('@/repositories/localDatasetRepository', () => ({ loadDataset: jest.fn() }));
jest.mock('@/components/attachments/EntityAttachmentImages', () => ({ EntityAttachmentImages: () => null }));
jest.mock('@/components/settings/BusinessLogoField', () => ({ BusinessLogoField: () => null }));
jest.mock('@/components/ui', () => {
  const React = require('react');
  const wrapper = ({ children }) => React.createElement('section', null, children);
  return {
    ScreenContainer: ({ children, footer }) => React.createElement('main', null, children, footer),
    Avatar: () => null, AppHeader: () => null, Card: wrapper, StickyFooter: wrapper,
    AppText: ({ children }) => React.createElement('p', null, children),
    AppButton: ({ label, onPress, disabled, loading }) => React.createElement('button', { disabled: disabled || loading, onClick: onPress }, label),
    OptionRow: ({ label, onPress, selected }) => React.createElement('button', { onClick: onPress, 'aria-pressed': selected }, label),
    AppTextInput: ({ label, value, onChangeText, editable }) => React.createElement('input', {
      'aria-label': label, value: value ?? '', disabled: editable === false, onChange: event => onChangeText(event.target.value),
    }),
    SelectField: ({ label, value, options, onChange, disabled }) => React.createElement('select', {
      'aria-label': label, value, disabled, onChange: event => onChange(event.target.value),
    }, options.map(option => React.createElement('option', { key: option.value, value: option.value }, option.label))),
  };
});

const { BusinessSetupScreen } = require('@/components/settings/BusinessSetupScreen');
const { WelcomeScreen } = require('../WelcomeScreen');
const { GettingStartedChecklist } = require('../GettingStartedChecklist');
const i18n = require('@/localization').default;
const { createBusiness, updateBusiness, listBusinesses } = require('@/services/businessService');
const { loadDataset } = require('@/repositories/localDatasetRepository');
const { router } = require('expo-router');
const { useExperienceStore } = require('@/stores/experienceStore');
let container;
let root;
const button = label => [...container.querySelectorAll('button')].find(node => node.textContent === label);
const input = label => container.querySelector(`input[aria-label="${label}"]`);
const fill = async (label, value) => act(async () => {
  const node = input(label);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, value);
  node.dispatchEvent(new Event('input', { bubbles: true }));
});
const click = async label => act(async () => button(label).click());
const render = async (Component = BusinessSetupScreen, props = {}) => act(async () => root.render(React.createElement(Component, props)));

beforeEach(async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  jest.clearAllMocks();
  useExperienceStore.setState({ dismissedHints: [] });
  mockState.activeBusinessId = 'existing';
  mockDataset.business = { id: 'created' };
  mockDataset.customers = []; mockDataset.products = []; mockDataset.services = []; mockDataset.invoices = [];
  createBusiness.mockResolvedValue({ id: 'created', name: 'Corner shop' });
  loadDataset.mockResolvedValue(mockDataset);
  updateBusiness.mockResolvedValue(undefined);
  listBusinesses.mockResolvedValue([{ id: 'existing' }]);
  await i18n.changeLanguage('en');
  container = document.createElement('div'); document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

test('name and selected currency create a business and only open dashboard after loading', async () => {
  await render();
  expect(container.querySelectorAll('input')).toHaveLength(1);
  expect(input('Phone')).toBeNull();
  await click('Create business');
  expect(createBusiness).not.toHaveBeenCalled();
  expect(container.textContent).toContain('Enter your business name');
  await fill('Business name', 'Corner shop');
  const select = container.querySelector('select');
  await act(async () => { select.value = 'USD'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await click('Create business');
  expect(createBusiness).toHaveBeenCalledWith(expect.objectContaining({ name: 'Corner shop', currencyCode: 'USD', invoicePrefix: 'INV', defaultTaxRateBps: 0, fiscalYearStart: '01-01' }));
  expect(mockReplace).toHaveBeenCalledWith('created', mockDataset);
  expect(mockState.setActiveBusiness).toHaveBeenCalledWith('created');
  expect(mockState.setStartupState).toHaveBeenCalledWith('ready');
  expect(router.replace).toHaveBeenCalledWith('/(tabs)');
});

test('post-commit load failure retries the saved business without creating a duplicate', async () => {
  loadDataset.mockRejectedValueOnce(new Error('Could not read dataset'));
  await render(); await fill('Business name', 'Corner shop'); await click('Create business');
  expect(router.replace).not.toHaveBeenCalled();
  expect(mockState.setStartupState).not.toHaveBeenCalled();
  expect(input('Business name').disabled).toBe(true);
  await click('Open saved business');
  expect(createBusiness).toHaveBeenCalledTimes(1);
  expect(loadDataset).toHaveBeenCalledTimes(2);
  expect(router.replace).toHaveBeenCalledWith('/(tabs)');
});

test('optional details retain entries when collapsed and validate before commit', async () => {
  await render(); await fill('Business name', 'Corner shop');
  await click('Contact details (optional)'); await fill('Phone', '03001234567');
  await click('Contact details (optional)');
  await click('Invoice and tax settings (optional)'); await fill('Default tax (%)', '101');
  await click('Invoice and tax settings (optional)'); await click('Create business');
  expect(input('Default tax (%)')).not.toBeNull();
  expect(createBusiness).not.toHaveBeenCalled();
  await fill('Default tax (%)', ''); await fill('Invoice prefix', ''); await fill('Financial year start (MM-DD)', '');
  await click('Create business');
  expect(createBusiness).toHaveBeenCalledWith(expect.objectContaining({ phone: '03001234567', defaultTaxRateBps: 0, invoicePrefix: 'INV', fiscalYearStart: '01-01' }));
});

test('pending creation blocks repeat taps', async () => {
  let finish;
  createBusiness.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await render(); await fill('Business name', 'Corner shop'); await click('Create business');
  await click('Create business');
  expect(createBusiness).toHaveBeenCalledTimes(1);
  expect(router.replace).not.toHaveBeenCalled();
  await act(async () => finish({ id: 'created' }));
  expect(router.replace).toHaveBeenCalledWith('/(tabs)');
});

test('editing preserves currency, updates the existing business and returns after reload', async () => {
  await render(BusinessSetupScreen, { edit: true });
  expect(container.querySelector('select')).toBeNull();
  expect(input('Phone')).not.toBeNull();
  await fill('Business name', 'Renamed business'); await click('Save business profile');
  expect(createBusiness).not.toHaveBeenCalled();
  expect(updateBusiness).toHaveBeenCalledWith('existing', expect.objectContaining({ name: 'Renamed business' }), undefined, undefined);
  expect(mockReplace).toHaveBeenCalledWith('existing', mockDataset);
  expect(router.back).toHaveBeenCalledTimes(1);
});

test('editing refuses to save if the active business changed while the form was open', async () => {
  await render(BusinessSetupScreen, { edit: true });
  mockState.activeBusinessId = 'another';
  await render(BusinessSetupScreen, { edit: true }); await click('Save business profile');
  expect(updateBusiness).not.toHaveBeenCalled();
  expect(container.textContent).toContain('The active business changed');
});

test('welcome offers direct setup, existing restore and the stored language preference', async () => {
  await render(WelcomeScreen); await click('Get started');
  expect(router.push).toHaveBeenCalledWith('/(setup)/business-profile');
  await click('Restore existing business');
  expect(router.push).toHaveBeenCalledWith('/backup/restore');
  await click('اردو'); expect(mockState.setLanguage).toHaveBeenCalledWith('ur');
  await act(async () => { await i18n.changeLanguage('ur'); });
  expect(button('شروع کریں')).toBeDefined();
  expect(container.textContent).not.toContain('foundation.');
});

test('dashboard reminder can be dismissed across remounts and is scoped by business', async () => {
  mockDataset.business = { id: 'checklist-a' };
  await render(GettingStartedChecklist); await click('Maybe later');
  expect(useExperienceStore.getState().dismissHint).toHaveBeenCalledWith('setup:checklist-a');
  expect(container.textContent).toBe('');
  await render(WelcomeScreen); await render(GettingStartedChecklist);
  expect(container.textContent).toBe('');
  mockDataset.business = { id: 'checklist-b' };
  await render(GettingStartedChecklist);
  expect(button('Add a customer (optional)')).toBeDefined();
  expect(button('Add your business details')).toBeUndefined();
  await click('Create your first bill');
  expect(router.push).toHaveBeenCalledWith('/invoices/new');
});

test('first-launch actions put product then bill before optional customer without a profile step', async () => {
  await render(GettingStartedChecklist);
  expect([...container.querySelectorAll('button')].map(node => node.textContent)).toEqual([
    'Add your first product or service', 'Create your first bill', 'Add a customer (optional)', 'Maybe later',
  ]);
  expect(container.textContent).not.toContain('business details');
  await click('Add your first product or service');
  expect(router.push).toHaveBeenLastCalledWith('/products/new');
  await click('Add a customer (optional)');
  expect(router.push).toHaveBeenLastCalledWith('/customers/new');
});

test.each(['products', 'services'])('catalog and bill complete the reminder without a customer or profile (%s)', async catalog => {
  mockDataset[catalog] = [{ id: 'first-item' }];
  await render(GettingStartedChecklist);
  expect(button('Add your first product or service')).toBeUndefined();
  expect(button('Create your first bill')).toBeDefined();
  expect(button('Add a customer (optional)')).toBeDefined();
  mockDataset.invoices = [{ id: 'first-bill' }];
  await render(GettingStartedChecklist);
  expect(container.textContent).toBe('');
  expect(useExperienceStore.getState().dismissHint).not.toHaveBeenCalled();
});

test('checklist renders translated Urdu product, bill and optional customer actions', async () => {
  await i18n.changeLanguage('ur');
  await render(GettingStartedChecklist);
  expect([...container.querySelectorAll('button')].map(node => node.textContent)).toEqual([
    'اپنی پہلی پروڈکٹ یا سروس شامل کریں', 'اپنا پہلا بل بنائیں', 'گاہک شامل کریں (اختیاری)', 'بعد میں',
  ]);
  expect(container.textContent).not.toContain('کاروباری معلومات شامل کریں');
  expect(container.textContent).not.toContain('foundation.');
});

test('failed checklist preference write leaves a visible reminder and offers retry', async () => {
  useExperienceStore.getState().dismissHint.mockRejectedValueOnce(new Error('disk busy'));
  await render(GettingStartedChecklist); await click('Maybe later');
  expect(container.textContent).toContain('Could not save this preference. Try again.');
  expect(button('Maybe later').disabled).toBe(false);
  await click('Maybe later');
  expect(container.textContent).toBe('');
});
