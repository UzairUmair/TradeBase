import { invoiceTemplate, invoiceTemplates, renderInvoice } from '../invoicePresentation';
import { sampleInvoice } from '../invoiceSample';

test.each(invoiceTemplates)('$name renders the same posted figures in one page', template => {
  const { html, pageCount } = renderInvoice(sampleInvoice, template.id);
  expect(pageCount).toBe(1);
  expect(html).toContain('TB-2026-0012');
  for (const amount of ['12,500.00', '20,000.00', '1,000.00', '19,000.00', '5,000.00', '14,000.00']) {
    expect(html).toContain(amount);
  }
  expect(html).toContain('class="sheet ' + template.layout);
});

test.each(invoiceTemplates)('$name preserves every line and repeats its invoice number on continuation pages', template => {
  const lines = Array.from({ length: 50 }, (_, index) => ({
    ...sampleInvoice.lines[0]!,
    name: 'Unique line ' + index + ' ' + 'کاروباری سامان '.repeat(15),
  }));
  const { html, pageCount } = renderInvoice({ ...sampleInvoice, lines }, template.id);
  expect(pageCount).toBeGreaterThan(3);
  expect(html.match(/<thead>/g)?.length).toBeGreaterThan(3);
  expect(html).toContain('Page ' + pageCount + ' / ' + pageCount);
  expect(html.match(/12,500\.00/g)).toHaveLength(lines.length);
});

test('invoice text is escaped, sample labels are excluded, and invalid logos cannot open network requests', () => {
  const { html } = renderInvoice({
    ...sampleInvoice, demo: false, business: '<img src=x onerror=alert(1)>',
    logo: 'https://example.invalid/logo.png', notes: 'Payment from A & B',
    status: 'cancelled', paid: undefined, balance: undefined, asOf: undefined,
  }, 'modern_minimal');
  expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  expect(html).toContain('Payment from A &amp; B');
  expect(html).toContain('Cancelled');
  expect(html).not.toMatch(/<img |example\.invalid|SAMPLE • DEMO DATA|Balance due/);
  expect(invoiceTemplate('obsolete').id).toBe('modern_minimal');
});

test('the Urdu design keeps bilingual labels and isolates the invoice number left to right', () => {
  const { html } = renderInvoice({ ...sampleInvoice, language: 'ur' }, 'urdu_english', { font: 'dGVzdA==' });
  expect(html).toContain('انوائس');
  expect(html).toContain('Invoice');
  expect(html).toContain('<bdi dir="ltr">TB-2026-0012</bdi>');
  expect(html).toContain('data:font/ttf;base64,dGVzdA==');
});
