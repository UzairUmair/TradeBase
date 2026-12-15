export const invoiceTemplates = [
  { id: 'corporate_blue', name: 'Corporate Blue', accent: '#12396a', tint: '#d9ecfa', layout: 'corporate' },
  { id: 'modern_minimal', name: 'Modern Minimal', accent: '#08695e', tint: '#e6f3f0', layout: 'minimal' },
  { id: 'emerald_sidebar', name: 'Emerald Sidebar', accent: '#075b40', tint: '#dcefe3', layout: 'sidebar' },
  { id: 'editorial_serif', name: 'Editorial Serif', accent: '#861733', tint: '#f6edf0', layout: 'editorial' },
  { id: 'graphite_ledger', name: 'Graphite Ledger', accent: '#242424', tint: '#ebebeb', layout: 'ledger' },
  { id: 'swiss_coral', name: 'Swiss Coral', accent: '#b74635', tint: '#faeee9', layout: 'swiss' },
  { id: 'copper_boutique', name: 'Copper Boutique', accent: '#8b4c34', tint: '#f6ece6', layout: 'copper' },
  { id: 'soft_indigo', name: 'Soft Indigo', accent: '#464686', tint: '#eeedf9', layout: 'indigo' },
  { id: 'urdu_english', name: 'Urdu / English', accent: '#08746a', tint: '#d9f0eb', layout: 'bilingual' },
  { id: 'olive_compact', name: 'Olive Compact', accent: '#50612e', tint: '#e8ecd9', layout: 'olive' },
].map(template => ({ ...template, version: 1 as const })) as readonly InvoiceTemplateDefinition[];

export type InvoiceTemplateId = 'corporate_blue' | 'modern_minimal' | 'emerald_sidebar' | 'editorial_serif' | 'graphite_ledger'
  | 'swiss_coral' | 'copper_boutique' | 'soft_indigo' | 'urdu_english' | 'olive_compact';

interface InvoiceTemplateDefinition {
  id: InvoiceTemplateId;
  name: string;
  accent: string;
  tint: string;
  layout: string;
  version: 1;
}

export const defaultInvoiceTemplate: InvoiceTemplateId = 'modern_minimal';
export const invoiceTemplate = (id: unknown) => invoiceTemplates.find(template => template.id === id)
  ?? invoiceTemplates.find(template => template.id === defaultInvoiceTemplate)!;

export type InvoicePrintLine = { name: string; unit?: string; quantity: number; price: number; amount: number };
export type InvoicePrintModel = {
  business: string; businessDetails: string; customer: string; customerDetails: string;
  number: string; issued: string; due?: string; terms?: string; notes?: string; currency: string;
  status?: 'draft' | 'cancelled' | 'paid' | 'partial' | 'overdue' | 'unpaid';
  lines: readonly InvoicePrintLine[];
  subtotal: number; discount: number; tax: number; charges: number; total: number;
  paid?: number; balance?: number; asOf?: string; logo?: string | null; demo?: boolean;
  language: 'en' | 'ur'; brand: boolean; currentProfiles?: boolean;
};

const labels = {
  invoice: ['Invoice', 'انوائس'], bill: ['Bill to', 'بل بنام'], issue: ['Issue date', 'تاریخِ اجرا'],
  due: ['Due date', 'ادائیگی کی آخری تاریخ'], terms: ['Payment terms', 'ادائیگی کی شرائط'],
  desc: ['Description', 'تفصیل'], qty: ['Qty', 'مقدار'], price: ['Unit price', 'فی یونٹ قیمت'], amount: ['Amount', 'رقم'],
  subtotal: ['Subtotal', 'ذیلی مجموعہ'], discount: ['Discount', 'رعایت'], tax: ['Tax', 'ٹیکس'], charges: ['Shipping and charges', 'ترسیل اور دیگر اخراجات'],
  total: ['Invoice total', 'بل کی کل رقم'], paid: ['Amount paid', 'ادا شدہ رقم'], balance: ['Balance due', 'بقایا رقم'],
  notes: ['Notes', 'نوٹس'], asOf: ['Payment information as of', 'ادائیگی کی معلومات بتاریخ'],
  thank: ['Thank you for your business.', 'آپ کے اعتماد کا شکریہ۔'], page: ['Page', 'صفحہ'],
  currency: ['All amounts in', 'تمام رقوم اس کرنسی میں ہیں'], continued: ['Continued', 'جاری'],
  draft: ['Draft', 'مسودہ'], cancelled: ['Cancelled', 'منسوخ'], unpaid: ['Unpaid', 'غیر ادا شدہ'],
  partial: ['Partially paid', 'جزوی ادائیگی'], overdue: ['Overdue', 'واجب الادا'], settled: ['Paid', 'ادا شدہ'],
  profiles: ['Business and customer details reflect saved profiles.', 'کاروبار اور گاہک کی تفصیلات محفوظ پروفائل کے مطابق ہیں۔'],
} as const;
const esc = (value: string) => value.replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
const money = new Intl.NumberFormat('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const quantity = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 3 });
const bidi = (value: string) => '<bdi dir="auto">' + esc(value) + '</bdi>';
const numeric = (value: string) => '<bdi dir="ltr">' + esc(value) + '</bdi>';

type PrintRow = { text: string; line?: InvoicePrintLine };
type PrintPage = { rows: PrintRow[]; notes: string[]; totals: boolean };

function wrap(value: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of value.split(/\r?\n/)) {
    let rest = Array.from(paragraph);
    while (rest.length > width) {
      let end = rest.slice(0, width + 1).lastIndexOf(' ');
      if (end < width / 2) end = width;
      lines.push(rest.slice(0, end).join(''));
      rest = rest.slice(end);
      if (rest[0] === ' ') rest.shift();
    }
    lines.push(rest.join(''));
  }
  return lines;
}

function paginate(model: InvoicePrintModel, narrow: boolean): PrintPage[] {
  const pages: PrintPage[] = [{ rows: [], notes: [], totals: false }];
  let page = pages[0]!;
  let remaining = narrow ? 26 : 28;
  const add = (cost: number) => {
    if (cost > remaining) {
      page = { rows: [], notes: [], totals: false };
      pages.push(page);
      remaining = 34;
    }
    remaining -= cost;
  };
  for (const line of model.lines) {
    const chunks = wrap(line.name, narrow ? 27 : 39);
    chunks.forEach((text, index) => {
      add(index === 0 ? (line.unit ? 3 : 2) : 1);
      page.rows.push(index ? { text } : { text, line });
    });
  }
  for (const note of model.notes ? wrap(model.notes, 55) : []) {
    add(page.notes.length ? 1 : 3);
    page.notes.push(note);
  }
  add(12);
  page.totals = true;
  return pages;
}

const styles = `
@page{size:A4;margin:0}
*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff}
body{font:15px/1.34 Arial,NotoUrdu,sans-serif;color:#161923;font-variant-numeric:tabular-nums;print-color-adjust:exact;-webkit-print-color-adjust:exact}
h1,h2,p{margin:0}bdi{unicode-bidi:isolate}strong{font-weight:700}
.sheet{width:209.8mm;height:296.6mm;padding:10mm;display:flex;flex-direction:column;break-after:page;overflow-wrap:anywhere;background:white}
.sheet:last-child{break-after:auto}
.business h2{font-size:26px;line-height:1.12;margin-bottom:5px}
.business img{display:block;max-width:125px;width:auto;max-height:45px;object-fit:contain;margin-bottom:7px}
.identity h1{color:var(--accent);font-size:63px;font-weight:800;line-height:1.02;text-transform:uppercase}
.number{font-size:20px;font-weight:700;display:block;margin-top:6px}.status{color:var(--accent);font-weight:800;display:inline-block;margin-top:7px;text-transform:uppercase}
.flex{display:flex;justify-content:space-between;gap:22px}.flex>*{min-width:0}.right{text-align:right}.right img{margin-left:auto}
.rule{border-bottom:2px solid var(--accent);padding-bottom:16px;margin-bottom:15px}
.meta{display:flex;gap:18px;margin:16px 0}.meta>*{flex:1;min-width:0}.identity+.meta{margin-top:18px}
.fields{display:flex;gap:13px}.fields>*{flex:1}.cap{color:var(--accent);font-size:13px;font-weight:bold;text-transform:uppercase;display:block}.customer strong{font-size:18px}
.details{white-space:pre-line;color:inherit}.currency{margin:13px 0 8px;font-size:13px}
table{width:100%;table-layout:fixed;border-collapse:collapse}thead{background:var(--tint);color:var(--accent)}
th,td{padding:6px 7px;text-align:right;border-bottom:1px solid #d1d5d7}th:first-child,td:first-child{text-align:left}
th:first-child{width:45%}th:nth-child(2){width:11%}th:nth-child(3){width:20%}th:nth-child(4){width:24%}
td small{display:block;color:#555}td:nth-child(n+2){font-size:14px;white-space:nowrap}
.tail{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.12fr);gap:22px;margin-top:18px;align-items:start}.notes{white-space:pre-wrap}
.sum>div{display:flex;justify-content:space-between;gap:8px;padding:4px 8px}.sum>div strong:last-child,.money{white-space:nowrap}
.sum .total{border-top:1px solid #ccc;font-weight:bold}.balance{background:var(--tint);color:var(--accent);padding:9px;font-weight:bold;margin-top:5px}
.balance .money{display:block;font-size:28px;line-height:1.15}.asof,.muted{font-size:11px;color:#4c5058;margin-top:4px}
.thank{color:var(--accent);margin-top:14px;font-weight:bold}.footer{margin-top:auto;border-top:1px solid var(--accent);display:flex;justify-content:space-between;gap:8px;padding-top:8px;font-size:11px}
.cont{border-bottom:2px solid var(--accent);font-weight:bold;padding-bottom:10px;display:flex;justify-content:space-between;gap:14px}.demo{font-size:11px;font-weight:700;letter-spacing:.09em;margin-bottom:5px}
.ur{font-family:NotoUrdu,Arial,sans-serif;line-height:1.45}.label-ur{display:block}.ur-head{display:block;font-size:.66em;line-height:1.2}
.corporate .business{background:#102e58;color:#fff;text-align:center;padding:14px}.corporate img,.ledger img,.copper img{margin-inline:auto}.corporate .identity,.ledger .identity,.copper .identity{text-align:center;margin:14px 0}
.corporate .identity h1,.ledger .identity h1,.copper .identity h1{font-size:49px}.corporate .status,.sidebar .status,.olive .status{background:var(--tint);padding:4px 11px;border-radius:5px}
.corporate .fields{background:var(--accent);padding:9px 13px;color:#fff}.corporate .fields .cap{color:#fff}.corporate .customer{border:1px solid var(--accent);padding:8px 12px;margin:10px 0}.corporate .sum,.ledger .sum{border:1px solid var(--accent)}.corporate .balance .money,.ledger .balance .money{font-size:23px}
.minimal .identity h1{font-weight:300;color:#161923}.minimal .identity{display:flex;justify-content:space-between;align-items:end;margin-top:20px}.minimal thead,.swiss thead,.editorial thead,.copper thead{background:white}.minimal th{color:#161923}.minimal .balance,.swiss .balance{background:white;border-top:2px solid var(--accent);padding-left:0}.minimal .meta>*+*{border-inline-start:1px solid #ccc;padding-inline-start:12px}
.sidebar .columns{display:grid;grid-template-columns:25% minmax(0,1fr);gap:16px}.sidebar aside{border-right:1px solid var(--accent);padding-right:12px}.sidebar aside>*+*{margin-top:15px}.sidebar aside .fields{display:grid;gap:9px}.sidebar .identity h1{font-size:58px}.sidebar .status{background:var(--accent);color:#fff}.sidebar .tail{display:block}.sidebar .totals{margin-top:12px}
.editorial,.copper{font-family:Georgia,NotoUrdu,serif}.editorial .identity h1{font-size:77px;color:#151515}.editorial .balance{background:white;border-top:4px double var(--accent);padding-left:0}.editorial .meta .fields{display:grid;gap:4px}
.ledger .business{text-align:center;border-bottom:1px solid #555;padding-bottom:10px;font-family:Georgia,NotoUrdu,serif}.ledger .identity h1{font-family:Georgia,NotoUrdu,serif}.ledger .status{border:1px solid #444;padding:3px 10px}.ledger .meta{gap:0;border:1px solid #777}.ledger .meta>*{padding:8px 12px}.ledger .fields{display:grid;border-left:1px solid #777;gap:3px}.ledger th,.ledger td{border:1px solid #8a8a8a}.ledger .balance{border:1px solid #333}
.swiss .rule{border-bottom-width:4px}.swiss .identity h1{font-size:79px;font-weight:900}.swiss .tail{grid-template-columns:1.1fr 1fr}.swiss .balance .money{font-size:37px}.swiss .notes{margin-top:13px}
.copper .business{text-align:center;border-bottom:1px solid var(--accent);padding-bottom:12px;color:var(--accent)}.copper .business h2{letter-spacing:.13em;text-transform:uppercase}.copper .identity h1{letter-spacing:.10em}.copper td{border-bottom-style:dotted}.copper .triplet{display:grid;grid-template-columns:1fr 1fr 1.25fr;border-block:1px solid var(--accent);text-align:center;margin:11px 0}.triplet div{padding:8px}.triplet div+div{border-left:1px solid var(--accent)}.triplet strong{font-size:21px}.copper .thank{font-style:italic}
.indigo .meta>*{background:var(--tint);border-radius:10px;padding:11px}.indigo .fields{display:grid;gap:4px}.indigo .table-frame{border:1px solid #bab9d8;border-radius:9px;overflow:hidden}.indigo .totals{background:var(--tint);padding:10px;border-radius:10px}.indigo .balance{background:var(--accent);color:white;border-radius:5px}
.bilingual .rule{border-top:2px solid var(--accent);padding-top:10px}.bilingual .meta{border-bottom:1px solid var(--accent);padding-bottom:10px}.bilingual .meta .fields{display:grid;gap:4px}.bilingual .customer{background:var(--tint);padding:10px}.bilingual .status{background:var(--tint);padding:5px 10px}
.bilingual .identity h1{font-size:43px}.bilingual .ur{line-height:1.1}.bilingual .meta{margin:8px 0}.bilingual .rule{padding-bottom:8px;margin-bottom:3px}.bilingual th,.bilingual td{padding-block:4px}.bilingual .sum>div{padding-block:2px}.bilingual .tail{margin-top:10px}.bilingual .currency{margin-top:6px}.olive .identity h1{font-size:52px}.olive .business{margin-top:8px}.olive .top-balance{border:2px solid var(--accent);border-radius:10px;padding:9px;min-width:37%}.olive .top-balance .balance{margin:0;background:white}.olive tr:nth-child(even){background:#f4f5f2}.olive .thank{background:var(--tint);text-align:center;padding:8px}
@media screen{body.preview{background:#e8eceb}.preview .sheet{margin:0 auto 10px}}
`;

export function renderInvoice(model: InvoicePrintModel, id: InvoiceTemplateId, options: { font?: string; preview?: boolean } = {}) {
  if (!model.number.trim() || !/^[A-Z]{3}$/.test(model.currency) ||
    [model.subtotal, model.discount, model.tax, model.charges, model.total, model.paid ?? 0, model.balance ?? 0,
      ...model.lines.flatMap(line => [line.quantity, line.price, line.amount])].some(value => !Number.isFinite(value))) {
    throw new Error('Invoice data is incomplete.');
  }
  const template = invoiceTemplate(id);
  const pages = paginate(model, template.layout === 'sidebar');
  const both = template.layout === 'bilingual';
  const label = (key: keyof typeof labels) => {
    const [en, ur] = labels[key];
    const local = '<span class="ur label-ur" dir="rtl">' + ur + '</span>';
    return both ? local + en : model.language === 'ur' ? local : en;
  };
  const logo = model.logo && model.logo.length <= 1_333_420 && /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/]+={0,2}$/i.test(model.logo)
    ? '<img alt="" src="' + esc(model.logo) + '">' : '';
  const business = '<div class="business">' + logo + '<h2>' + bidi(model.business) + '</h2><p class="details">' + bidi(model.businessDetails) + '</p></div>';
  const status = model.status ? '<div class="status">' + label(model.status === 'paid' ? 'settled' : model.status) + '</div>' : '';
  const identity = (withStatus = true) => '<div class="identity"><h1>' + label('invoice') + '</h1><span class="number">' + numeric(model.number) + '</span>' + (withStatus ? status : '') + '</div>';
  const field = (key: 'issue' | 'due' | 'terms', value?: string) => value ? '<div><span class="cap">' + label(key) + '</span>' + bidi(value) + '</div>' : '';
  const fields = '<div class="fields">' + field('issue', model.issued) + field('due', model.due) + field('terms', model.terms) + '</div>';
  const customer = '<div class="customer"><span class="cap">' + label('bill') + '</span><strong>' + bidi(model.customer) + '</strong><p class="details">' + bidi(model.customerDetails) + '</p></div>';
  const meta = '<div class="meta">' + (both ? fields + customer : customer + fields) + '</div>';
  const formatted = (value: number) => numeric(money.format(value));
  const currencyValue = (value: number) => numeric(model.currency + ' ' + money.format(value));
  const balance = model.balance === undefined ? '' : '<div class="balance">' + label('balance') + '<span class="money">' + currencyValue(model.balance) + '</span></div>';
  const asOf = model.asOf ? '<div class="asof">' + label('asOf') + ' ' + numeric(model.asOf) + '</div>' : '';
  const pair = (key: keyof typeof labels, value: number, cls = '') => '<div class="' + cls + '"><span>' + label(key) + '</span><strong>' + formatted(value) + '</strong></div>';
  const totals = '<div class="totals"><div class="sum">' + pair('subtotal', model.subtotal) + (model.discount ? pair('discount', -model.discount) : '') +
    (model.tax ? pair('tax', model.tax) : '') + (model.charges ? pair('charges', model.charges) : '') + pair('total', model.total, 'total') +
    (model.paid === undefined ? '' : pair('paid', model.paid)) + '</div>';
  const thank = '<div class="thank">' + label('thank') + '</div>';
  const triplet = model.paid === undefined || model.balance === undefined ? '' : '<div class="triplet">' +
    ([['total', model.total], ['paid', model.paid], ['balance', model.balance]] as const).map(([key, value]) => '<div><span class="cap">' + label(key) + '</span><strong>' + currencyValue(value) + '</strong></div>').join('') + '</div>';
  const layouts: Record<string, string> = {
    corporate: business + identity() + fields + customer,
    minimal: '<div class="flex">' + business + status + '</div><div class="rule">' + identity(false) + '</div>' + meta,
    sidebar: identity(),
    editorial: '<div class="flex rule">' + identity() + '<div class="right">' + business + '</div></div>' + meta,
    ledger: business + identity() + meta,
    swiss: '<div class="flex rule">' + identity(false) + '<div class="right">' + business + status + '</div></div>' + meta,
    copper: business + identity() + meta,
    indigo: '<div class="flex">' + business + '<div class="right">' + identity() + '</div></div>' + meta,
    bilingual: '<div class="flex rule">' + identity() + '<div class="right">' + business + '</div></div>' + meta,
    olive: '<div class="flex rule"><div>' + identity(false) + business + '</div><div class="top-balance">' + balance + status + asOf + '</div></div>' + meta,
  };
  const renderPage = (page: PrintPage, index: number) => {
    const notes = page.notes.length ? '<div class="notes"><span class="cap">' + label('notes') + '</span>' + page.notes.map(bidi).join('<br>') + '</div>' : '';
    const table = page.rows.length ? '<div class="currency">' + label('currency') + ' ' + numeric(model.currency) + '</div><div class="table-frame"><table><thead><tr>' +
      (['desc', 'qty', 'price', 'amount'] as const).map(key => '<th>' + label(key) + '</th>').join('') + '</tr></thead><tbody>' +
      page.rows.map(({ text, line }) => '<tr><td>' + bidi(text) + (line?.unit ? '<small>' + bidi(line.unit) + '</small>' : '') + '</td><td>' +
        (line ? numeric(quantity.format(line.quantity)) : '') + '</td><td>' + (line ? formatted(line.price) : '') + '</td><td>' +
        (line ? formatted(line.amount) : '') + '</td></tr>').join('') + '</tbody></table></div>' : '';
    const paidTotals = page.totals ? totals + balance + asOf + '</div>' : '';
    const tail = template.layout === 'swiss' && page.totals ? '<div class="tail"><div>' + balance + asOf + '</div>' + totals + '</div></div>' + notes
      : template.layout === 'copper' && page.totals ? '<div class="tail"><div></div>' + totals + '</div></div>' + triplet + asOf + notes
      : page.totals ? '<div class="tail"><div>' + notes + (template.layout !== 'olive' ? thank : '') + '</div>' + paidTotals + '</div>' + (template.layout === 'olive' ? thank : '')
      : notes;
    const continuation = '<div class="cont"><span>' + label('invoice') + ' ' + numeric(model.number) + '</span><span>' + label('continued') + '</span></div>';
    const sidebar = !index && template.layout === 'sidebar';
    return '<article class="sheet ' + template.layout + '" style="--accent:' + template.accent + ';--tint:' + template.tint + '">' +
      (model.demo ? '<div class="demo">SAMPLE • DEMO DATA</div>' : '') +
      (sidebar ? '<div class="columns"><aside>' + business + customer + fields + '</aside><main>' : '') +
      (index ? continuation : layouts[template.layout]) + table + tail + (sidebar ? '</main></div>' : '') +
      '<footer class="footer"><span>' + (model.brand ? 'TradeBase · ' : '') + numeric(model.number) + '</span>' +
      (model.currentProfiles ? '<span>' + label('profiles') + '</span>' : '') + '<span>' + label('page') + ' ' + (index + 1) + ' / ' + pages.length + '</span></footer></article>';
  };
  const font = options.font && /^[a-z0-9+/]+=*$/i.test(options.font) ?
    '@font-face{font-family:NotoUrdu;src:url(data:font/ttf;base64,' + options.font + ') format("truetype");font-weight:100 900}' : '';
  const css = styles + font;
  return {
    pageCount: pages.length,
    html: '<!doctype html><html lang="' + model.language + '"><head><meta charset="utf-8"><meta name="viewport" content="width=794"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:"><title>' +
      esc(model.number) + '</title><style>' + css + '</style></head><body' + (options.preview ? ' class="preview"' : '') + '>' + pages.map(renderPage).join('') + '</body></html>',
  };
}
