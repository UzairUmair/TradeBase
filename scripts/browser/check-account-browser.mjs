// Real configured-build acceptance. Uses only existing, explicitly authorized
// synthetic credentials from a private file; never injects application state.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const base = process.env.TB_URL ?? 'http://127.0.0.1:8083';
const privatePath = process.env.CLOUD_HTTP_PRIVATE_STATE;
if (!privatePath) throw new Error('Provide the approved private synthetic fixture path.');
const fixture = JSON.parse(await readFile(privatePath, 'utf8'));
if (fixture.origin !== 'https://rkwkthhdjbxkmypsvbic.supabase.co') throw new Error('Unauthorized fixture project.');
const output = resolve('docs/evidence/phase3e');
await mkdir(output, { recursive: true });
const report = { realProvider: true, mockedIdentity: false, emailsSent: 0, checks: [], requestStatuses: [], browserErrorCount: 0 };
let currentStep = 'load';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
page.on('pageerror', () => report.browserErrorCount++);
page.on('response', response => {
  const url = new URL(response.url());
  if (url.hostname !== 'rkwkthhdjbxkmypsvbic.supabase.co') return;
  report.requestStatuses.push({ host: url.hostname, path: url.pathname, status: response.status() });
});
page.on('requestfailed', request => {
  const url = new URL(request.url());
  if (url.hostname !== 'rkwkthhdjbxkmypsvbic.supabase.co') return;
  report.requestStatuses.push({ host: url.hostname, path: url.pathname, failed: true });
});
async function click(label) {
  const target = await page.waitForSelector(`[role="button"][aria-label=${JSON.stringify(label)}]`, { timeout: 15000 });
  await target.click();
}
async function textIncludes(text) {
  await page.waitForFunction(value => document.body.innerText.includes(value), { timeout: 30000 }, text);
}
async function enterAccount(account) {
  currentStep = 'account form ready';
  await page.waitForSelector('input[autocomplete="email"]');
  await page.locator('input[autocomplete="email"]').fill(account.email);
  await page.locator('input[autocomplete="current-password"]').fill(account.password);
  currentStep = 'submit sign-in';
  await page.locator('[role="button"][aria-label="Sign in"]').click();
  currentStep = 'wait for business list';
  await textIncludes('My businesses');
}
function pass(name) { report.checks.push({ name, passed: true }); }
try {
  await page.goto(base, { waitUntil: 'networkidle2', timeout: 60000 });
  await textIncludes('Sign in');
  pass('Configured production build presents enabled login');
  await enterAccount(fixture.accounts.a);
  pass('Existing verified synthetic account A authenticates through actual Supabase password endpoint');
  await textIncludes('Cloud data sync is not available yet');
  pass('Cloud-only businesses show unavailable local history rather than writable empty records');
  await click('Sign out');
  await textIncludes('Sign in');
  pass('Logout returns to authentication');
  await page.goto(base + '/invoices/new', { waitUntil: 'networkidle2' });
  await textIncludes('Sign in');
  if (!new URL(page.url()).pathname.includes('sign-in')) throw new Error('Signed-out financial route was not protected.');
  pass('Signed-out direct financial deep link redirects to sign-in');
  await enterAccount(fixture.accounts.b);
  pass('Independent existing verified synthetic account B authenticates through actual Supabase');
  await page.reload({ waitUntil: 'networkidle2' });
  await textIncludes('Sign in');
  pass('Web reload drops memory-only session and requires login');
  await page.screenshot({ path: resolve(output, 'configured-login-390.png'), fullPage: true });
} catch (error) {
  // Do not emit exception text, URLs, page text or credentials from live pages.
  report.checks.push({ name: 'Acceptance stopped at the next unverified step', passed: false, step: currentStep, errorType: error?.name ?? 'Error' });
  report.uiState = await page.evaluate(() => ({
    path: location.pathname,
    signInVisible: document.body.innerText.includes('Sign in'),
    businessListVisible: document.body.innerText.includes('My businesses'),
    accountErrorVisible: document.body.innerText.includes('We could not confirm that action'),
    businessEmptyStateVisible: document.body.innerText.includes('Your next chapter starts here.'),
  })).catch(() => ({ path: 'unavailable' }));
  process.exitCode = 1;
} finally {
  await browser.close();
  await writeFile(resolve(output, 'configured-browser-report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}
