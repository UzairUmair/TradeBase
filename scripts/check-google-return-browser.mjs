// Official Firebase SDK browser regression. All identity/backend responses are
// synthetic; this does not authenticate a real Google account or send email.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const base = process.env.TB_URL ?? 'http://localhost:8081';
const canonical = 'a2000000-0000-4000-8000-000000000001';
const firebaseUid = 'synthetic-firebase-subject';
const email = 'synthetic@example.invalid';
const backend = 'https://rkwkthhdjbxkmypsvbic.supabase.co';
const report = { realApp: true, mockedProvider: true, liveGoogleAuthenticated: false, emailsSent: 0, checks: [], browserErrorCount: 0 };
const now = Math.floor(Date.now() / 1000);
const jwt = `${Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ sub: firebaseUid, user_id: firebaseUid, aud: 'tradebase-5a52c', iss: 'https://securetoken.google.com/tradebase-5a52c', iat: now, exp: now + 3600, auth_time: now, email, email_verified: true, firebase: { sign_in_provider: 'password' } })).toString('base64url')}.synthetic`;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844 });
page.on('pageerror', () => report.browserErrorCount++);
let step = 'load';
let exchanges = 0;
let passwordRequests = 0;
await page.setRequestInterception(true);
page.on('request', async request => {
  const url = new URL(request.url());
  if (![backend, 'https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com'].includes(url.origin)) { await request.continue(); return; }
  const headers = { 'access-control-allow-origin': base, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'content-type': 'application/json' };
  if (request.method() === 'OPTIONS') { await request.respond({ status: 204, headers }); return; }
  let body;
  if (url.pathname.endsWith('/projects')) body = { authorizedDomains: ['localhost'] };
  else if (url.pathname.endsWith('accounts:signInWithPassword')) {
    passwordRequests++;
    body = { localId: firebaseUid, email, idToken: jwt, refreshToken: 'synthetic-firebase-refresh', expiresIn: '3600', registered: true };
  } else if (url.origin === 'https://securetoken.googleapis.com') {
    body = { id_token: jwt, access_token: jwt, refresh_token: 'synthetic-firebase-refresh', expires_in: '3600', user_id: firebaseUid, project_id: 'tradebase-5a52c', token_type: 'Bearer' };
  } else if (url.pathname.endsWith('accounts:lookup')) {
    body = { users: [{ localId: firebaseUid, email, emailVerified: true, createdAt: String(now * 1000), lastLoginAt: String(now * 1000), providerUserInfo: [{ providerId: 'password', email, rawId: email }] }] };
  } else if (url.pathname.endsWith('/firebase-session')) {
    exchanges++;
    body = { access_token: 'synthetic-access', refresh_token: 'firebase-managed', expires_in: 3600, user: { id: canonical } };
  } else if (url.pathname === '/auth/v1/user') body = { id: canonical, email, email_confirmed_at: '2026-12-07T00:00:00Z' };
  else if (url.pathname === '/rest/v1/business_members') {
    assert.equal(url.searchParams.get('user_id'), `eq.${canonical}`);
    body = [];
  } else if (url.pathname === '/auth/v1/logout') body = {};
  else { await request.respond({ status: 400, headers, body: '{"error":{"message":"SYNTHETIC_REQUEST_DENIED"}}' }); return; }
  await request.respond({ status: 200, headers, body: JSON.stringify(body) });
});
const click = async label => page.locator(`[role="button"][aria-label=${JSON.stringify(label)}]`).click();
const visible = text => page.waitForFunction(value => document.body.innerText.includes(value), { timeout: 30000 }, text);
const pass = name => report.checks.push({ name, passed: true });
try {
  await page.goto(base + '/sign-in', { waitUntil: 'networkidle2' });
  await visible('Sign in');
  assert.equal(await page.evaluate(() => crossOriginIsolated), false);
  assert.equal(await page.evaluate(() => document.body.innerText.includes('Connect an existing TradeBase account')), false);
  pass('Firebase login permits provider popups and has no legacy linking controls');
  step = 'official Google popup cancellation';
  const popupTarget = browser.waitForTarget(target => target.opener() === page.target(), { timeout: 30000 });
  await click('Continue with Google');
  const popup = await (await popupTarget).page();
  assert.ok(popup);
  await visible('Cancel Google sign in');
  step = 'Firebase popup return iframe';
  // The chooser can open even when COEP blocks the iframe that receives its
  // result. Wait for a real frame navigation, not merely an iframe DOM element.
  const returnFrame = await page.waitForFrame(frame => {
    try { const url = new URL(frame.url()); return url.origin === 'https://tradebase-5a52c.firebaseapp.com' && url.pathname === '/__/auth/iframe'; }
    catch { return false; }
  }, { timeout: 20000 });
  assert.equal(await returnFrame.evaluate(() => location.pathname), '/__/auth/iframe');
  pass('Real Firebase return iframe loads so Google can deliver the popup result');
  step = 'official Google popup cancellation';
  await popup.close();
  await visible('Google sign-in was cancelled');
  assert.equal(exchanges, 0);
  pass('Official SDK popup cancellation leaves the app usable without exchanging an identity');
  step = 'SDK email login and isolated workspace transition';
  await page.locator('input[aria-label="Email address"]').fill(email);
  await page.locator('input[aria-label="Password"]').fill('synthetic-password');
  await click('Sign in');
  await visible('My businesses');
  assert.equal(new URL(page.url()).pathname, '/businesses');
  assert.equal(await page.evaluate(() => crossOriginIsolated), true);
  assert.equal(passwordRequests, 1);
  assert.ok(exchanges >= 2); // Initial login and the isolated document's restoration.
  pass('SDK email login resolves canonical UUID memberships and opens an isolated SQLite workspace');
  step = 'session restoration';
  await page.reload({ waitUntil: 'networkidle2' });
  await visible('My businesses');
  assert.equal(passwordRequests, 1);
  pass('Reload restores the SDK identity without requesting the password again');
  step = 'logout';
  await click('Sign out');
  await visible('Sign in');
  await page.waitForFunction(() => !crossOriginIsolated, { timeout: 30000 });
  await page.reload({ waitUntil: 'networkidle2' });
  await visible('Sign in');
  assert.equal(await page.evaluate(() => document.body.innerText.includes('My businesses')), false);
  assert.equal(report.browserErrorCount, 0);
  pass('Logout clears the persistent identity and returns to the popup-capable sign-in document');
} catch (error) {
  report.checks.push({ name: 'Browser check failed', passed: false, step, errorType: error?.name ?? 'Error' });
  report.safeState = await page.evaluate(() => ({ path: location.pathname, isolated: crossOriginIsolated, diagnostics: window.__tradebaseAuthDiagnostics })).catch(() => ({ path: 'unavailable' }));
  process.exitCode = 1;
} finally {
  await browser.close();
  await mkdir(resolve('docs/evidence/phase3e'), { recursive: true });
  await writeFile(resolve('docs/evidence/phase3e/google-return-browser-report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}
