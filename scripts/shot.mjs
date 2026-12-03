// Screenshot helper for visual QA against the Expo web dev server.
//
//   node scripts/shot.mjs <route> <out.png> [--w 390] [--h 844] [--wait 1200]
//        [--lang ur] [--sync offline] [--business biz-city] [--hide] [--click "Text"]... [--eval "js"]
//
// Web previews only approximate native rendering; they are not device tests.
import puppeteer from 'puppeteer-core';

const args = process.argv.slice(2);
const [route = '/', out = '/tmp/shot.png'] = args;
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name);
  return i === -1 ? fallback : args[i + 1];
};
const all = (name) => args.flatMap((a, i) => (a === '--' + name ? [args[i + 1]] : []));
const flag = (name) => args.includes('--' + name);

const width = Number(opt('w', 390));
const height = Number(opt('h', 844));
const base = process.env.TB_URL ?? 'http://127.0.0.1:8081';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/local/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--disable-gpu', '--font-render-hinting=none'],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 2, isMobile: width < 768, hasTouch: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message ?? e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(base + route, { waitUntil: 'networkidle2', timeout: 120000 });
  await page.waitForFunction(() => !!globalThis.__tb, { timeout: 60000 }).catch(() => undefined);

  // Drive the demo stores exposed by app/_layout.tsx in development.
  const state = { lang: opt('lang'), sync: opt('sync'), business: opt('business'), hide: flag('hide') };
  await page.evaluate((s) => {
    const tb = globalThis.__tb;
    if (!tb) return;
    if (s.lang) tb.app.getState().setLanguage(s.lang);
    if (s.sync) tb.app.getState().setSyncState(s.sync);
    if (s.business) tb.app.getState().setActiveBusiness(s.business);
    if (s.hide) tb.app.getState().toggleHideAmounts();
  }, state);
  await sleep(Number(opt('wait', 1200)));

  for (const text of all('click')) {
    const clicked = await page.evaluate((label) => {
      const nodes = [...document.querySelectorAll('[role="button"],[role="tab"],[role="menuitem"],[role="switch"],[role="radio"],[role="checkbox"],[aria-label],div[tabindex="0"]')];
      const match = (n) => (n.getAttribute('aria-label') ?? '').trim() === label || (n.textContent ?? '').trim() === label;
      const node = nodes.filter(match).pop();
      if (!node) return false;
      node.click();
      return true;
    }, text);
    if (!clicked) console.log('! click target not found:', text);
    await sleep(700);
  }
  const js = opt('eval');
  if (js) {
    await page.evaluate(js);
    await sleep(600);
  }

  await page.screenshot({ path: out });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  console.log(`saved ${out} (${width}x${height})${overflow ? ' ! horizontal overflow' : ''}`);
  const unique = [...new Set(errors)].filter((e) => !/favicon|DevTools|shadow\*|pointerEvents is deprecated|useNativeDriver/.test(e));
  if (unique.length) console.log('console errors:\n- ' + unique.slice(0, 8).join('\n- '));
} finally {
  await browser.close();
}
