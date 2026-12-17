#!/usr/bin/env node
// Cross-browser E2E with Playwright: Firefox and WebKit desktop, plus iPhone 13
// (WebKit), iPad (WebKit) and Pixel 7 (Chrome) emulation. Checks determinism
// against the Node golden fingerprints, a full daily (keys or taps), audio unlock,
// mute, settings, reduced motion and layout overflow.
//   npm i --no-save playwright && npx playwright install firefox webkit
//   npm run build && npx vite preview --port 4173 &
//   node tools/e2e-cross.mjs [baseUrl]
// Set PLAYWRIGHT_PATH to a folder whose node_modules has playwright to use it from there.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { generateDaily } from './e2e-gen.mjs';

let pw;
try {
  pw = await import('playwright');
} catch {
  pw = createRequire((process.env.PLAYWRIGHT_PATH ?? process.cwd()) + '/x.js')('playwright');
}
const { firefox, webkit, chromium, devices } = pw;
const base = process.argv[2] ?? 'http://localhost:4173/';
const chrome = process.env.CHROME ?? '/usr/bin/google-chrome';
const golden = JSON.parse(readFileSync(new URL('../tests/fixtures/golden-m2.json', import.meta.url), 'utf8'));
const localToday = (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })();
const shift = (date, n) => { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const DATE = shift(localToday, 21);
const painting = generateDaily(DATE);
const TUBE_KEYS = ['q', 'w', 'e', 'r', 't', 'y'];
const keyFor = (id) => { const i = painting.pigments.indexOf(id); return i >= 0 ? TUBE_KEYS[i] : id === 'white' ? 'a' : 's'; };
const dabsOf = (r) => r.flatMap((d) => Array(d.count).fill(d.pigment));

const targets = [
  { name: 'firefox', type: firefox, ctx: { viewport: { width: 1280, height: 800 } } },
  { name: 'webkit', type: webkit, ctx: { viewport: { width: 1280, height: 800 } } },
  { name: 'iPhone 13', type: webkit, ctx: devices['iPhone 13'] },
  { name: 'iPad', type: webkit, ctx: devices['iPad (gen 7)'] },
  { name: 'Pixel 7', type: chromium, ctx: devices['Pixel 7'], launch: { executablePath: chrome } },
];

let passed = 0;
let failed = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) passed++;
  else { failed++; failures.push(name + (detail ? ' — ' + detail : '')); }
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}

async function open(context, query, errors) {
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(base + query, { waitUntil: 'load' });
  return page;
}

for (const t of targets) {
  const tag = '[' + t.name + '] ';
  let browser;
  try {
    browser = await t.type.launch(t.launch ?? {});
  } catch (e) {
    check(tag + 'browser launches', false, String(e).split('\n')[0]);
    continue;
  }
  const touch = !!t.ctx.hasTouch;
  const errors = [];
  // determinism: same fingerprints as Node
  {
    const context = await browser.newContext({ viewport: { width: 900, height: 700 } });
    let ok = 0;
    for (const g of golden.slice(0, 4).concat(golden.slice(-1))) {
      const [, kind, a, b] = /^(daily|practice):([^:]+)(?::(\d+))?$/.exec(g.key);
      const q = kind === 'daily' ? 'date=' + a : 'practice=' + a + (b ? '&patches=' + b : '');
      const page = await open(context, '?dev=1&' + q, errors);
      await page.waitForSelector('[data-pixel-hash]');
      const px = await page.getAttribute('[data-pixel-hash]', 'data-pixel-hash');
      if (px === g.pixels) ok++;
      else console.log('  mismatch ' + g.key + ' ' + px + ' vs ' + g.pixels);
      await page.close();
    }
    check(tag + 'paintings match the Node golden pixel fingerprints', ok === 5, ok + '/5');
    await context.close();
  }
  // full daily
  const context = await browser.newContext({ ...t.ctx });
  const page = await open(context, '?date=' + DATE, errors);
  await page.waitForSelector('body[data-ready="1"]');
  check(tag + 'no AudioContext before the first gesture', !(await page.evaluate(() => window.__touchUpAudio?.contextCreated)));
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(tag + 'no horizontal overflow', overflow <= 1, overflow + 'px');
  for (let i = 0; i < painting.patches.length; i++) {
    await page.keyboard.press(String(i + 1));
    for (const d of dabsOf(painting.patches[i].target.recipe)) {
      if (touch) await page.tap('.tube[data-pigment="' + d + '"]');
      else await page.keyboard.press(keyFor(d));
    }
    if (i === 0) {
      check(tag + 'AudioContext created after the first gesture', await page.evaluate(() => window.__touchUpAudio.contextCreated));
      if (touch) await page.tap('#nudge'); else await page.keyboard.press('n');
      const nt = (await page.textContent('.nudge-text')) ?? '';
      check(tag + 'nudge shows a plain-words hint', nt.length > 10, JSON.stringify(nt));
    }
    if (touch) await page.getByRole('button', { name: /^(Apply|Re-?apply)/ }).first().tap(); else await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('.stage[data-wiping]'));
    if (i === 1) {
      await page.reload();
      await page.waitForSelector('body[data-ready="1"]');
      const sub = (await page.textContent('header')) ?? '';
      const nudge = (await page.textContent('#nudge')) ?? '';
      check(tag + 'mid-day reload restores applied patches and the nudge count', /2\/5 patches/.test(sub) && nudge.includes('1/2'), sub.replace(/\s+/g, ' ').slice(0, 80) + ' · ' + nudge);
    }
  }
  await page.waitForSelector('.results .ba', { timeout: 10000 }).catch(() => {});
  const res = await page.$('.results .ba');
  check(tag + 'perfect recipes reach the results screen', !!res);
  const scores = await page.$$eval('.results td', (tds) => tds.map((t) => t.textContent).join(' '));
  check(tag + 'perfect recipes score 100', /100/.test(scores));
  const share = await page.evaluate(() => document.querySelector('.share-text, pre')?.textContent ?? document.body.textContent);
  check(tag + 'share card marked 💡 after a nudge', share.includes('💡'));
  // mute and settings
  if (touch) await page.tap('#mute-btn'); else await page.keyboard.press('m');
  check(tag + 'mute toggles', (await page.getAttribute('#mute-btn', 'aria-pressed')) === 'true');
  if (touch) await page.tap('#settings-btn'); else await page.keyboard.press('Escape');
  check(tag + 'settings dialog opens', await page.evaluate(() => document.querySelector('#settings').open));
  check(tag + 'no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await context.close();
  // reduced motion
  {
    const ctx2 = await browser.newContext({ ...t.ctx, reducedMotion: 'reduce' });
    const p2 = await open(ctx2, '?date=' + DATE, []);
    await p2.waitForSelector('body[data-ready="1"]');
    await p2.evaluate(() => localStorage.clear());
    await p2.reload();
    await p2.waitForSelector('body[data-ready="1"]');
    await p2.keyboard.press('1');
    if (touch) await p2.tap('.tube[data-pigment="white"]'); else await p2.keyboard.press('a');
    const splat = await p2.$$eval('.splat, .sparkle', (e) => e.filter((x) => getComputedStyle(x).display !== 'none').length);
    check(tag + 'reduced motion: no splat or sparkle', splat === 0, String(splat));
    await ctx2.close();
  }
  await browser.close();
}
console.log('\nE2E cross-browser: ' + passed + ' passed, ' + failed + ' failed');
for (const f of failures) console.log(f);
process.exit(failed ? 1 : 0);
