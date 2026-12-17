#!/usr/bin/env node
// End-to-end checks for M4 results and meta, in headless Chrome via puppeteer-core.
//   npm run build && npx vite preview --port 4173 &
//   node tools/e2e-m4.mjs [baseUrl]
import puppeteer from 'puppeteer-core';
import { generateDaily } from './e2e-gen.mjs';
const generateDailyFor = (d) => generateDaily(d);
function keyForIn(p, pigment) {
  const i = p.pigments.indexOf(pigment);
  if (i >= 0) return TUBE_KEYS[i];
  if (pigment === 'white') return 'a';
  if (pigment === 'black') return 's';
  throw new Error('pigment not in palette: ' + pigment);
}

const base = process.argv[2] ?? 'http://localhost:4173/';
const chrome = process.env.CHROME ?? '/usr/bin/google-chrome';
// Use future dates so the displayed streak (measured against the real today) never lapses while the suite runs.
const localToday = (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })();
const shift = (date, n) => { const [y, m, d] = date.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d + n)); return t.toISOString().slice(0, 10); };
const DATE = shift(localToday, 10);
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

const profiles = {
  desktop: { viewport: { width: 1280, height: 800 }, touch: false },
  phone: { viewport: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, touch: true },
};

async function open(browser, profile, query = '?date=' + DATE) {
  const page = await browser.newPage();
  await page.setViewport(profiles[profile].viewport);
  const origin = new URL(base).origin;
  await browser.defaultBrowserContext().overridePermissions(origin, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']).catch(() => {});
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(base + query, { waitUntil: 'networkidle0' });
  await page.waitForSelector('body[data-ready="1"]');
  return { page, errors };
}
const text = (page, sel) => page.$eval(sel, (e) => e.textContent.trim()).catch(() => null);
const meta = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('touch-up:meta') ?? 'null'));

async function tap(page, profile, sel) {
  await (await page.$(sel)).scrollIntoView();
  const box = await (await page.$(sel)).boundingBox();
  const pt = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  if (profiles[profile].touch) await page.touchscreen.tap(pt.x, pt.y);
  else await page.mouse.click(pt.x, pt.y);
}

/** Plays all patches with the stored recipes (perfect) or black+black (bad). */
async function playAll(page, profile, mode = 'recipe') {
  for (let i = 0; i < painting.patches.length; i++) {
    await page.keyboard.press(String(i + 1));
    const dabs = mode === 'recipe' ? painting.patches[i].target.recipe.flatMap((d) => Array(d.count).fill(d.pigment)) : ['black', 'black'];
    for (const d of dabs) await page.keyboard.press(keyFor(d));
    await page.keyboard.press('Enter');
    if (dabs.length === 1) await page.keyboard.press('Enter');
  }
  await page.waitForSelector('.results .ba');
}

const sliderPos = (page) => page.$eval('.ba', (e) => Number(e.dataset.pos));

async function sliderPoint(page, frac) {
  const box = await (await page.$('.ba-canvas')).boundingBox();
  return { box, x: box.x + box.width * frac, y: box.y + box.height / 2 };
}

async function run(profile) {
  const touch = profiles[profile].touch;
  const tag = '[' + profile + '] ';
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
  try {
    // ---------- results flow
    {
      const { page, errors } = await open(browser, profile);
      await playAll(page, profile);
      check(tag + 'results replace the play layout', await page.$eval('.layout', (e) => e.hidden));
      check(tag + 'results show total score', (await text(page, '.results-score')) === '100.0%', await text(page, '.results-score'));
      check(tag + 'results show rank', (await text(page, '.results-rank')) === 'Master Restorer', await text(page, '.results-rank'));
      const rows = await page.$$eval('.breakdown tr.complete-row', (trs) => trs.map((tr) => tr.textContent));
      check(tag + 'per-patch breakdown has 5 rows', rows.length === 5, String(rows.length));
      const recipes = await page.$$eval('.breakdown .recipe', (tds) => tds.map((td) => td.textContent));
      const expected = painting.patches.map((p) => p.target.recipe.map((d) => d.count).join('+'));
      check(
        tag + 'recipe reveal lists each patch recipe with dab counts',
        recipes.every((r, i) => {
          const first = [...r.matchAll(/(\d+) /g)].map((m) => m[1]);
          return first.slice(0, painting.patches[i].target.recipe.length).join('+') === expected[i] && /You used \d+ dab/.test(r);
        }),
        recipes.join(' | '),
      );
      const share = await page.$eval('#share-text', (e) => e.textContent);
      check(tag + 'share text format', share === 'Touch-Up ' + DATE + ' — 100.0% Master Restorer\n🟩🟩🟩🟩🟩', JSON.stringify(share));

      // slider starts centered
      check(tag + 'slider starts at 50', (await sliderPos(page)) === 50);
      const pixelsAt = (x, y) =>
        page.$eval('.ba-canvas', (c, x, y) => [...c.getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3).join(','), x, y);
      if (!touch) {
        const { box } = await sliderPoint(page, 0);
        await page.mouse.move(box.x + box.width * 0.5, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * 0.25, box.y + box.height / 2, { steps: 8 });
        await page.mouse.up();
        const p = await sliderPos(page);
        check(tag + 'mouse drag moves the slider to ~25', Math.abs(p - 25) <= 2, String(p));
        // click jumps
        await page.mouse.click(box.x + box.width * 0.8, box.y + box.height / 2);
        check(tag + 'mouse click moves the slider to ~80', Math.abs((await sliderPos(page)) - 80) <= 2, String(await sliderPos(page)));
      } else {
        const { box } = await sliderPoint(page, 0);
        const y = box.y + box.height / 2;
        const cdp = await page.createCDPSession();
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width * 0.5, y }] });
        for (let k = 1; k <= 6; k++) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + box.width * (0.5 - (0.25 * k) / 6), y }] });
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        const p = await sliderPos(page);
        check(tag + 'touch drag moves the slider to ~25', Math.abs(p - 25) <= 2, String(p));
        await page.touchscreen.tap(box.x + box.width * 0.8, y);
        check(tag + 'touch tap moves the slider to ~80', Math.abs((await sliderPos(page)) - 80) <= 2, String(await sliderPos(page)));
      }
      await page.focus('.ba-handle');
      const before = await sliderPos(page);
      await page.keyboard.press('ArrowLeft');
      const left = await sliderPos(page);
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      const right = await sliderPos(page);
      check(tag + 'arrow keys move the slider by 5', left === before - 5 && right === before + 5, [before, left, right].join(','));
      // slider extremes show before vs after: at 0 everything is "after" (repaired), at 100 everything is "before"
      await page.keyboard.press('Home');
      check(tag + 'Home shows all after', (await sliderPos(page)) === 0);
      const allAfter = [];
      for (const p of painting.patches) allAfter.push(await pixelsAt(p.x, p.y));
      await page.keyboard.press('End');
      check(tag + 'End shows all before', (await sliderPos(page)) === 100);
      const allBefore = [];
      for (const p of painting.patches) allBefore.push(await pixelsAt(p.x, p.y));
      const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(',');
      check(
        tag + 'before shows bare patches, after shows the applied mixes',
        painting.patches.every((p, i) => allBefore[i] !== hex(p.target.hex) && allAfter[i] === hex(p.target.hex)),
        allBefore.join(' ') + ' / ' + allAfter.join(' '),
      );

      // clipboard
      await tap(page, profile, '#share');
      await page.waitForFunction(() => document.querySelector('.share-status').textContent.length > 0, { timeout: 5000 }).catch(() => {});
      const clip = await page.evaluate(() => navigator.clipboard.readText()).catch((e) => 'ERR ' + e.message);
      check(tag + 'Share copies the share text to the clipboard', clip.replace(/\r\n/g, '\n') === share, JSON.stringify(clip) + ' ' + (await text(page, '.share-status')));

      // stats
      const m = await meta(page);
      check(tag + 'daily recorded in stats', m && m.version === 1 && m.stats.gamesPlayed === 1 && m.stats.streak === 1, JSON.stringify(m && m.stats));
      check(tag + 'stats shown on results', (await page.$$eval('.stat-value', (e) => e.map((x) => x.textContent))).join(',') === '1,1,1,100.0%', (await page.$$eval('.stat-value', (e) => e.map((x) => x.textContent))).join(','));
      const aligned = await page.evaluate(() => {
        const ths = [...document.querySelectorAll('.breakdown th')].map((t) => t.getBoundingClientRect());
        const tds = [...document.querySelectorAll('.breakdown tr.complete-row')[0].children].map((t) => t.getBoundingClientRect());
        return ths.length === tds.length && ths.every((t, i) => Math.abs(t.left - tds[i].left) < 2 && getComputedStyle(document.querySelectorAll('.breakdown tr.complete-row')[0]).display === 'table-row');
      });
      check(tag + 'breakdown table columns line up under their headers', aligned);
      check(tag + 'achievements tracked in localStorage', m && m.achievements['first-touch-up'] === DATE && m.achievements['perfect-day'] === DATE, JSON.stringify(m && m.achievements));
      check(tag + 'no achievements panel', (await page.$('.achievements')) === null);

      // reload after completion: locked results
      await page.reload({ waitUntil: 'networkidle0' });
      await page.waitForSelector('body[data-ready="1"]');
      check(tag + 'reload after completion shows locked Results', (await page.$('.results .ba')) !== null && (await page.$eval('.layout', (e) => e.hidden)));
      check(tag + 'locked results keep the score', (await text(page, '.results-score')) === '100.0%');
      const m2 = await meta(page);
      check(tag + 'reload does not count the daily twice', m2.stats.gamesPlayed === 1);
      // lock survives losing the day's save
      await page.evaluate((d) => localStorage.removeItem('touch-up:v1:daily:' + d), DATE);
      await page.reload({ waitUntil: 'networkidle0' });
      await page.waitForSelector('body[data-ready="1"]');
      check(tag + 'lock holds when the day save is missing', (await page.$('.results .ba')) !== null && (await text(page, '.results-score')) === '100.0%');
      // lock holds when neither the day save nor stored patches exist
      await page.evaluate((d) => {
        localStorage.removeItem('touch-up:v1:daily:' + d);
        const m = JSON.parse(localStorage.getItem('touch-up:meta'));
        delete m.dailies[d].applied;
        localStorage.setItem('touch-up:meta', JSON.stringify(m));
      }, DATE);
      await page.reload({ waitUntil: 'networkidle0' });
      await page.waitForSelector('body[data-ready="1"]');
      check(tag + 'lock holds without the day save and without stored patches', (await page.$('.results-locked')) !== null && (await page.$eval('.layout', (e) => e.hidden)) && (await text(page, '.results-score')) === '100.0%');
      // streaks across days, with ?date as the mocked clock
      await page.evaluate(() => localStorage.clear());
      const playDay = async (d) => {
        d = shift(DATE, d);
        await page.goto(base + '?date=' + d, { waitUntil: 'networkidle0' });
        await page.waitForSelector('body[data-ready="1"]');
        const p = generateDailyFor(d);
        for (let i = 0; i < p.patches.length; i++) {
          await page.keyboard.press(String(i + 1));
          for (const dd of p.patches[i].target.recipe.flatMap((x) => Array(x.count).fill(x.pigment))) await page.keyboard.press(keyForIn(p, dd));
          await page.keyboard.press('Enter');
        }
        await page.waitForSelector('.results .ba');
        const vals = await page.$$eval('.stat-value', (e) => e.map((x) => x.textContent));
        return vals;
      };
      const s1 = await playDay(-2);
      const s2 = await playDay(-1);
      const s3 = await playDay(1);
      // All three dates are after the real today, so the displayed streak equals the stored streak.
      check(tag + 'streak grows on consecutive days', s1[1] === '1' && s2[1] === '2', s1.join(',') + ' / ' + s2.join(','));
      check(tag + 'streak resets after a missed day, best streak kept', s3[1] === '1' && s3[2] === '2' && s3[0] === '3', s3.join(','));
      await page.evaluate(() => localStorage.clear());
      await page.goto(base + '?date=' + DATE, { waitUntil: 'networkidle0' });
      await page.waitForSelector('body[data-ready="1"]');
      await playAll(page, profile);
      // next day is a fresh puzzle
      await page.goto(base + '?date=' + shift(DATE, 1), { waitUntil: 'networkidle0' });
      await page.waitForSelector('body[data-ready="1"]');
      check(tag + 'the next day is a fresh puzzle', (await page.$eval('.layout', (e) => !e.hidden)) && (await page.$('.results')) === null);

      // practice separation
      const beforePractice = await meta(page);
      await page.goto(base + '?practice=e2e-practice', { waitUntil: 'networkidle0' });
      await page.waitForSelector('body[data-ready="1"]');
      check(tag + 'practice offers a restart', (await page.$('#practice-restart')) !== null);
      await playAll(page, profile, 'bad');
      check(tag + 'practice results have no stats', (await page.$('.stats')) === null && /Practice/.test(await text(page, '.results h2')));
      const practiceShare = await page.$eval('#share-text', (e) => e.textContent);
      check(tag + 'practice share text is labelled practice', /^Touch-Up practice — /.test(practiceShare), practiceShare);
      await page.reload({ waitUntil: 'networkidle0' });
      await page.waitForSelector('body[data-ready="1"]');
      await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), tap(page, profile, '#practice-again')]);
      await page.waitForSelector('body[data-ready="1"]');
      check(
        tag + 'practice is restartable after completion',
        /practice=/.test(page.url()) && !/e2e-practice/.test(page.url()) && (await page.$eval('.layout', (e) => !e.hidden)),
        page.url(),
      );
      const afterPractice = await meta(page);
      check(tag + 'practice does not change stats, streaks or achievements', JSON.stringify(beforePractice) === JSON.stringify(afterPractice));

      // clipboard fallback: no async clipboard API -> execCommand path
      await page.goto(base + '?date=' + DATE, { waitUntil: 'networkidle0' });
      await page.waitForSelector('body[data-ready="1"]');
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
        window.__copied = null;
        document.execCommand = (cmd) => {
          if (cmd !== 'copy') return false;
          window.__copied = document.activeElement && document.activeElement.value;
          return true;
        };
      });
      await tap(page, profile, '#share');
      await page.waitForFunction(() => document.querySelector('.share-status').textContent.length > 0, { timeout: 5000 }).catch(() => {});
      const fb = await page.evaluate(() => window.__copied);
      check(tag + 'clipboard fallback copies the share text', fb === share && (await text(page, '.share-status')) === 'Copied!', JSON.stringify(fb));

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      check(tag + 'results: no horizontal overflow', overflow <= 0, String(overflow));
      check(tag + 'no console errors', errors.length === 0, errors.join(' | '));
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

for (const profile of Object.keys(profiles)) await run(profile);
console.log('\nE2E M4: ' + passed + ' passed, ' + failed + ' failed');
if (failed) {
  console.log(failures.join('\n'));
  process.exit(1);
}
