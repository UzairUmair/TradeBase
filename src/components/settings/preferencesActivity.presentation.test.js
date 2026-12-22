/* global jest, test, expect, beforeEach, afterEach, afterAll */
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<body/>');
global.window = dom.window;
global.document = dom.window.document;
global.IS_REACT_ACT_ENVIRONMENT = true;
const { createElement, act } = require('react');
const { createRoot } = require('react-dom/client');
const mockRead = jest.fn();
const mockSave = jest.fn();
const mockRefresh = jest.fn();
const mockChoose = jest.fn();
const mockFields = {};
let mockId = 0;
jest.mock('@/database/ids', () => ({ newUuid: () => String(++mockId) }));
jest.mock('@/domain/money', () => ({ parseMinorUnits: value => Number(value) * 100 }));
jest.mock('@/services/paymentPreferences', () => ({ storedPaymentMethods: ['cash'] }));
jest.mock('@/services/masterDataService', () => ({ getDocumentPreferences: mockRead, saveDocumentPreferences: mockSave }));
jest.mock('@/hooks/useData', () => ({ useDataActions: () => ({ refresh: mockRefresh }) }));
jest.mock('@/stores/experienceStore', () => ({ useExperienceStore: select => select({ experience: 'simple', setExperience: mockChoose }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: key => key }) }));
jest.mock('react-native', () => ({ View: 'div' }));
jest.mock('@/components/ui', () => ({
  Card: 'div', AppText: ({ children }) => children,
  AppButton: ({ label, disabled, loading, onPress }) => require('react').createElement('button', { disabled, 'aria-busy': !!loading, onClick: onPress }, label),
  AppTextInput: props => { mockFields[props.label === 'Default tax (%)' ? 'tax' : props.label] = props; return null; },
  SelectField: props => { mockFields.method = props; return null; },
}));
const { DocumentPreferencesPanel } = require('./DocumentPreferencesPanel');
const { AppExperiencePanel } = require('./AppExperiencePanel');
let root;
const buttons = () => Array.from(document.querySelectorAll('button'));
const busy = () => buttons().filter(b => b.getAttribute('aria-busy') === 'true').map(b => b.textContent);
const click = index => act(async () => { buttons()[index].click(); });
beforeEach(() => { root = createRoot(document.body); });
afterEach(() => act(() => root.unmount()));
afterAll(() => dom.window.close());

test('reads lock edits and retrying a committed refresh never posts twice', async () => {
  const data = { defaultPaymentMethod: 'cash', defaultTaxRateBps: 100, sequences: [{ documentType: 'invoice', prefix: 'INV', nextNumber: 1, width: 4 }] };
  let finish;
  const pending = () => new Promise(resolve => { finish = resolve; });
  mockRead.mockImplementationOnce(pending).mockImplementationOnce(pending).mockResolvedValue(data);
  await act(async () => root.render(createElement(DocumentPreferencesPanel, { businessId: 'fixture' })));
  expect(document.body.textContent).toContain('Loading preferences');
  expect(busy()).toEqual([]);
  await act(async () => finish(data));
  await click(0);
  expect(busy()).toEqual(['Reload preferences']);
  expect(mockFields.tax.editable).toBe(false);
  expect(mockFields.method.disabled).toBe(true);
  expect(buttons()[1].disabled).toBe(true);
  await act(async () => finish(data));
  mockSave.mockRejectedValueOnce(new Error('retry')).mockImplementationOnce(pending);
  mockRefresh.mockRejectedValueOnce(new Error('refresh')).mockImplementationOnce(pending);
  await click(1);
  await click(1);
  expect(mockSave.mock.calls[1][2]).toBe(mockSave.mock.calls[0][2]);
  expect(busy()).toEqual(['Save preferences']);
  await act(async () => finish());
  expect(mockFields.tax.editable).toBe(false);
  expect(mockFields['invoice prefix'].editable).toBe(false);
  mockRefresh.mockImplementationOnce(pending);
  mockRead.mockRejectedValueOnce(new Error('read'));
  await click(0);
  expect(busy()).toEqual(['Reload preferences']);
  await act(async () => finish());
  await click(1);
  expect(busy()).toEqual(['Reload saved preferences']);
  await act(async () => finish());
  expect(mockSave).toHaveBeenCalledTimes(2);
  expect(mockFields.tax.editable).toBe(true);
  expect(document.body.textContent).toContain('Preferences saved');
  act(() => mockFields.tax.onChangeText('8'));
  expect(document.body.textContent).not.toContain('Preferences saved');
});

test('only the requested experience shows progress', async () => {
  let finish;
  mockChoose.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => root.render(createElement(AppExperiencePanel)));
  await click(1);
  expect(busy()).toEqual(['settings.advanced']);
  expect(buttons().every(b => b.disabled)).toBe(true);
  await act(async () => finish());
  expect(busy()).toEqual([]);
});
