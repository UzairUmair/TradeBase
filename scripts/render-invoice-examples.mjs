import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';
import { invoiceTemplates, renderInvoice } from '../src/services/invoicePresentation.ts';
import { sampleInvoice } from '../src/services/invoiceSample.ts';

const require = createRequire(import.meta.url);
const output = resolve(process.argv[2]);
const chrome = process.argv[3];
const thumbnailDir = process.argv[4];
const font = await readFile(require.resolve('@expo-google-fonts/noto-naskh-arabic/400Regular/NotoNaskhArabic_400Regular.ttf'), 'base64');
await mkdir(output, { recursive: true });
if (thumbnailDir) await mkdir(thumbnailDir, { recursive: true });
const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--disable-gpu'] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 794, height: 1123 });
  const results = [];
  for (const template of invoiceTemplates) {
    for (const long of [false, true]) {
      const id = template.id + (long ? '-multipage' : '');
      const model = long ? { ...sampleInvoice, business: 'Sample Trading Co. — International Wholesale and Distribution', lines: Array.from({ length: 7 }, () => sampleInvoice.lines).flat(), subtotal: 140000, discount: 7000, total: 133000, balance: 128000 } : sampleInvoice;
      const doc = renderInvoice(model, template.id, { font });
      const started = performance.now();
      const source = resolve(output, id + '.html');
      await writeFile(source, doc.html);
      await page.goto(pathToFileURL(source).href);
      await page.evaluate(() => document.fonts.ready);
      const layout = await page.evaluate(() => [...document.querySelectorAll('.sheet')].map(sheet => {
        const foot = sheet.querySelector('footer').getBoundingClientRect();
        return { bottom: foot.bottom - sheet.getBoundingClientRect().bottom, overflow: [...sheet.querySelectorAll('td, h1')].filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent) };
      }));
      if (layout.some(entry => entry.bottom > 0 || entry.overflow.length)) throw new Error('Content exceeded the page for ' + id + ' ' + JSON.stringify(layout));
      const file = await page.pdf({ path: resolve(output, id + '.pdf'), preferCSSPageSize: true, printBackground: true });
      const pages = await page.$$('.sheet');
      if ((!long && pages.length !== 1) || (long && pages.length < 2)) throw new Error('Unexpected pagination for ' + id);
      for (const [index, sheet] of pages.entries()) await sheet.screenshot({ path: resolve(output, id + '-page-' + (index + 1) + '.png') });
      if (!long && thumbnailDir) {
        const png = await readFile(resolve(output, id + '-page-1.png'), 'base64');
        await page.setContent('<img src="data:image/png;base64,' + png + '" width="240" style="display:block">');
        await (await page.$('img')).screenshot({ path: resolve(thumbnailDir, id + '.png') });
      }
      results.push({ id, pages: pages.length, pdfBytes: file.byteLength, generationMs: Math.round(performance.now() - started) });
    }
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2));
  const cards = invoiceTemplates.map(template => '<section><img src="' + template.id + '-page-1.png"><p>' + template.name + '</p></section>');
  const contact = resolve(output, 'contact-sheet.html');
  await writeFile(contact, '<body style="background:#e7eeec;font:18px Arial"><div style="display:grid;grid-template-columns:repeat(5,240px);gap:20px;padding:20px">' + cards.map(card => card.replace('<img', '<img width="240"')).join('') + '</div></body>');
  await page.setViewport({ width: 1336, height: 840 });
  await page.goto(pathToFileURL(contact).href);
  await page.screenshot({ path: resolve(output, 'contact-sheet.png'), fullPage: true });
  console.table(results);
} finally {
  await browser.close();
}
