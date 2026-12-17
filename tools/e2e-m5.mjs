#!/usr/bin/env node
// End-to-end checks for M5 polish: audio rules, nudges, settings (M / Esc),
// Lab readout, reduced motion, layouts and contrast, Pages subpath, memory and fps.
//   npm run build && npx vite preview --port 4173 &
//   node tools/e2e-m5.mjs [baseUrl]
import puppeteer from 'puppeteer-core';
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, extname } from 'node:path';
import { generateDaily } from './e2e-gen.mjs';

const base = process.argv[2] ?? 'http://localhost:4173/';
const chrome = process.env.CHROME ?? '/usr/bin/google-chrome';
const root = new URL('..', import.meta.url).pathname;
const localToday = (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })();
const shift = (date, n) => { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const DATE = shift(localToday, 20);
const painting = generateDaily(DATE);
const report = {};

let passed = 0;
let failed = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) passed++;
  else {
    failed++;
    failures.push(name + (detail ? ' — ' + detail : ''));
  }
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : ''));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TUBE_KEYS = ['q', 'w', 'e', 'r', 't', 'y'];
const keyFor = (p, id) => { const i = p.pigments.indexOf(id); return i >= 0 ? TUBE_KEYS[i] : id === 'white' ? 'a' : 's'; };
const dabsOf = (r) => r.flatMap((d) => Array(d.count).fill(d.pigment));

const profiles = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
};

async function open(browser, viewport, query = '?date=' + DATE, { clear = true, reduced = false } = {}) {
  const page = await browser.newPage();
  await page.setViewport(viewport);
  if (reduced) await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  const errors = [];
  const warnings = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
    if (m.type() === 'warning') warnings.push(m.text());
  });
  await page.goto(base + query, { waitUntil: 'networkidle0' });
  if (clear) {
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'networkidle0' });
  }
  await page.waitForSelector('body[data-ready="1"]');
  return { page, errors, warnings };
}
const audio = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__touchUpAudio)));
const played = (a, name) => a.events.filter((e) => e.name === name && e.status === 'played');
async function tap(page, profile, sel) {
  const h = await page.$(sel);
  await h.scrollIntoView();
  const box = await h.boundingBox();
  if (profile === 'phone') await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  else await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
async function applyNow(page) {
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.querySelector('.stage[data-wiping]'));
}

async function functional(browser, profile) {
  const tag = '[' + profile + '] ';
  const vp = profiles[profile];
  // ---------- audio before and after the first gesture
  {
    const { page, errors, warnings } = await open(browser, vp);
    await sleep(300);
    let a = await audio(page);
    check(tag + 'no AudioContext before the first gesture', a.contextCreated === false && a.events.length === 0);
    check(tag + 'no autoplay warnings or errors on load', !warnings.concat(errors).some((w) => /AudioContext|autoplay/i.test(w)), warnings.concat(errors).join(' | '));
    // first gesture: a tube tap (touch) or key (desktop)
    const p0 = painting.patches[0];
    if (profile === 'phone') await tap(page, profile, '.tube[data-pigment="' + p0.target.recipe[0].pigment + '"]');
    else await page.keyboard.press(keyFor(painting, p0.target.recipe[0].pigment));
    await sleep(100);
    a = await audio(page);
    check(tag + 'first gesture starts audio; dab plays plip + knife swish', a.contextCreated && played(a, 'dab').length === 1 && played(a, 'knife').length === 1, JSON.stringify(a.events.map((e) => e.name + ':' + e.status)));
    for (const d of dabsOf(p0.target.recipe).slice(1)) await page.keyboard.press(keyFor(painting, d));
    await applyNow(page);
    a = await audio(page);
    const perfectChime = played(a, 'chime')[0]?.freq;
    check(tag + 'Apply plays the brush whoosh and the 3-note chime', played(a, 'whoosh').length === 1 && played(a, 'chime').length === 1, String(played(a, 'chime').length));
    check(tag + 'Invisible patch plays the bell', played(a, 'bell').length >= 1);
    // a bad mix on patch 2: lower chime
    await page.keyboard.press('2');
    await page.keyboard.press('s');
    await page.keyboard.press('s');
    await applyNow(page);
    a = await audio(page);
    const badChime = played(a, 'chime')[1]?.freq;
    check(tag + 'chime pitch rises with score', perfectChime > badChime, perfectChime + ' > ' + badChime + ' ' + JSON.stringify(a.events.slice(-8)));
    report.chime = { perfect: perfectChime, bad: badChime };
    // rapid dabbing: voice cap
    await page.keyboard.press('3');
    for (let k = 0; k < 12; k++) await page.keyboard.press(keyFor(painting, painting.pigments[k % 6]));
    await sleep(50);
    a = await audio(page);
    check(tag + 'rapid dabbing never exceeds 8 concurrent voices', a.maxActive <= 8 && a.maxActive >= 2, 'max ' + a.maxActive + ', capped ' + a.events.filter((e) => e.status === 'capped').length);
    report.maxVoices = a.maxActive;
    // finish the day -> pad sting
    for (let i = 2; i < painting.patches.length; i++) {
      await page.keyboard.press(String(i + 1));
      await page.keyboard.press('c');
      await page.keyboard.press('c');
      for (const d of dabsOf(painting.patches[i].target.recipe)) await page.keyboard.press(keyFor(painting, d));
      await applyNow(page);
    }
    await page.waitForSelector('.results .ba');
    a = await audio(page);
    check(tag + 'results play the pad sting once', played(a, 'pad').length === 1, JSON.stringify(a.events.filter((e) => e.name !== 'dab' && e.name !== 'knife').slice(-8)) + ' ' + a.active);
    check(tag + 'no console errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

  // ---------- mute (M / button), volume, persistence, Esc settings
  {
    const { page, errors } = await open(browser, vp);
    if (profile === 'phone') await tap(page, profile, '#mute-btn');
    else await page.keyboard.press('m');
    check(tag + (profile === 'phone' ? 'mute button' : 'M') + ' mutes', (await page.$eval('#mute-btn', (b) => b.getAttribute('aria-pressed'))) === 'true');
    const before = (await audio(page)).events.filter((e) => e.status === 'played').length;
    await page.keyboard.press(keyFor(painting, painting.pigments[0]));
    await page.keyboard.press(keyFor(painting, painting.pigments[1]));
    await applyNow(page);
    let a = await audio(page);
    check(tag + 'muted means fully silent (no voices created)', a.events.filter((e) => e.status === 'played').length === before && a.events.some((e) => e.status === 'muted'), JSON.stringify(a.events.slice(-4)));
    // settings: Esc on desktop, gear on phone
    if (profile === 'phone') await tap(page, profile, '#settings-btn');
    else await page.keyboard.press('Escape');
    await sleep(100);
    check(tag + (profile === 'phone' ? 'gear' : 'Esc') + ' opens settings', await page.$eval('#settings', (d) => d.open));
    const note = await page.$eval('.cv-note', (e) => e.textContent);
    check(tag + 'settings has the color-vision note', /Nudges describe the direction in words/.test(note));
    check(tag + 'settings shows mute state', await page.$eval('#set-mute', (e) => e.checked));
    await page.$eval('#set-volume', (e) => { e.value = '30'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.$eval('#set-lab', (e) => { e.click(); });
    if (profile === 'phone') await tap(page, profile, '#settings-close');
    else await page.keyboard.press('Escape');
    await sleep(100);
    check(tag + 'settings closes', !(await page.$eval('#settings', (d) => d.open)));
    check(tag + 'Lab delta readout shows after Apply when enabled', /ΔL\* [+−]\d/.test((await page.$eval('.lab-readout', (e) => e.textContent).catch(() => '')) || ''));
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForSelector('body[data-ready="1"]');
    const s = await page.evaluate(() => JSON.parse(localStorage.getItem('touch-up:settings')));
    check(tag + 'mute and volume persist across reload', s.muted === true && s.volume === 0.3 && (await page.$eval('#mute-btn', (b) => b.getAttribute('aria-pressed'))) === 'true', JSON.stringify(s));
    await page.keyboard.press('m');
    const s2 = await page.evaluate(() => JSON.parse(localStorage.getItem('touch-up:settings')));
    check(tag + 'M toggles back to sound on', s2.muted === false);
    check(tag + 'no console errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

  // ---------- nudges
  {
    const { page, errors } = await open(browser, vp);
    check(tag + 'nudge disabled with an empty palette', await page.$eval('#nudge', (b) => b.disabled));
    await page.keyboard.press('s');
    await page.keyboard.press('a');
    if (profile === 'phone') await tap(page, profile, '#nudge');
    else await page.keyboard.press('n');
    const t1 = await page.$eval('.nudge-text', (e) => e.textContent);
    check(tag + 'nudge says the direction in words', /too (dark|light|green|red|blue|yellow)\. It needs to be|Very close/.test(t1) && !/\d/.test(t1.replace('💡', '')), t1);
    check(tag + 'nudge counter shows 1/2', /1\/2/.test(await page.$eval('#nudge', (b) => b.textContent)));
    check(tag + 'no score % shown by a nudge', (await page.$('.result-score')) === null);
    await applyNow(page);
    check(tag + 'nudge unavailable on an applied patch', await page.$eval('#nudge', (b) => b.disabled) && (await page.$eval('.nudge-text', (e) => e.textContent)) === '');
    await page.keyboard.press('2');
    await page.keyboard.press('a');
    await page.keyboard.press('n');
    await page.keyboard.press('a');
    await page.keyboard.press('n');
    check(tag + 'only 2 nudges per day', /0\/2/.test(await page.$eval('#nudge', (b) => b.textContent)) && (await page.$eval('#nudge', (b) => b.disabled)));
    await page.reload({ waitUntil: 'networkidle0' });
    await page.waitForSelector('body[data-ready="1"]');
    check(tag + 'used nudges persist across reload', /0\/2/.test(await page.$eval('#nudge', (b) => b.textContent)));
    for (let i = 1; i < painting.patches.length; i++) {
      await page.keyboard.press(String(i + 1));
      await page.keyboard.press('s');
      await page.keyboard.press('s');
      await applyNow(page);
    }
    await page.waitForSelector('.results .ba');
    const share = await page.$eval('#share-text', (e) => e.textContent);
    check(tag + 'share card marked with 💡 after using nudges', / 💡$/.test(share), JSON.stringify(share));
    const m = await page.evaluate(() => JSON.parse(localStorage.getItem('touch-up:meta')));
    check(tag + 'nudges recorded with the daily', Object.values(m.dailies)[0].nudges === 2);
    check(tag + 'No Nudges achievement not awarded', !m.achievements['no-nudges-90']);
    check(tag + 'no console errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

  // ---------- reduced motion
  {
    const { page, errors } = await open(browser, vp, '?date=' + DATE, { reduced: true });
    const p0 = painting.patches[0];
    const seen = await page.evaluate(() => {
      window.__seen = { splat: 0, sparkle: 0, wipe: 0 };
      new MutationObserver((ms) => {
        for (const m of ms) {
          for (const n of m.addedNodes) {
            if (n.classList?.contains('splat')) window.__seen.splat++;
            if (n.classList?.contains('sparkle')) window.__seen.sparkle++;
          }
          if (m.type === 'attributes' && m.target.dataset?.wiping) window.__seen.wipe++;
        }
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-wiping'] });
      return true;
    });
    void seen;
    for (const d of dabsOf(p0.target.recipe)) await page.keyboard.press(keyFor(painting, d));
    await page.keyboard.press('Enter');
    await sleep(300);
    const s = await page.evaluate(() => window.__seen);
    const anim = await page.evaluate(() => ({
      swatch: getComputedStyle(document.querySelector('.mix-swatch')).animationName,
      btn: getComputedStyle(document.querySelector('.btn')).transitionDuration,
    }));
    check(tag + 'reduced motion: no splat, swirl, sparkle or fill-in wipe', s.splat === 0 && s.sparkle === 0 && s.wipe === 0, JSON.stringify(s));
    check(tag + 'reduced motion: transitions and animations off', anim.swatch === 'none' && /^0s/.test(anim.btn), JSON.stringify(anim));
    const p = painting.patches[0];
    const px = await page.$eval('canvas.painting', (c, x, y) => [...c.getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3), p.x, p.y + 3);
    const mix = await page.$eval('.result-swatches .mini-swatch', (e) => getComputedStyle(e).backgroundColor);
    check(tag + 'reduced motion: patch filled instantly', 'rgb(' + px.join(', ') + ')' === mix, px + ' vs ' + mix);
    check(tag + 'no console errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }

  // ---------- normal motion: animations do run
  {
    const { page } = await open(browser, vp);
    await page.evaluate(() => {
      window.__seen = { splat: 0, sparkle: 0, wipe: 0 };
      new MutationObserver((ms) => {
        for (const m of ms) {
          for (const n of m.addedNodes) {
            if (n.classList?.contains('splat')) window.__seen.splat++;
            if (n.classList?.contains('sparkle')) window.__seen.sparkle++;
          }
          if (m.type === 'attributes' && m.target.dataset?.wiping) window.__seen.wipe++;
        }
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-wiping'] });
    });
    for (const d of dabsOf(painting.patches[0].target.recipe)) await page.keyboard.press(keyFor(painting, d));
    const stir = await page.$eval('.swatch-wrap', (e) => e.classList.contains('stir') && getComputedStyle(e.querySelector('.knife')).animationDuration);
    await page.keyboard.press('Enter');
    await sleep(800);
    const s = await page.evaluate(() => window.__seen);
    check(tag + 'juice: splat per dab, 300 ms knife swirl, fill-in wipe, sparkle on Invisible', s.splat > 0 && stir === '0.3s' && s.wipe > 0 && s.sparkle === 1, JSON.stringify({ ...s, stir }));
    await page.close();
  }
}

// ---------- layouts and contrast
function lum(rgb) {
  const v = rgb.map((c) => c / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

async function layouts(browser) {
  const sizes = [[360, 640, true], [768, 1024, true], [1280, 800, false], [1920, 1080, false]];
  let worst = { r: 99 };
  for (const [w, h, touch] of sizes) {
    const tag = '[' + w + 'x' + h + '] ';
    const vp = { width: w, height: h, isMobile: touch && w < 600, hasTouch: touch, deviceScaleFactor: 1 };
    const { page, errors } = await open(browser, vp);
    const info = await page.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect().toJSON();
      const small = [...document.querySelectorAll('button')].filter((b) => b.getClientRects().length > 0).filter((b) => {
        const q = b.getBoundingClientRect();
        return q.width < 48 || q.height < 48;
      }).map((b) => b.id || b.className);
      return { overflow: document.documentElement.scrollWidth - innerWidth, stage: r('.stage'), pal: r('.palette-col'), small };
    });
    check(tag + 'no horizontal overflow', info.overflow <= 0, String(info.overflow));
    check(tag + 'painting and palette visible and sized', info.stage.width >= Math.min(w - 40, 300) * 0.9 && info.pal.width >= 280, JSON.stringify({ s: Math.round(info.stage.width), p: Math.round(info.pal.width) }));
    check(tag + 'every button at least 48x48', info.small.length === 0, info.small.join(','));
    if (w >= 1024) check(tag + 'side by side', info.pal.left >= info.stage.right - 1);
    else check(tag + 'stacked: palette below painting', info.pal.top >= info.stage.bottom);
    // contrast of every visible text node
    const texts = await page.evaluate(() => {
      const out = [];
      const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(',').map(Number); return { rgb: p.slice(0, 3), a: p.length > 3 ? p[3] : 1 }; };
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const seen = new Set();
      while (walker.nextNode()) {
        const t = walker.currentNode;
        if (!t.textContent.trim()) continue;
        const e = t.parentElement;
        if (seen.has(e) || e.closest('[hidden], dialog:not([open]), .ba-tag, svg, .badge')) continue;
        if (!e.getClientRects().length) continue;
        seen.add(e);
        const cs = getComputedStyle(e);
        if (cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) continue;
        let bg = null;
        let n = e;
        while (n && n !== document.documentElement) {
          // Gradient panels: use their darkest tone.
          if (n.classList.contains('palette-col')) { bg = [0xe7, 0xe0, 0xd4]; break; }
          const b = parse(getComputedStyle(n).backgroundColor);
          if (b && b.a > 0.9) { bg = b.rgb; break; }
          n = n.parentElement;
        }
        let o = 1;
        for (let k = e; k; k = k.parentElement) o *= parseFloat(getComputedStyle(k).opacity);
        const dis = e.closest('button:disabled');
        out.push({ text: t.textContent.trim().slice(0, 30), color: parse(cs.color).rgb, bg, dis: !!dis, opacity: o });
      }
      return out;
    });
    const fails = [];
    for (const t of texts) {
      if (t.dis) continue; // disabled controls are exempt (WCAG 1.4.3)
      const bgs = t.bg ? [t.bg] : [[0x1d, 0x16, 0x12], [0x6d, 0x53, 0x38]]; // room: darkest and lamp-lit
      for (const b of bgs) {
        const r = ratio(t.color, b);
        if (r < worst.r) worst = { r, text: t.text, size: w + 'x' + h };
        if (r < 4.5) fails.push(t.text + ' ' + r.toFixed(2));
      }
    }
    check(tag + 'text contrast >= 4.5:1 (' + texts.length + ' text elements)', fails.length === 0, fails.slice(0, 5).join(' | '));
    check(tag + 'no console errors', errors.length === 0, errors.join(' | '));
    await page.close();
  }
  report.worstContrast = { ratio: Number(worst.r.toFixed(2)), text: worst.text, size: worst.size };
  // results layout at 360 wide
  {
    const { page } = await open(browser, { width: 360, height: 640, isMobile: true, hasTouch: true });
    for (let i = 0; i < painting.patches.length; i++) {
      await page.keyboard.press(String(i + 1));
      await page.keyboard.press('s');
      await page.keyboard.press('s');
      await page.keyboard.press('Enter');
    }
    await page.waitForSelector('.results .ba');
    const ov = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check('[360x640] results: no horizontal overflow', ov <= 0, String(ov));
    await page.close();
  }
}

// ---------- GitHub Pages subpath
async function pagesSubpath(browser) {
  const dist = join(root, 'dist');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
  const server = createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    if (!url.startsWith('/touch-up/')) { res.statusCode = 404; return res.end('not found'); }
    let f = join(dist, url.slice('/touch-up/'.length) || 'index.html');
    if (!f.startsWith(dist + '/')) { res.statusCode = 404; return res.end('not found'); }
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    if (!existsSync(f)) { res.statusCode = 404; return res.end('not found'); }
    res.setHeader('content-type', types[extname(f)] ?? 'application/octet-stream');
    res.end(readFileSync(f));
  });
  await new Promise((r) => server.listen(4319, '127.0.0.1', r));
  const page = await browser.newPage();
  const bad = [];
  page.on('response', (r) => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.url()); });
  page.on('requestfailed', (r) => bad.push('failed ' + r.url()));
  await page.goto('http://localhost:4319/touch-up/?date=' + DATE, { waitUntil: 'networkidle0' });
  const ready = await page.waitForSelector('body[data-ready="1"]', { timeout: 10000 }).then(() => true).catch(() => false);
  check('Pages subpath /touch-up/: game loads with no 404s', ready && bad.length === 0, bad.join(' | '));
  await page.goto('http://localhost:4319/touch-up/?practice', { waitUntil: 'networkidle0' });
  check('Pages subpath: practice loads too', await page.waitForSelector('body[data-ready="1"]', { timeout: 10000 }).then(() => true).catch(() => false) && bad.length === 0);
  await page.close();
  server.close();
}

// ---------- performance: bundle size, memory over 20 practice rounds, fps under 4x CPU throttle
async function performance(browser) {
  let gz = 0;
  for (const f of readdirSync(join(root, 'dist/assets'))) if (/\.(js|css)$/.test(f)) gz += gzipSync(readFileSync(join(root, 'dist/assets', f))).length;
  report.gzipKB = Number((gz / 1024).toFixed(1));
  check('gzipped JS+CSS < 300 KB', gz < 300 * 1024, report.gzipKB + ' KB');

  const page = await browser.newPage();
  await page.setViewport(profiles.desktop);
  const cdp = await page.createCDPSession();
  await cdp.send('HeapProfiler.enable');
  await page.goto(base + '?practice=mem0', { waitUntil: 'networkidle0' });
  const heaps = [];
  for (let round = 0; round < 20; round++) {
    await page.waitForSelector('body[data-ready="1"]');
    const n = await page.$$eval('.badge', (b) => b.length);
    for (let i = 0; i < n; i++) {
      await page.keyboard.press(String(i + 1));
      await page.keyboard.press('s');
      await page.keyboard.press('a');
      await page.keyboard.press('Enter');
    }
    await page.waitForSelector('#practice-again');
    await cdp.send('HeapProfiler.collectGarbage');
    const m = await cdp.send('Runtime.getHeapUsage');
    heaps.push(m.usedSize);
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.click('#practice-again')]);
  }
  const mb = heaps.map((h) => h / 1048576);
  report.heapMB = { first: Number(mb[0].toFixed(2)), last: Number(mb[19].toFixed(2)), max: Number(Math.max(...mb).toFixed(2)) };
  check('no memory growth over 20 practice rounds', mb[19] < mb[0] * 1.25 + 1, JSON.stringify(report.heapMB));
  const keys = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes(':practice:')).length);
  check('practice saves pruned (at most one kept)', keys <= 1, String(keys));

  // fps during swirl + wipe with 4x CPU throttling
  await page.goto(base + '?date=' + DATE, { waitUntil: 'networkidle0' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('body[data-ready="1"]');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.evaluate(() => {
    window.__frames = [];
    const loop = (t) => { window.__frames.push(t); if (window.__frames.length < 2000) requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  });
  await page.keyboard.press(keyFor(painting, painting.patches[0].target.recipe[0].pigment));
  await sleep(350);
  await page.keyboard.press('a');
  await page.keyboard.press('Enter');
  await sleep(700);
  const frames = await page.evaluate(() => window.__frames);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const d = [];
  for (let i = 1; i < frames.length; i++) d.push(frames[i] - frames[i - 1]);
  // Ignore the long task of the Apply handler itself (render + scoring) and measure the animation frames.
  const sorted = [...d].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const p90 = sorted[Math.floor(sorted.length * 0.9)];
  report.fps4x = { medianFps: Number((1000 / median).toFixed(1)), p90FrameMs: Number(p90.toFixed(1)), frames: d.length, longest: Number(sorted[sorted.length - 1].toFixed(1)) };
  check('animations ~60 fps under 4x CPU throttle (median frame)', 1000 / median >= 55, JSON.stringify(report.fps4x));
  await page.close();
}

const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--autoplay-policy=user-gesture-required', '--disable-features=BackForwardCache'] });
try {
  for (const p of Object.keys(profiles)) await functional(browser, p);
  await layouts(browser);
  await pagesSubpath(browser);
  await performance(browser);
} finally {
  await browser.close();
}
console.log('\nREPORT ' + JSON.stringify(report));
console.log('\nE2E M5: ' + passed + ' passed, ' + failed + ' failed');
if (failed) {
  console.log(failures.join('\n'));
  process.exit(1);
}
