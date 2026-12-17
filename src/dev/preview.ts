// Dev preview (M2): renders the generated painting for a date or practice seed.
//   ?date=YYYY-MM-DD   daily painting for that local date (default: today)
//   ?practice=SEED     practice painting (add &patches=3|5|8)
//   ?repaired=1        fill each patch with its target color
//   ?swatches=1        also show the M1 pigment swatches
import { generateDaily, generatePractice, type Painting } from '../generator';
import { renderPainting } from '../render';
import { THEME_NAMES, addDays, isValidDateString, localDateString } from '../daily';
import { getPigment } from '../mix';
import { mixSrgb } from '../mix';
import { srgbToHex } from '../color';
import { hashBytes, hashText } from '../rng';
import { renderSwatches } from './swatches';

const app = document.getElementById('app')!;
const params = new URLSearchParams(location.search);

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function link(label: string, query: Record<string, string>): HTMLAnchorElement {
  const a = el('a', 'nav-link', label);
  const q = new URLSearchParams(query);
  q.set('dev', '1');
  if (params.get('swatches') === '1') q.set('swatches', '1');
  if (params.get('repaired') === '1') q.set('repaired', '1');
  a.href = '?' + q.toString();
  return a;
}

function recipeText(p: Painting['patches'][number]): string {
  return p.target.recipe.map((d) => d.count + ' ' + getPigment(d.pigment).name).join(' + ');
}

const practice = params.get('practice');
const dateParam = params.get('date');
const date = dateParam && isValidDateString(dateParam) ? dateParam : localDateString();
const patchParam = Number(params.get('patches') ?? 5);
const patchCount = Number.isInteger(patchParam) && patchParam >= 1 && patchParam <= 8 ? patchParam : 5;
const repaired = params.get('repaired') === '1';

const t0 = performance.now();
const painting = practice ? generatePractice(practice, patchCount) : generateDaily(date);
const t1 = performance.now();
const pixels = renderPainting(painting, { repaired });
const t2 = performance.now();

app.append(el('h1', undefined, 'Touch-Up'));
const sub = el('p', 'sub');
sub.textContent =
  (practice ? 'Practice painting "' + practice + '"' : 'Daily painting for ' + date) +
  ' · ' + THEME_NAMES[painting.theme] + ' · dev preview';
app.append(sub);

const nav = el('div', 'nav');
if (!practice) {
  nav.append(link('← ' + addDays(date, -1), { date: addDays(date, -1) }), link(addDays(date, 1) + ' →', { date: addDays(date, 1) }));
}
const toggle = el('a', 'nav-link', repaired ? 'Show damage' : 'Show repaired');
const tq = new URLSearchParams(location.search);
if (repaired) tq.delete('repaired');
else tq.set('repaired', '1');
toggle.href = '?' + tq.toString();
nav.append(toggle);
app.append(nav);

const stage = el('div', 'stage');
const canvas = el('canvas', 'painting');
canvas.width = painting.width;
canvas.height = painting.height;
canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(pixels), painting.width, painting.height), 0, 0);
stage.append(canvas);
for (const p of painting.patches) {
  const badge = el('span', 'badge', String(p.index));
  badge.style.left = ((p.x + p.radius * 0.72) / painting.width) * 100 + '%';
  badge.style.top = ((p.y - p.radius * 0.72) / painting.height) * 100 + '%';
  stage.append(badge);
}
app.append(stage);

const tubes = el('div', 'tubes');
for (const id of [...painting.pigments, 'white', 'black']) {
  const t = el('div', 'dev-tube');
  const chip = el('span', 'tube-chip');
  chip.style.background = srgbToHex(mixSrgb([{ pigment: id, count: 1 }]));
  t.append(chip, el('span', undefined, getPigment(id).name));
  tubes.append(t);
}
app.append(el('h2', undefined, "Today's tubes"), tubes);

const table = el('table', 'patches');
const head = el('tr');
for (const h of ['#', 'Tier', 'Target', 'Stored recipe', 'Dabs', 'L*', 'Size']) head.append(el('th', undefined, h));
table.append(head);
for (const p of painting.patches) {
  const tr = el('tr');
  const sw = el('span', 'tube-chip');
  sw.style.background = p.target.hex;
  const tc = el('td');
  tc.append(sw, document.createTextNode(' ' + p.target.hex));
  tr.append(el('td', undefined, String(p.index)), el('td', undefined, String(p.tier)), tc,
    el('td', undefined, recipeText(p)), el('td', undefined, String(p.target.dabs)),
    el('td', undefined, p.target.lab.L.toFixed(1)), el('td', undefined, p.radius * 2 + ' px'));
  table.append(tr);
}
app.append(el('h2', undefined, 'Patches (dev only: shows the solutions)'), table);

const fp = el('pre', 'fingerprint');
fp.id = 'fingerprint';
const jsonHash = hashText(JSON.stringify(painting));
const pixelHash = hashBytes(pixels);
fp.dataset.jsonHash = jsonHash;
fp.dataset.pixelHash = pixelHash;
fp.dataset.seed = painting.seed;
fp.textContent =
  'seed ' + painting.seed + ' · data ' + jsonHash + ' · pixels ' + pixelHash +
  ' · generate ' + (t1 - t0).toFixed(1) + ' ms · render ' + (t2 - t1).toFixed(1) + ' ms';
app.append(fp);

if (params.get('json') === '1') {
  const pre = el('pre', 'painting-json', JSON.stringify(painting));
  pre.id = 'painting-json';
  app.append(pre);
}

if (params.get('swatches') === '1') renderSwatches(app);
