// Genuine hosted signup acceptance. Credentials stay in the approved private
// fixture; no identity, token, session or backend response is mocked or logged.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const base = process.env.TB_URL ?? 'http://localhost:8081';
assert.equal(new URL(base).origin, 'http://localhost:8081');
const fixturePath = process.env.TB_FIREBASE_PRIVATE_FIXTURE;
if (!fixturePath) throw new Error('Supply a private synthetic Firebase fixture path outside the repository.');
assert.ok(!resolve(fixturePath).startsWith(resolve('.') + '\\'));
const output = resolve('docs/evidence/phase3e/verification-free');
await mkdir(output, { recursive: true });
let fixture;
try { fixture = JSON.parse(await readFile(fixturePath, 'utf8')); }
catch (error) {
  if (error.code !== 'ENOENT') throw error;
  fixture = { project: 'tradebase-5a52c', email: `tradebase-qa-${randomBytes(8).toString('hex')}@example.com`, password: randomBytes(24).toString('base64url'), attempted: false };
  await writeFile(fixturePath, JSON.stringify(fixture), { flag: 'wx' });
}
assert.equal(fixture.project, 'tradebase-5a52c');
const report = { realFirebase: true, realBackend: true, mockedResponses: false, checks: [], emailRequests: [], statuses: [], browserErrorCount: 0 };
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844 });
let step = 'public authentication screens';
let accountPhase = 'a';
const membershipIds = { a: new Set(), b: new Set() };
const canonicalIds = { a: new Set(), b: new Set() };
let membershipHeaders;
page.on('pageerror', () => report.browserErrorCount++);
await page.setRequestInterception(true);
page.on('request', async request => {
  if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('accounts:sendOobCode')) {
    const body = JSON.parse(request.postData() ?? '{}');
    report.emailRequests.push({ type: body.requestType ?? 'unknown', blocked: true });
    await request.abort('blockedbyclient');
    return;
  }
  await request.continue();
});
page.on('response', response => {
  const url = new URL(response.url());
  if (response.request().method() !== 'OPTIONS' && (url.hostname === 'rkwkthhdjbxkmypsvbic.supabase.co' || url.hostname === 'identitytoolkit.googleapis.com')) report.statuses.push({ path: url.pathname, status: response.status() });
});
page.on('response', async response => {
  const url = new URL(response.url());
  if (!response.ok() || response.request().method() === 'OPTIONS' || url.hostname !== 'rkwkthhdjbxkmypsvbic.supabase.co') return;
  const phase = accountPhase;
  if (url.pathname === '/rest/v1/business_members') {
    membershipHeaders = response.request().headers();
    const rows = await response.json();
    for (const row of rows) membershipIds[phase].add(row.businesses.id);
  }
  if (url.pathname === '/auth/v1/user') canonicalIds[phase].add((await response.json()).id);
});
const visible = text => page.waitForFunction(value => document.body.innerText.includes(value), { timeout: 30000 }, text);
const click = async label => {
  const selector = `[role="button"][aria-label=${JSON.stringify(label)}]`;
  await page.waitForFunction(value => [...document.querySelectorAll(value)].some(button => button.getBoundingClientRect().width > 0), {}, selector);
  // Expo Router retains prior screens in hidden containers. Target the visible
  // screen's control when the business list and creation form share a label.
  for (const button of (await page.$$(selector)).reverse()) {
    if (await button.boundingBox()) { await button.click(); return; }
  }
  throw new Error('Visible button required');
};
const fill = (label, value) => page.locator(`input[aria-label=${JSON.stringify(label)}]`).fill(value);
const pass = name => report.checks.push({ name, passed: true });
const capture = name => page.screenshot({ path: resolve(output, name + '.png'), fullPage: true });
const identityMetadata = () => page.evaluate(() => {
  const key = Object.keys(localStorage).find(key => key.startsWith('firebase:authUser:') && key.endsWith(':tradebase-auth'));
  const identity = key ? JSON.parse(localStorage.getItem(key)) : null;
  return { present: !!identity?.uid, emailVerified: identity?.emailVerified };
});
try {
  for (const width of [320, 390]) {
    await page.setViewport({ width, height: 844 });
    for (const [path, text, name] of [['/sign-in', 'Welcome back.', 'login'], ['/register', 'Create account', 'registration'], ['/forgot-password', 'Send recovery email', 'forgot-password']]) {
      await page.goto(base + path, { waitUntil: 'networkidle2' }); await visible(text);
      await capture(`${name}-${width}`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    }
  }
  await page.goto(base + '/sign-in', { waitUntil: 'networkidle2' });
  await click('Change language'); await visible('English'); await capture('login-urdu-390');
  await click('زبان تبدیل کریں'); await visible('Welcome back.');
  pass('Login, registration and recovery render at 320px and 390px; Urdu login renders');
  await page.goto(base + '/invoices/new', { waitUntil: 'networkidle2' }); await visible('Welcome back.');
  assert.equal(new URL(page.url()).pathname, '/sign-in');
  pass('Signed-out financial deep link requires authentication');
  step = fixture.attempted ? 'existing unverified account login' : 'genuine Firebase registration';
  await page.goto(base + (fixture.attempted ? '/sign-in' : '/register'), { waitUntil: 'networkidle2' });
  if (!fixture.attempted) await fill('Your name', 'Synthetic QA');
  await fill('Email address', fixture.email); await fill('Password', fixture.password);
  if (!fixture.attempted) await fill('Confirm password', fixture.password);
  const signup = !fixture.attempted;
  fixture.attempted = true; await writeFile(fixturePath, JSON.stringify(fixture));
  await click(signup ? 'Create account' : 'Sign in');
  await page.waitForFunction(() => document.body.innerText.includes('My businesses') || document.body.innerText.includes('Let’s finish signing you in.') || !!document.querySelector('[role="alert"]'), { timeout: 45000 });
  const metadata = await identityMetadata();
  report.firebaseIdentity = metadata;
  assert.equal(metadata.present, true); assert.equal(metadata.emailVerified, false);
  pass('Actual Firebase account is authenticated and remains unverified');
  assert.equal(report.emailRequests.length, 0);
  pass('No verification or recovery email request was made');
  step = 'canonical provisioning and My businesses';
  await visible('My businesses'); await capture('unverified-my-businesses');
  pass('Unverified hosted account automatically opens My businesses');
  step = 'first cloud business and local dashboard';
  await click('Create business'); await visible('Business name'); await capture('create-first-business');
  step = 'enter first business name';
  await fill('Business name', 'Synthetic QA First Business');
  step = 'submit first business';
  await click('Create business');
  step = 'wait for first business dashboard';
  await page.waitForFunction(() => !location.pathname.includes('business-create'), { timeout: 45000 });
  step = 'render first business dashboard';
  await visible('Today');
  await visible('Synthetic QA First Business');
  assert.equal(await page.evaluate(() => document.body.innerText.includes('My businesses')), false);
  await capture('first-business-dashboard');
  pass('First cloud business creates its local SQLite workspace and opens the dashboard');
  step = 'post an actual local expense';
  await click('Add Expense'); await visible('What did you spend on?');
  await fill('What did you spend on?', 'Synthetic local acceptance expense');
  await fill('Amount', '15'); await click('Save record');
  await visible('Record saved'); await capture('local-expense-saved');
  await click('View records'); await visible('Synthetic local acceptance expense');
  await capture('local-expense-record');
  pass('Actual expense form posts a PKR 15 transaction through production SQLite services');
  step = 'session restoration';
  await page.goto(base + '/businesses', { waitUntil: 'networkidle2' }); await visible('My businesses');
  await page.reload({ waitUntil: 'networkidle2' }); await visible('My businesses');
  pass('Reload restores the same Firebase account and business membership');
  step = 'create independent second business';
  await click('Create business'); await visible('Business name');
  await fill('Business name', 'Synthetic QA Second Business'); await click('Create business');
  await visible('Today'); await visible('Synthetic QA Second Business');
  assert.equal(await page.evaluate(() => document.body.innerText.includes('Synthetic local acceptance expense')), false);
  await capture('second-business-dashboard');
  pass('Second business opens with its own empty local financial workspace');
  step = 'switch back to first business';
  await click('Switch business: Synthetic QA Second Business'); await visible('My businesses');
  const openButtons = await page.$$('[role="button"][aria-label="Open business"]:not([aria-disabled="true"])');
  let openedFirst = false;
  for (const button of openButtons) {
    const first = await button.evaluate(el => el.parentElement.innerText.includes('Synthetic QA First Business'));
    if (first && await button.boundingBox()) { await button.click(); openedFirst = true; break; }
  }
  assert.equal(openedFirst, true); await visible('Today');
  await visible('Synthetic local acceptance expense'); await capture('first-business-restored');
  pass('Switching back restores the first business expense without mixing businesses');
  step = 'secure logout';
  await click('Switch business: Synthetic QA First Business'); await visible('My businesses');
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2' }), click('Sign out')]);
  // The router transition can precede the full-document isolation transition.
  // A fresh auth document verifies persisted logout without racing old JS.
  await page.goto(base + '/sign-in', { waitUntil: 'networkidle2' });
  await visible('Welcome back.');
  assert.equal((await identityMetadata()).present, false);
  await page.goto(base + '/expenses', { waitUntil: 'networkidle2' }); await visible('Welcome back.');
  assert.equal(new URL(page.url()).pathname, '/sign-in');
  pass('Logout removes persisted Firebase credentials and protects financial deep links');
  if (process.env.TB_FIREBASE_OTHER_FIXTURE) {
    step = 'independent Firebase account isolation';
    const other = JSON.parse(await readFile(process.env.TB_FIREBASE_OTHER_FIXTURE, 'utf8'));
    assert.equal(other.project, fixture.project); assert.notEqual(other.email, fixture.email);
    accountPhase = 'b';
    await fill('Email address', other.email); await fill('Password', other.password); await click('Sign in');
    await visible('My businesses');
    assert.equal(canonicalIds.a.size, 1); assert.equal(canonicalIds.b.size, 1);
    assert.notEqual([...canonicalIds.a][0], [...canonicalIds.b][0]);
    assert.ok(membershipIds.a.size > 0);
    assert.equal([...membershipIds.a].some(id => membershipIds.b.has(id)), false);
    const rls = await page.evaluate(async ({ ids, headers }) => {
      const response = await fetch(`https://rkwkthhdjbxkmypsvbic.supabase.co/rest/v1/businesses?select=id&id=in.(${ids.join(',')})`, { headers: { apikey: headers.apikey, Authorization: headers.authorization } });
      return { status: response.status, count: (await response.json()).length };
    }, { ids: [...membershipIds.a], headers: membershipHeaders });
    assert.deepEqual(rls, { status: 200, count: 0 });
    assert.equal(await page.$$eval('[role="button"][aria-label="Open business"]', buttons => buttons.some(button => button.getBoundingClientRect().width > 0 && button.getAttribute('aria-disabled') !== 'true')), false);
    await capture('independent-account-businesses');
    pass('Independent Firebase account gets a different UUID, cannot read the first account businesses through hosted RLS, and cannot open its local SQLite workspace');
  }
} catch (error) {
  report.checks.push({ name: 'Live acceptance blocked', passed: false, step, errorType: error?.name ?? 'Error', runnerLocations: String(error?.stack).split('\n').slice(1).filter(line => line.includes('check-firebase-live-browser.mjs')).map(line => line.match(/check-firebase-live-browser\.mjs:\d+:\d+/)?.[0]), navigationInterrupted: /context|detached|frame/i.test(error?.message ?? '') });
  report.safeState = await page.evaluate(() => ({ path: location.pathname, diagnostics: window.__tradebaseAuthDiagnostics, retryVisible: document.body.innerText.includes('Let’s finish signing you in.'), fields: [...document.querySelectorAll('input')].map(input => ({label: input.getAttribute('aria-label'), disabled: input.disabled, length: input.value.length})), buttons: [...document.querySelectorAll('[role="button"]')].map(button => ({label:button.getAttribute('aria-label'),disabled:button.getAttribute('aria-disabled')})) })).catch(() => ({}));
  // Clear form fields before any failure capture; never screenshot credentials.
  await page.evaluate(() => document.querySelectorAll('input').forEach(input => { input.value = ''; }));
  await capture('live-blocker').catch(() => undefined);
  process.exitCode = 1;
} finally {
  await browser.close();
  await writeFile(resolve(output, 'live-report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}
