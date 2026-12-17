#!/usr/bin/env node
// End-to-end checks for the M3 playable loop, in headless Chrome via puppeteer-core.
//   npm run build && npx vite preview --port 4173 &
//   node tools/e2e.mjs [baseUrl]
// Desktop (mouse + keyboard) and phone portrait (touch emulation).
import puppeteer from 'puppeteer-core';
import { generateDaily } from './e2e-gen.mjs';

const base = process.argv[2] ?? 'http://localhost:4173/';
const chrome = process.env.CHROME ?? '/usr/bin/google-chrome';
const DATE = '2026-12-17';
const painting = generateDaily(DATE);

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

const TUBE_KEYS = ['q', 'w', 'e', 'r', 't', 'y'];
function keyFor(pigment) {
  const i = painting.pigments.indexOf(pigment);
  if (i >= 0) return TUBE_KEYS[i];
  if (pigment === 'white') return 'a';
  if (pigment === 'black') return 's';
  throw new Error('pigment not in palette: ' + pigment);
}
const dabsOf = (recipe) => recipe.flatMap((d) => Array(d.count).fill(d.pigment));

const profiles = {
  desktop: { viewport: { width: 1280, height: 800 }, touch: false },
  phone: {
    viewport: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
    touch: true,
  },
};

async function open(browser, profile, query = '') {
  const page = await browser.newPage();
  await page.setViewport(profiles[profile].viewport);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/favicon/.test(m.location()?.url ?? '')) errors.push(m.text());
  });
  await page.goto(base + '?date=' + DATE + query, { waitUntil: 'networkidle0' });
  await page.waitForSelector('body[data-ready="1"]');
  return { page, errors };
}

const text = (page, sel) => page.$eval(sel, (e) => e.textContent.trim()).catch(() => null);
const dabCount = async (page) => Number(/Dabs (\d+)\//.exec(await text(page, '.mix-count'))[1]);
const scoreText = (page) => text(page, '.result-score');

async function patchPoint(page, i, { canvas = false } = {}) {
  const p = painting.patches[i];
  if (!canvas) {
    const b = await page.$('.badge[data-index="' + i + '"]');
    const box = await b.boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }
  const box = await (await page.$('canvas.painting')).boundingBox();
  return { x: box.x + (p.x / painting.width) * box.width, y: box.y + (p.y / painting.height) * box.height };
}

async function tap(page, profile, pt) {
  if (profiles[profile].touch) await page.touchscreen.tap(pt.x, pt.y);
  else await page.mouse.click(pt.x, pt.y);
}

async function selectPatch(page, profile, i, how) {
  if (how === 'key') await page.keyboard.press(String(i + 1));
  else await tap(page, profile, await patchPoint(page, i, { canvas: how === 'canvas' }));
  await page.waitForFunction((n) => document.querySelector('.badge.selected')?.dataset.index === String(n), {}, i);
}

async function addDab(page, profile, pigment, how) {
  if (how === 'key') {
    await page.keyboard.press(keyFor(pigment));
  } else {
    const b = await page.$('.tube[data-pigment="' + pigment + '"]');
    const box = await b.boundingBox();
    await tap(page, profile, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  }
}

async function clickButton(page, profile, sel) {
  const box = await (await page.$(sel)).boundingBox();
  await tap(page, profile, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
}

async function centerOfPixel(page, x, y) {
  return page.$eval('canvas.painting', (c, x, y) => {
    const d = c.getContext('2d').getImageData(x, y, 1, 1).data;
    return [d[0], d[1], d[2]];
  }, x, y);
}
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

async function run(profile) {
  const touch = profiles[profile].touch;
  const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox', '--disable-gpu'], headless: true });
  const tag = '[' + profile + '] ';
  try {
    // ---------- layout, spoiler, tap sizes
    {
      const { page, errors } = await open(browser, profile);
      const body = await page.$eval('body', (b) => b.innerText);
      check(tag + 'no recipe spoiler in the game', !/stored recipe|Ember\d|\d+ (Ember|Rose|Lemon|Sky|Moss|Umber)/i.test(body) && !(await page.$('table.patches')));
      const layout = await page.evaluate(() => {
        const p = document.querySelector('.stage').getBoundingClientRect();
        const q = document.querySelector('.palette-col').getBoundingClientRect();
        const small = [...document.querySelectorAll('button, .badge')].filter((b) => b.getClientRects().length > 0).filter((b) => {
        const hit = b.classList.contains('badge') ? b.querySelector ? null : null : null;
        void hit;
          const r = b.getBoundingClientRect();
          // Badges have an invisible 48x48 ::before tap area.
          if (b.classList.contains('badge')) {
            const a = getComputedStyle(b, '::before');
            return parseFloat(a.width) < 48 || parseFloat(a.height) < 48;
          }
          return r.width < 48 || r.height < 48;
        }).map((b) => b.className + ':' + b.textContent);
        return { paintingTop: p.top, paletteTop: q.top, paintingRight: p.right, paletteLeft: q.left, small, scrollW: document.documentElement.scrollWidth, w: innerWidth };
      });
      if (touch) check(tag + 'portrait: painting on top, palette below', layout.paletteTop >= layout.paintingTop + 100 && layout.paletteLeft < layout.paintingRight);
      else check(tag + 'landscape: painting and palette side by side', layout.paletteLeft >= layout.paintingRight - 1);
      check(tag + 'all buttons at least 48x48 px', layout.small.length === 0, layout.small.join(', '));
      {
        const cb = await (await page.$('canvas.painting')).boundingBox();
        const scale = cb.width / painting.width;
        const scaleY = cb.height / painting.height;
        let okAll = true;
        for (let i = 0; i < painting.patches.length; i++) {
          const p = painting.patches[i];
          for (const [dx, dy] of [[22, 0], [-22, 0], [0, 22], [0, -22]]) {
            await page.keyboard.press(String(((i + 1) % painting.patches.length) + 1));
            await tap(page, profile, { x: cb.x + (p.x * scale) + dx, y: cb.y + (p.y * scaleY) + dy });
            const sel = await page.$eval('.badge.selected', (b) => Number(b.dataset.index));
            if (sel !== i) okAll = false;
          }
        }
        check(tag + 'patch tap area at least 48 CSS px across (taps 22 px off-center select it)', okAll, 'scale ' + scale.toFixed(2));
      }
      check(tag + 'no horizontal overflow', layout.scrollW <= layout.w, layout.scrollW + ' > ' + layout.w);
      check(tag + 'no numeric % before Apply', !/\d+(\.\d)?%/.test(body));
      check(tag + 'no console errors', errors.length === 0, errors.join(' | '));
      await page.close();
    }

    // ---------- full daily using the stored recipes
    {
      const { page, errors } = await open(browser, profile);
      const scores = [];
      for (let i = 0; i < painting.patches.length; i++) {
        const how = touch ? (i % 2 === 0 ? 'badge' : 'canvas') : i % 2 === 0 ? 'key' : 'canvas';
        await selectPatch(page, profile, i, how);
        const dabs = dabsOf(painting.patches[i].target.recipe);
        for (const d of dabs) await addDab(page, profile, d, touch ? 'tube' : i % 2 === 0 ? 'key' : 'tube');
        check(tag + 'patch ' + (i + 1) + ': dab count on palette', (await dabCount(page)) === dabs.length);
        check(tag + 'patch ' + (i + 1) + ': no % while mixing', (await scoreText(page)) === null);
        if (touch) await clickButton(page, profile, '.btn-primary');
        else await page.keyboard.press('Enter');
        await page.waitForSelector('.result-score').catch(() => {});
        // Let the 600 ms fill-in wipe finish (the last patch then shows the results).
        await page.waitForFunction(() => !document.querySelector('.stage[data-wiping]'));
        const s = i < painting.patches.length - 1 ? parseFloat(await scoreText(page)) : parseFloat(await page.$eval('.complete-row:last-child .patch-score', (e) => e.textContent));
        scores.push(s);
        // The patch is filled with the player's mix.
        const p = painting.patches[i];
        if (i === painting.patches.length - 1) continue; // results screen replaces the painting
        const px = await centerOfPixel(page, p.x, p.y + 3);
        const mixHex = await page.$eval('.result-swatches .mini-swatch', (e) => getComputedStyle(e).backgroundColor);
        const m = /rgb\((\d+), (\d+), (\d+)\)/.exec(mixHex).slice(1).map(Number);
        check(tag + 'patch ' + (i + 1) + ': filled with the mix after Apply', px.every((v, k) => v === m[k]), px + ' vs ' + m);
        // Applied patch ignores further applies; the palette is kept for the next patch.
      }
      await page.waitForSelector('.complete:not([hidden])');
      check(tag + 'recipe run: every patch >= 99', scores.every((s) => s >= 99), scores.join(', '));
      check(tag + 'day complete after 5 applies', (await page.$eval('.complete', (e) => !e.hidden)) && /5\/5 patches/.test(await text(page, '.sub')));
      check(tag + 'completion shows the daily score', /100\.0%/.test(await text(page, '.complete-score')), await text(page, '.complete-score'));
      // Reload restores applied patches.
      await page.reload({ waitUntil: 'networkidle0' });
      await page.waitForSelector('body[data-ready="1"]');
      check(tag + 'reload restores the completed day', /5\/5 patches/.test(await text(page, '.sub')) && (await page.$eval('.complete', (e) => !e.hidden)));
      check(tag + 'no console errors', errors.length === 0, errors.join(' | '));
      await page.evaluate(() => localStorage.clear());
      await page.close();
    }

    // ---------- bad run still completes
    {
      const { page } = await open(browser, profile);
      for (let i = 0; i < painting.patches.length; i++) {
        await selectPatch(page, profile, i, touch ? 'canvas' : 'key');
        await addDab(page, profile, 'black', touch ? 'tube' : 'key');
        await addDab(page, profile, 'black', touch ? 'tube' : 'key');
        if (touch) await clickButton(page, profile, '.btn-primary');
        else await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.querySelectorAll('.badge.done').length > 0);
      }
      await page.waitForSelector('.complete:not([hidden])');
      const scores = await page.$$eval('.complete-row .patch-score', (els) => els.map((e) => parseFloat(e.textContent)));
      check(tag + 'bad run completes the day', (await page.$eval('.complete', (e) => !e.hidden)) && scores.length === 5, scores.join(', '));
      check(tag + 'bad run scores low', scores.every((s) => s < 80), scores.join(', '));
      await page.evaluate(() => localStorage.clear());
      await page.close();
    }

    // ---------- one apply per patch, double activation
    {
      const { page } = await open(browser, profile);
      await selectPatch(page, profile, 0, 'key');
      await addDab(page, profile, painting.pigments[0], 'key');
      await addDab(page, profile, painting.pigments[1], 'key');
      if (touch) {
        const box = await (await page.$('.btn-primary')).boundingBox();
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        await page.touchscreen.tap(x, y);
        await page.touchscreen.tap(x, y);
      } else {
        const box = await (await page.$('.btn-primary')).boundingBox();
        // Two fast clicks (count: 2 makes puppeteer send a real double click).
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { count: 2 });
        await page.keyboard.press('Enter');
        await page.keyboard.press('Enter');
      }
      await page.waitForSelector('.result-score');
      const first = await page.evaluate(() => localStorage.getItem('touch-up:v1:daily:2026-12-17'));
      // Keyboard dabs and undo are ignored while an applied patch is selected.
      const dabsBefore = await dabCount(page);
      await addDab(page, profile, 'black', 'key');
      await addDab(page, profile, 'black', 'key');
      check(tag + 'keyboard dabs ignored on an applied patch', (await dabCount(page)) === dabsBefore);
      // Try again on the applied patch with a different mix (2 dabs, no confirm needed).
      await addDab(page, profile, 'black', 'key');
      await page.keyboard.press('Enter');
      await clickButton(page, profile, '.btn-primary').catch(() => {});
      const after = await page.evaluate(() => localStorage.getItem('touch-up:v1:daily:2026-12-17'));
      const done = await page.$$eval('.badge.done', (b) => b.length);
      check(tag + 'double activation applies once', done === 1, 'done=' + done);
      check(tag + 'applied patch cannot be re-applied', first === after);
      check(tag + 'Apply disabled on an applied patch', await page.$eval('.btn-primary', (b) => b.disabled));
      await page.evaluate(() => localStorage.clear());
      await page.close();
    }

    // ---------- undo, clear confirm, max dabs, 1-dab confirm
    {
      const { page } = await open(browser, profile);
      const p0 = painting.pigments[0];
      await addDab(page, profile, p0, 'key');
      await addDab(page, profile, p0, 'key');
      await addDab(page, profile, 'white', 'key');
      if (touch) await clickButton(page, profile, '.actions .btn:nth-child(1)');
      else await page.keyboard.down('Control'), await page.keyboard.press('z'), await page.keyboard.up('Control');
      check(tag + 'undo removes the last dab', (await dabCount(page)) === 2);
      if (!touch) {
        await page.keyboard.press('Backspace');
        check(tag + 'Backspace undoes', (await dabCount(page)) === 1);
        await addDab(page, profile, p0, 'key');
      }
      // Clear needs two activations.
      const clearSel = '.actions .btn:nth-child(2)';
      if (touch) await clickButton(page, profile, clearSel);
      else await page.keyboard.press('c');
      check(tag + 'Clear asks for confirmation', (await dabCount(page)) > 0 && /again/.test(await text(page, clearSel)));
      if (touch) await clickButton(page, profile, clearSel);
      else await page.keyboard.press('c');
      check(tag + 'second Clear empties the palette', (await dabCount(page)) === 0);
      for (let k = 0; k < 14; k++) await addDab(page, profile, p0, 'key');
      check(tag + 'palette caps at 12 dabs', (await dabCount(page)) === 12);
      for (let k = 0; k < 12; k++) await page.keyboard.press('Backspace');
      // One dab needs a confirm.
      await addDab(page, profile, p0, 'key');
      await page.keyboard.press('Enter');
      check(tag + '1-dab Apply asks for confirmation', (await scoreText(page)) === null && /1 dab/.test(await text(page, '.btn-primary')));
      await page.keyboard.press('Enter');
      await page.waitForSelector('.result-score');
      check(tag + 'confirmed 1-dab Apply applies', (await scoreText(page)) !== null);
      await page.evaluate(() => localStorage.clear());
      await page.close();
    }

    // ---------- compare
    {
      const { page } = await open(browser, profile);
      await addDab(page, profile, painting.pigments[2], 'key');
      await addDab(page, profile, painting.pigments[3], 'key');
      const p = painting.patches[0];
      const before = await centerOfPixel(page, p.x, p.y + 3);
      const mix = hexRgb(await page.$eval('.mix-swatch', (e) => {
        const m = /rgba?\((\d+), (\d+), (\d+)/.exec(getComputedStyle(e).backgroundColor);
        return '#' + m.slice(1).map((v) => Number(v).toString(16).padStart(2, '0')).join('');
      }));
      if (touch) {
        const box = await (await page.$('.actions .btn:nth-child(3)')).boundingBox();
        const cdp = await page.createCDPSession();
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
        await new Promise((r) => setTimeout(r, 250));
        const held = await centerOfPixel(page, p.x, p.y + 3);
        check(tag + 'holding Compare shows the mix in the patch', held.every((v, k) => v === mix[k]), held + ' vs ' + mix);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        await page.keyboard.down(' ');
        await new Promise((r) => setTimeout(r, 150));
        const held = await centerOfPixel(page, p.x, p.y + 3);
        check(tag + 'holding Space shows the mix in the patch', held.every((v, k) => v === mix[k]), held + ' vs ' + mix);
        await page.keyboard.up(' ');
      }
      await new Promise((r) => setTimeout(r, 100));
      const after = await centerOfPixel(page, p.x, p.y + 3);
      check(tag + 'release restores the bare patch', after.every((v, k) => v === before[k]), after + ' vs ' + before);
      check(tag + 'compare does not apply', (await scoreText(page)) === null);
      const guards = await page.$eval('.actions .btn:nth-child(3)', (b) => {
        const s = getComputedStyle(b);
        const ev = new MouseEvent('contextmenu', { cancelable: true, bubbles: true });
        b.dispatchEvent(ev);
        return { select: s.userSelect || s.webkitUserSelect, menuBlocked: ev.defaultPrevented };
      });
      check(tag + 'Compare button: no text selection, no context menu', guards.select === 'none' && guards.menuBlocked, JSON.stringify(guards));
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

for (const profile of Object.keys(profiles)) await run(profile);
console.log('\nE2E: ' + passed + ' passed, ' + failed + ' failed');
if (failed) {
  console.log(failures.join('\n'));
  process.exit(1);
}
