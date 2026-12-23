// UI-only browser acceptance. No __tb, business-store, engine or database injection.
// node scripts/browser/check-beginner-ux.mjs baseline|acceptance|rehearsal|inspect [route]
// Set UX_READY=1 only after all feature owners confirm readiness for acceptance.
import puppeteer from 'puppeteer-core';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const mode = process.argv[2] ?? 'inspect';
const base = process.env.TB_URL ?? `http://127.0.0.1:${mode === 'baseline' ? 8082 : 8081}`;
const out = path.resolve('docs/evidence/phase3d');
await mkdir(out, { recursive: true });
const executablePath = process.env.CHROME_PATH ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(existsSync);
if (!executablePath) throw new Error('Set CHROME_PATH to an installed Chrome-family browser.');
const profile = process.env.UX_PROFILE ?? await mkdtemp(path.join(process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Temp/opencode') : tmpdir(), 'phase3d-browser-'));
const browser = await puppeteer.launch({ executablePath, headless: true, userDataDir: profile, args: ['--no-first-run', '--no-default-browser-check'] });
let page = await browser.newPage();
const errors = []; const timings = []; const captures = []; const checks = [];
page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
page.on('console', message => { if (message.type() === 'error') errors.push(`console (${new URL(page.url()).pathname}): ${message.text()}`); });
page.on('requestfailed', request => errors.push(`request: ${request.url()} — ${request.failure()?.errorText}`));
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
const text = () => page.evaluate(() => document.body.innerText);
async function waitText(value) {
  await page.waitForFunction(value => document.body.innerText.includes(value), { timeout: 30000 }, value);
}
async function goto(route) {
  await page.goto(base + route, { waitUntil: 'networkidle2', timeout: 180000 });
  await page.waitForFunction(() => document.body.innerText.length > 30, { timeout: 90000 });
  await page.waitForFunction(() => !document.body.innerText.includes('Preparing your local workspace'), { timeout: 90000 });
  if (/Local data could not be opened\.|Your business is already open/.test(await text())) {
    checks.push({ name: `Full navigation ${route}`, result: 'startup failure', expected: 'OPFS access-handle conflict; attempting visible Try again once' });
    await shot(`startup-recovery-${captures.length}`, page.viewport().width, page.viewport().height);
    await click('Try again');
    await page.waitForFunction(() => !/Preparing your local workspace|Local data could not be opened\.|Your business is already open/.test(document.body.innerText), { timeout: 30000 });
  }
}
async function click(label, expected) {
  const start = performance.now();
  const handle = await page.waitForFunction(label => [...document.querySelectorAll('[role="button"],button,a,[role="tab"],[role="radio"]')].filter(node => node.getClientRects().length && !node.closest('[aria-hidden="true"]') && (node.getAttribute('aria-label') || node.textContent || '').trim() === label).pop(), { timeout: 15000 }, label);
  const element = handle.asElement();
  await element.scrollIntoView();
  await page.waitForFunction(node => { const r = node.getBoundingClientRect(); const x = r.x + r.width / 2; const y = r.y + r.height / 2; return x >= 0 && y >= 0 && x < innerWidth && y < innerHeight && node.contains(document.elementFromPoint(x, y)); }, { timeout: 10000 }, element);
  await element.click();
  if (expected) await waitText(expected);
  timings.push({ label, expected: expected ?? 'click dispatch only', ms: Math.round(performance.now() - start) });
}
async function fill(label, value) {
  const handle = await page.waitForFunction(label => {
    const direct = [...document.querySelectorAll('input,textarea')].find(node => node.getAttribute('aria-label') === label || node.placeholder === label);
    if (direct) return direct;
    const caption = [...document.querySelectorAll('label,[dir],div')].filter(node => node.childElementCount === 0 && node.textContent.trim().replace(/\s*\*$/, '') === label).pop();
    let parent = caption?.parentElement;
    for (let i = 0; parent && i < 4; i++, parent = parent.parentElement) {
      const inputs = parent.querySelectorAll('input,textarea'); if (inputs.length === 1) return inputs[0];
    }
  }, { timeout: 15000 }, label);
  const element = handle.asElement(); await element.scrollIntoView(); await element.click({ clickCount: 3 });
  await page.keyboard.down('Control'); await element.press('a'); await page.keyboard.up('Control'); await element.type(value);
}
async function shot(name, width = 390, height = 844) {
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(out, `${name}.png`) });
  const overflow = await page.evaluate(() => ({ horizontal: document.documentElement.scrollWidth > innerWidth + 1, scrollWidth: document.documentElement.scrollWidth, viewport: innerWidth }));
  captures.push({ name, width, height, route: new URL(page.url()).pathname, ...overflow });
}
async function assertText(name, expected) {
  await waitText(expected); checks.push({ name, result: 'observed', expected });
}
async function select(label, option) {
  const handle = await page.waitForFunction(label => [...document.querySelectorAll('[role="button"],button')].find(node => (node.getAttribute('aria-label') || '').startsWith(`${label} `)), { timeout: 15000 }, label);
  await handle.asElement().scrollIntoView(); await handle.asElement().click();
  await click(option);
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 10000 }).catch(() => undefined);
}
try {
  if (mode === 'inspect') {
    await goto(process.argv[3] ?? '/');
    console.log(JSON.stringify({ profile, url: page.url(), text: await text(), controls: await page.evaluate(() => [...document.querySelectorAll('input,textarea,[role="button"],button,a')].map(n => ({ tag: n.tagName, role: n.getAttribute('role'), label: n.getAttribute('aria-label'), text: n.textContent, placeholder: n.placeholder }))), errors }, null, 2));
  } else if (mode === 'baseline') {
    await goto('/'); await waitText('Get started'); await shot('01-baseline-welcome-390');
    await click('Get started', 'Skip to local setup');
    console.log('BASELINE INTRO', await text());
    // Baseline introduction is part of the actual onboarding route.
    const labels = await page.evaluate(() => [...document.querySelectorAll('[role="button"],button,a')].map(n => (n.getAttribute('aria-label') || n.textContent || '').trim()));
    const next = labels.find(label => label === 'Skip to local setup') ?? labels.find(label => /^(Continue|Next|Set up your business|Create business|Start)/i.test(label));
    if (next) await click(next);
    await waitText('Business name'); await shot('02-baseline-setup-390');
    await fill('Business name', 'Synthetic UX Baseline');
    await click('Create local workspace', 'Synthetic UX Baseline');
    await shot('03-baseline-dashboard-390');
    checks.push({ name: 'Baseline business created through actual onboarding', result: 'observed' });
  } else if (mode === 'acceptance' || mode === 'rehearsal') {
    if (mode === 'acceptance' && process.env.UX_READY !== '1') throw new Error('Acceptance blocked until feature owners confirm readiness (UX_READY=1).');
    if (mode === 'rehearsal') checks.push({ name: 'Provisional run while changes remain in progress', result: 'not acceptance', expected: 'Rerun acceptance after all feature owners finish' });
    await goto('/'); await waitText('Get started');
    await shot('04-welcome-320', 320); await shot('05-welcome-430', 430);
    await click('Get started', 'Business name'); await shot('06-setup-360', 360);
    await fill('Business name', 'Synthetic UX Shop');
    await click('Create business', 'Synthetic UX Shop');
    await shot('07-empty-dashboard-390');
    await assertText('First business opens a real empty dashboard', 'Your business is ready');
    await click('Create New Bill', 'New product or service');
    await click('New product or service', 'Selling price');
    await fill('Name', 'Synthetic UX Tea'); await fill('Selling price', '100');
    await fill('Purchase cost per unit', '40'); await fill('Opening quantity', '10');
    await shot('08-quick-product-390');
    await click('Save item on this device', 'Add Synthetic UX Tea');
    await click('Add Synthetic UX Tea');
    await select('Payment', 'Paid in full · cash');
    await shot('09-paid-bill-composer-390');
    await click('Save bill', 'Invoice created');
    await click('View invoice', 'Balance due:');
    await assertText('Paid bill has zero remaining balance', 'Balance due: PKR 0');
    await shot('10-paid-bill-390');
    await goto('/expenses/new'); await waitText('What did you spend on?');
    await fill('What did you spend on?', 'Synthetic UX Transport'); await fill('Amount', '10');
    await click('Save record', 'Record saved'); await shot('11-expense-saved-390');
    await goto('/customers/new'); await waitText('Customer name');
    await fill('Customer name', 'Synthetic UX Customer'); await fill('Phone', '03000000000');
    await click('Save customer', 'Outstanding balance');
    const customerRoute = new URL(page.url()).pathname;
    await goto('/invoices/new'); await waitText('Walk-in customer');
    await click('Walk-in customer', 'Find customer'); await click('Synthetic UX Customer');
    await click('Add Synthetic UX Tea');
    await select('Payment', 'Pay later');
    await shot('12-credit-bill-composer-360', 360);
    await click('Save bill', 'Invoice created'); await click('View invoice', 'Balance due:');
    const creditRoute = new URL(page.url()).pathname;
    await assertText('Credit bill retains unpaid balance', 'Balance due: PKR 100');
    await goto('/payments/receive'); await waitText('Amount'); await fill('Amount', '100');
    await click('Save record', 'Record saved'); await click('View records', 'Search records');
    const paymentLabel = await page.evaluate(() => [...document.querySelectorAll('[role="button"],button')].map(n => (n.getAttribute('aria-label') || n.textContent || '').trim()).find(label => /^PAY/.test(label)));
    if (!paymentLabel) throw new Error('Saved payment row not found; cannot claim allocation coverage.');
    await click(paymentLabel, 'Match payment to a bill');
    await shot('13-payment-credit-390');
    await goto(creditRoute); await assertText('Separate payment does not silently allocate', 'Balance due: PKR 100');
    await goto('/payments'); await waitText('Search records'); await click(paymentLabel, 'Match payment to a bill');
    await click('Match payment to a bill', 'Which bill does this payment cover?');
    await fill('Amount', '100'); await shot('14-allocation-390');
    await click('Match payment to a bill', 'Record saved');
    await goto(creditRoute); await assertText('Explicit allocation settles credit bill', 'Balance due: PKR 0');
    await goto(customerRoute); await assertText('Customer remains available after allocation', 'Outstanding balance');
    await goto('/reports/profit-loss'); await waitText('Profit after expenses');
    await assertText('Profit report explains cash versus profit', 'Profit is not cash in hand');
    // Two sales 100 each, cost 40 each, and expense 10 imply profit 110.
    await assertText('Profit report reflects fixture result', '110'); await shot('15-profit-report-390');
    await goto('/'); await waitText('Synthetic UX Shop'); await shot('23-home-320', 320);
    await click("Today's net profit", 'Profit after expenses');
    if (new URL(page.url()).searchParams.get('period') !== 'today') throw new Error('Home profit drilldown did not preserve period=today.');
    await assertText('Home profit drilldown uses today', 'Today');
    await shot('24-today-profit-drilldown-320', 320);
    await goto('/'); await waitText('Synthetic UX Shop');
    await click('Bills', 'INV-000002'); await shot('25-bills-tab-320', 320);
    await click('More', 'Settings'); await shot('26-more-tab-320', 320);
    await click('Create', 'Start a new record'); await shot('27-create-sheet-320', 320);
    await page.mouse.move(160, 700); await page.mouse.wheel({ deltaY: 600 });
    await page.waitForFunction(() => { const n = [...document.querySelectorAll('[role="button"]')].find(node => node.getAttribute('aria-label') === 'Add customer'); if (!n) return false; const r = n.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
    await shot('28-create-sheet-scrolled-320', 320);
    checks.push({ name: 'Create sheet scroll reveals lower actions at 320px', result: 'observed' });
    await click('Close');
    checks.push({ name: 'Stock alert filter navigation', result: 'not run', expected: 'Fixture has 8 units remaining and does not show a low-stock alert; filter behavior is not claimed' });
    await goto('/'); await waitText('Synthetic UX Shop'); await shot('16-dashboard-tablet-768', 768, 1024);
    await shot('17-dashboard-desktop-1440', 1440, 1000);
    await goto('/settings'); await waitText('App experience'); await click('Advanced', 'Advanced ✓');
    await page.reload({ waitUntil: 'networkidle2' }); await assertText('Advanced mode persists after reload', 'Advanced ✓');
    await click('Simple', 'Simple ✓'); await page.reload({ waitUntil: 'networkidle2' });
    await assertText('Simple mode persists after reload', 'Simple ✓');
    await goto('/settings/language'); await waitText('اردو'); await click('اردو', 'اردو ✓');
    await goto('/'); await waitText('Synthetic UX Shop'); await shot('18-dashboard-urdu-430', 430);
    checks.push({ name: 'Urdu rendered through language setting', result: /[\u0600-\u06ff]/.test(await text()) ? 'observed' : 'failed', expected: 'Arabic-script visible text' });
    // Warm the expense route before disconnecting. This tests a loaded web app, not cold offline boot.
    await goto('/expenses/new'); await page.setOfflineMode(true);
    checks.push({ name: 'Browser network offline', result: await page.evaluate(() => !navigator.onLine) ? 'observed' : 'failed' });
    await shot('19-offline-urdu-expense-320', 320);
    await fill('کس چیز پر خرچ ہوا؟', 'Synthetic UX Offline'); await fill('رقم', '5');
    await click('ریکارڈ محفوظ کریں', 'ریکارڈ محفوظ ہو گیا');
    checks.push({ name: 'Offline expense saved through Urdu UI', result: 'observed', expected: 'Loaded app saves PKR 5 with navigator.onLine false' });
    await shot('20-offline-saved-urdu-320', 320);
    await page.setOfflineMode(false);
    await goto('/expenses'); await assertText('Offline expense persists after online reload', 'Synthetic UX Offline');
    if (process.argv.includes('--two-tabs')) {
      const original = page;
      const second = await browser.newPage();
      await second.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
      second.on('pageerror', error => errors.push(`second-tab pageerror: ${error.message}`));
      second.on('console', message => { if (message.type() === 'error') errors.push(`second-tab console: ${message.text()}`); });
      await second.goto(base + '/', { waitUntil: 'networkidle2', timeout: 90000 });
      await second.waitForFunction(() => document.body.innerText.includes('Your business is already open'), { timeout: 30000 });
      await new Promise(resolve => setTimeout(resolve, 2000));
      if (!(await second.evaluate(() => document.body.innerText)).includes('Your business is already open')) throw new Error('Two-tab busy message did not persist while original tab held the workspace.');
      checks.push({ name: 'Genuine second-tab lock remains visible after bounded startup retries', result: 'observed' });
      page = second;
      await shot('21-two-tabs-busy-390');
      await original.close();
      await click('Try again', 'Synthetic UX Shop');
      checks.push({ name: 'Second tab recovers after original tab closes', result: 'observed' });
      await shot('22-two-tabs-recovered-390');
    }
  } else throw new Error(`Unknown mode: ${mode}`);
} catch (error) {
  checks.push({ name: mode, result: 'blocked or failed', expected: error.message });
  console.error(error.stack); console.log('VISIBLE TEXT', await text().catch(() => 'unavailable'));
  if (mode !== 'inspect') await shot(`${mode}-failure`).catch(() => undefined);
  process.exitCode = 1;
} finally {
  if (!process.exitCode && (errors.length || checks.some(check => /failed|failure/.test(check.result)))) process.exitCode = 2;
  console.log(JSON.stringify({ mode, profile, captures, checks, timings, errors: [...new Set(errors)] }, null, 2));
  if (mode !== 'inspect') {
    const report = `# Beginner usability browser evidence\n\nRun: ${new Date().toISOString()}\n\nMode: ${mode}; origin: ${base}. Fresh isolated browser profile: ${profile}. Browser automation timings are machine observations, never human usability results. Records named Synthetic UX are test fixtures entered through the visible application. No stores, engines, database calls or developer hooks are injected.\n\n## Observations\n\n${checks.map(c => `- ${c.name}: **${c.result}**${c.expected ? ` — ${c.expected}` : ''}`).join('\n')}\n\n## Captures\n\n${captures.map(c => `- [${c.name}](evidence/phase3d/${c.name}.png): ${c.width}×${c.height}, ${c.route}, horizontal document overflow: ${c.horizontal}`).join('\n')}\n\n## Machine click timings\n\n${timings.map(t => `- ${t.label} → ${t.expected}: ${t.ms} ms`).join('\n')}\n\n## Browser errors\n\n${[...new Set(errors)].map(e => `- ${e}`).join('\n') || 'None captured.'}\n\n## Limits\n\nAcceptance remains incomplete until every workflow and requested viewport has been exercised against the finished changes. Screenshots approximate Expo web rendering; they do not verify native keyboard, physical touch, screen readers, human completion times, comprehension or satisfaction. Document overflow does not detect every clipped nested element. Offline testing must use actual browser network-offline mode; it cannot establish cold-start native reliability.\n`;
    const reportPath = path.resolve('docs/BEGINNER_USABILITY_TESTS.md');
    const previous = mode !== 'baseline' ? (await readFile(reportPath, 'utf8').catch(() => '')).split('\n---\n\n')[0] : '';
    const notes = mode === 'baseline' ? '\nBaseline source: detached commit `5966fc9` in the isolated Temp/opencode worktree, exported for web and served on port 8082. The only dependency setup was a node_modules junction to the original workspace.\n' : '\nThe scripted workflow finished only if the final offline-persistence observation appears above. Any startup failure or browser error means this is a run with issues, not an unconditional acceptance pass. Exit code 1 denotes a blocked workflow; exit code 2 denotes completed observations with recorded browser/startup issues.\n';
    const currentReport = report.replace('Acceptance remains incomplete until every workflow and requested viewport has been exercised against the finished changes.', 'Only explicitly observed workflows are verified; any not-run item remains unverified.');
    await writeFile(reportPath, `${previous}${previous ? '\n---\n\n' : ''}${currentReport}${notes}`);
  }
  await browser.close();
}
