/* global jest, test, expect, beforeEach, afterEach */
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<div id="root"></div>');
global.window = dom.window;
global.document = dom.window.document;
global.IS_REACT_ACT_ENVIRONMENT = true;
const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
const mockLoad = jest.fn();
const mockSave = jest.fn();
const mockRefresh = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({ router: { replace: mockReplace }, useFocusEffect: callback => require('react').useEffect(callback, [callback]) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en' } }) }));
jest.mock('@/database/ids', () => ({ newUuid: jest.fn() }));
jest.mock('@/stores/uiStore', () => ({ toast: { success: jest.fn() } }));
jest.mock('@/hooks/useData', () => ({
  useData: () => ({ business: { id: 'business', currency: 'PKR' }, units: [], categories: [] }),
  useDataActions: () => ({ refresh: mockRefresh }),
}));
jest.mock('@/services/masterDataService', () => ({ getCatalogEditorItem: mockLoad, createOrUpdateCatalogItem: mockSave }));
jest.mock('@/components/ui', () => {
  const h = require('react').createElement;
  return {
    ScreenContainer: ({ children, footer }) => h('div', null, children, footer), StickyFooter: 'footer',
    AppText: ({ children }) => children, AppHeader: () => null, SectionHeader: ({ title }) => title,
    AppTextInput: ({ label }) => label, SelectField: ({ label }) => label,
    LoadingState: ({ label }) => h('progress', null, label),
    AppButton: ({ label, disabled, onPress }) => h('button', { disabled, onClick: onPress }, label),
  };
});
const { ServiceEditorScreen } = require('./ServiceEditorScreen');
const container = document.getElementById('root');
let root;
beforeEach(() => {
  jest.resetAllMocks();
  let sequence = 0;
  require('@/database/ids').newUuid.mockImplementation(() => `operation-${++sequence}`);
  root = createRoot(container);
});
afterEach(() => act(() => root.unmount()));
const click = () => container.querySelector('button').click();

test('retry shows loading, hides exceptions and never reposts a saved service', async () => {
  const failure = new Error('private detail');
  let finish;
  mockLoad.mockRejectedValueOnce(failure).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => root.render(React.createElement(ServiceEditorScreen, { id: 'service' })));
  expect(container.textContent).toContain('Reload service');
  expect(container.textContent).not.toContain(failure.message);
  await act(async () => click());
  expect(container.querySelector('progress')).not.toBeNull();
  expect(container.textContent).not.toContain('Could not load');
  await act(async () => finish({ itemType: 'service', name: 'Repair', unitId: 'hour', retailPriceMinor: 100 }));
  mockSave.mockRejectedValueOnce(failure).mockResolvedValueOnce('service');
  mockRefresh.mockRejectedValueOnce(failure).mockResolvedValueOnce(undefined);
  await act(async () => { click(); click(); });
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(container.textContent).not.toContain(failure.message);
  await act(async () => click());
  expect(container.querySelector('footer').textContent).toContain('Reload saved service');
  expect(container.textContent).not.toContain(failure.message);
  await act(async () => click());
  expect(mockSave.mock.calls.map(call => call[3])).toEqual(['operation-1', 'operation-1']);
  expect(mockRefresh).toHaveBeenCalledTimes(2);
  expect(mockReplace).toHaveBeenCalledWith('/services');
});

test('an exact rate survives editing and a late refresh does not redirect after leaving', async () => {
  let finish;
  mockLoad.mockResolvedValueOnce({ itemType: 'service', name: 'Repair', unitId: 'hour', retailPriceMinor: 9007199254740990 });
  mockSave.mockResolvedValueOnce('service');
  mockRefresh.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => root.render(React.createElement(ServiceEditorScreen, { id: 'service' })));
  await act(async () => click());
  expect(mockSave.mock.calls[0][1].retailPriceMinor).toBe(9007199254740990);
  await act(async () => root.render(null));
  await act(async () => finish());
  expect(mockReplace).not.toHaveBeenCalled();
});

test('unavailable references get safe recovery guidance', async () => {
  const { DomainError } = require('@/domain/errors');
  mockLoad.mockResolvedValueOnce({ itemType: 'service', name: 'Repair', unitId: 'hour' });
  mockSave.mockRejectedValueOnce(new DomainError('CROSS_BUSINESS_REFERENCE', 'private detail'));
  await act(async () => root.render(React.createElement(ServiceEditorScreen, { id: 'service' })));
  await act(async () => click());
  expect(container.textContent).toContain('no longer available');
  expect(container.textContent).not.toContain('private detail');
});
