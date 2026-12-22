/* global jest, beforeEach, afterEach, test, expect */
const { JSDOM } = require('jsdom');
const dom = new JSDOM('<div id="root"></div>');
global.window = dom.window;
global.document = dom.window.document;
global.IS_REACT_ACT_ENVIRONMENT = true;
const React = require('react');
const { act } = React;
const { createRoot } = require('react-dom/client');
const mockList = jest.fn();
const mockClose = jest.fn();
jest.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en' } }) }));
jest.mock('@/stores/appStore', () => ({ useAppStore: () => 'business' }));
jest.mock('@/database/ids', () => ({ newUuid: () => 'operation' }));
jest.mock('@/utils/localDate', () => ({ todayLocal: () => '2026-01-01' }));
jest.mock('@/services/postingSupport', () => ({ assertDate: jest.fn() }));
jest.mock('@/services/accountingPeriodService', () => ({
  listAccountingPeriods: mockList, closeAccountingPeriod: mockClose, periodConfirmation: () => 'CONFIRM',
}));
jest.mock('@/components/ui', () => {
  const h = require('react').createElement;
  return {
    Card: 'div', AppText: ({ children }) => h('span', null, children), DateField: ({ label }) => h('button', null, label),
    LoadingState: ({ label }) => label,
    AppButton: ({ label, loading, disabled, onPress }) => h('button', { disabled, onClick: onPress, 'aria-busy': loading }, label),
    AppTextInput: ({ editable, onChangeText }) => h('input', { disabled: !editable, onInput: () => onChangeText('CONFIRM') }),
  };
});
const { AccountingPeriodsPanel } = require('./AccountingPeriodsPanel');
const container = document.getElementById('root');
const button = label => [...container.querySelectorAll('button')].find(node => node.textContent === label);
let root;
beforeEach(() => { jest.clearAllMocks(); root = createRoot(container); });
afterEach(() => act(() => root.unmount()));
const render = () => act(async () => { root.render(React.createElement(AccountingPeriodsPanel)); });

test('only a successful empty list shows the empty state', async () => {
  let fail;
  mockList.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; })).mockResolvedValueOnce([]);
  await render();
  expect(container.textContent).toContain('Loading accounting periods');
  expect(container.textContent).not.toContain('No closed');
  await act(async () => fail(new Error('offline')));
  expect(container.textContent).toContain('Could not load');
  expect(container.textContent).not.toContain('No closed');
  expect(button('Close period')).toBeUndefined();
  await act(async () => button('Try again').click());
  expect(container.textContent).toContain('No closed');
});

test('a failed write exposes a locked retry with the original prepared request', async () => {
  let fail;
  mockList.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
  mockClose.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
  await render();
  expect(button('Start date')).toBeDefined();
  const inputs = [...container.querySelectorAll('input')];
  act(() => inputs.forEach(input => input.dispatchEvent(new window.Event('input', { bubbles: true }))));
  await act(async () => button('Close period').click());
  expect(button('Updating period…').getAttribute('aria-busy')).toBe('true');
  expect(container.textContent).not.toContain('Retry');
  await act(async () => fail(new Error('offline')));
  expect(button('Start date')).toBeUndefined();
  expect(button('End date')).toBeUndefined();
  expect(inputs.every(input => input.disabled)).toBe(true);
  await act(async () => button('Retry saved attempt').click());
  expect(mockClose.mock.calls[1][0]).toBe(mockClose.mock.calls[0][0]);
  expect(container.textContent).toContain('Accounting period updated');
});

test('a failed refresh hides stale rows and retries only the read', async () => {
  mockList.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([{ id: 'period', status: 'closed' }]);
  mockClose.mockResolvedValueOnce(undefined);
  await render();
  act(() => container.querySelectorAll('input').forEach(input => input.dispatchEvent(new window.Event('input', { bubbles: true }))));
  await act(async () => button('Close period').click());
  expect(container.textContent).toContain('Could not load');
  expect(container.textContent).not.toContain('No closed');
  expect(container.textContent).not.toContain('Accounting period updated');
  expect(button('Start a new review')).toBeUndefined();
  await act(async () => button('Try again').click());
  expect(button('Review reopening')).toBeDefined();
  expect(mockClose).toHaveBeenCalledTimes(1);
});
