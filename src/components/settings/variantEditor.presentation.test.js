/* global jest, test, expect, beforeEach, afterEach */
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<div id="root"></div>');
global.window = dom.window;
global.document = dom.window.document;
global.IS_REACT_ACT_ENVIRONMENT = true;
const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
const mockList = jest.fn(), mockCreate = jest.fn(), mockRefresh = jest.fn();
jest.mock('expo-router', () => ({ router: {} }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en' } }) }));
jest.mock('@/hooks/useData', () => ({
  useData: () => ({ business: { id: 'b' }, products: [{ id: 'p' }, { id: 'q' }] }),
  useDataActions: () => ({ refresh: mockRefresh }),
}));
jest.mock('@/database/ids', () => ({ newUuid: () => 'operation' }));
jest.mock('@/domain/money', () => ({ parseMinorUnits: () => 100 }));
jest.mock('@/services/masterDataService', () => ({ listProductVariants: mockList, createProductVariant: mockCreate }));
jest.mock('@/components/ui', () => {
  const h = require('react').createElement;
  const box = ({ children }) => h('div', null, children);
  return { AppText: box, Card: box, ScreenContainer: box, AppHeader: box, AppTextInput: box, FinancialAmount: box,
    LoadingState: ({ label }) => label,
    AppButton: ({ label, disabled, onPress }) => h('button', { disabled, onClick: onPress }, label) };
});
const { ProductVariantsScreen } = require('./ProductVariantsScreen');
const empty = { available: true, variants: [] };
const host = document.getElementById('root');
let root;
beforeEach(() => { jest.resetAllMocks(); root = createRoot(host); });
afterEach(() => act(() => root.unmount()));
const render = parentId => act(async () => { root.render(React.createElement(ProductVariantsScreen, { parentId })); });
const click = label => act(async () => { [...host.querySelectorAll('button')].find(b => b.textContent === label).click(); });

test('ignores stale reads and only shows empty after valid retry', async () => {
  let finish;
  mockList.mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce({ available: true }).mockResolvedValueOnce(empty);
  await render('p');
  expect(host.textContent).toContain('Loading variants');
  await render('q');
  await act(async () => finish(empty));
  expect(host.textContent).not.toContain('No variants');
  await click('Try again');
  expect(host.textContent).toContain('No variants');
});

test('reload after committed refresh failure never creates twice', async () => {
  const rows = { available: true, variants: [{ id: 'v', parentId: 'p', label: 'Blue', sku: 'S', retailPriceMinor: 100, quantityMilli: 0 }] };
  mockList.mockResolvedValueOnce(empty).mockResolvedValue(rows);
  mockCreate.mockResolvedValue('v');
  mockRefresh.mockRejectedValueOnce(new Error('private detail'));
  await render('p');
  await click('Create variant');
  expect(host.textContent).not.toContain('private detail');
  await click('Reload saved variant');
  expect(mockCreate).toHaveBeenCalledTimes(1);
  expect(mockRefresh).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain('Edit Blue');
});
