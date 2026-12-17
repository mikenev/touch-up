/**
 * Playable loop (M3): select a patch, mix dabs on the palette, undo, clear,
 * compare, apply, see the score. Mouse, keyboard and touch.
 */
import { generateDaily, generatePractice, type Painting, type Patch } from '../generator';
import { patchEdge, renderPainting } from '../render';
import { THEME_NAMES, isValidDateString, localDateString, practiceSeed } from '../daily';
import { getPigment, MAX_DABS, mixSrgb } from '../mix';
import { srgbToHex } from '../color';
import { linearRgbToLab, type Lab } from '../color';
import { mixLinear, totalDabs, type Dab } from '../mix';
import { scorePatch } from '../scoring';
import {
  addDab, appliedCount, applyMix, clearDabs, createGame, dailyScore, dayPalette, isComplete,
  mixHex, selectPatch, undoDab, type AppliedPatch, type GameState,
} from '../game';
import { rankFor } from '../scoring';
import { restoreGame, saveGame, saveKey } from '../save';
import { isDailyLocked, loadMeta, recordDaily, saveMeta, type Meta } from '../meta';
import { renderResults, renderLockedSummary } from './results';

const app = document.getElementById('app')!;
const params = new URLSearchParams(location.search);

const TUBE_KEYS = ['q', 'w', 'e', 'r', 't', 'y'];
const CLEAR_CONFIRM_MS = 3000;
const APPLY_CONFIRM_MS = 3000;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const practice = params.get('practice');
const isPractice = params.has('practice');
const dateParam = params.get('date');
const date = dateParam && isValidDateString(dateParam) ? dateParam : localDateString();
const practiceId = practice && practice.length > 0 ? practice : practiceSeed();
const patchParam = Number(params.get('patches') ?? 5);
const patchCount = Number.isInteger(patchParam) && patchParam >= 1 && patchParam <= 8 ? patchParam : 5;

let painting: Painting = isPractice ? generatePractice(practiceId, patchCount) : generateDaily(date);
let game: GameState = createGame(painting);
const storageKey = isPractice ? saveKey('practice', practiceId + ':' + patchCount) : saveKey('daily', date);
restoreGame(game, storageKey);
if (isPractice) prunePracticeSaves();

/** Keeps only the current practice save, so unlimited practice doesn't fill localStorage. */
function prunePracticeSaves(): void {
  try {
    const prefix = saveKey('practice', '');
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix) && k !== storageKey) stale.push(k);
    }
    for (const k of stale) localStorage.removeItem(k);
  } catch {
    // ignore
  }
}
if (!isPractice) rebuildLockedDaily();
if (game.applied[game.selected] !== null) {
  const next = game.applied.findIndex((a) => a === null);
  if (next >= 0) game.selected = next;
}

/**
 * Daily lock: if today's daily was completed (recorded in meta), make sure the
 * game shows it as complete, rebuilding the applied patches from the record
 * when the day's save is missing or corrupt.
 */
function rebuildLockedDaily(): void {
  const rec = loadMeta().dailies[date];
  if (!rec || isComplete(game) || !rec.applied || rec.applied.length !== painting.patches.length) return;
  if (!rec.applied.every((a) => a && typeof a.hex === 'string' && a.mix && typeof a.mix === 'object')) return;
  // Build every patch first; only replace the game state if all of them rebuild.
  const rebuilt: (AppliedPatch | null)[] = [];
  for (let i = 0; i < rec.applied.length; i++) {
    const a = rec.applied[i];
    const entries = Object.entries(a.mix);
    if (entries.length === 0 || !entries.every(([id, n]) => typeof id === 'string' && Number.isInteger(n) && (n as number) > 0)) return;
    const dabs: Dab[] = entries.map(([pigment, count]) => ({ pigment, count: count as number }));
    const patch = painting.patches[i];
    try {
      const result = scorePatch(linearRgbToLab(mixLinear(dabs)), patch.target.lab as Lab, totalDabs(dabs), patch.target.dabs);
      rebuilt.push({ mix: { ...a.mix }, hex: srgbToHex(mixSrgb(dabs)), result });
    } catch {
      return;
    }
  }
  game.applied = rebuilt;
  saveGame(game, storageKey);
}

// ------------------------------------------------------------------ DOM
const header = el('header', 'top');
const title = el('h1', undefined, 'Touch-Up');
const subtitle = el('p', 'sub');
header.append(title, subtitle);
if (isPractice) {
  const restart = el('button', 'btn practice-restart', 'New practice painting');
  restart.type = 'button';
  restart.id = 'practice-restart';
  restart.addEventListener('click', newPractice);
  header.append(restart);
}

const layout = el('div', 'layout');
const left = el('section', 'painting-col');
const stage = el('div', 'stage');
const canvas = el('canvas', 'painting');
canvas.width = painting.width;
canvas.height = painting.height;
const ctx = canvas.getContext('2d')!;
stage.append(canvas);
const badges: HTMLElement[] = [];
left.append(stage);
const result = el('div', 'result');
result.setAttribute('role', 'status');
result.setAttribute('aria-live', 'polite');
left.append(result);

const right = el('section', 'palette-col');
const palette = el('div', 'palette');
const mixSwatch = el('div', 'mix-swatch');
mixSwatch.setAttribute('aria-label', 'Mixed paint');
const mixInfo = el('div', 'mix-info');
palette.append(mixSwatch, mixInfo);
const tubes = el('div', 'tubes-grid');
const tubeButtons = new Map<string, HTMLButtonElement>();
const actions = el('div', 'actions');
const undoBtn = el('button', 'btn', 'Undo');
const clearBtn = el('button', 'btn', 'Clear');
const compareBtn = el('button', 'btn', 'Compare');
compareBtn.id = 'compare';
const applyBtn = el('button', 'btn btn-primary', 'Apply');
for (const b of [undoBtn, clearBtn, compareBtn, applyBtn]) b.type = 'button';
actions.append(undoBtn, clearBtn, compareBtn, applyBtn);
right.append(palette, tubes, actions);
layout.append(left, right);

const complete = el('section', 'complete');
complete.hidden = true;

const hint = el('p', 'keys-hint', 'Keys: 1–5 patch · Q W E R T Y tubes · A white · S black · Ctrl+Z undo · C clear · hold Space compare · Enter apply');
app.append(header, layout, complete, hint);

// ------------------------------------------------------------------ rendering
let base: Uint8ClampedArray | null = null;
let comparing = false;

function fills(): (string | null)[] {
  return game.applied.map((a) => (a ? a.hex : null));
}

function redraw(): void {
  const f = fills();
  if (comparing && game.dabs.length > 0 && game.applied[game.selected] === null) {
    f[game.selected] = mixHex(game.dabs);
  }
  const px = renderPainting(painting, { fills: f });
  ctx.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, painting.width, painting.height), 0, 0);
  base = px;
  drawSelection();
}

function drawSelection(): void {
  if (!base || isComplete(game)) return;
  const p = painting.patches[game.selected];
  ctx.putImageData(new ImageData(base as Uint8ClampedArray<ArrayBuffer>, painting.width, painting.height), 0, 0);
  // Dashed ring just outside the patch outline, plus a small numbered tag.
  ctx.save();
  ctx.lineWidth = 3;
  ctx.setLineDash([7, 5]);
  ctx.strokeStyle = game.applied[game.selected] ? 'rgba(34, 29, 26, 0.55)' : '#b4452f';
  ctx.beginPath();
  for (let k = 0; k <= 96; k++) {
    const th = (k / 96) * Math.PI * 2;
    const r = patchEdge(p, th) + 6;
    const x = p.x + Math.cos(th) * r;
    const y = p.y + Math.sin(th) * r;
    if (k === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
}

function placeBadges(): void {
  for (const b of badges) b.remove();
  badges.length = 0;
  painting.patches.forEach((p, i) => {
    const b = el('span', 'badge', String(i + 1));
    b.dataset.index = String(i);
    const a = -Math.PI / 4;
    const r = p.radius + 4;
    b.style.left = ((p.x + Math.cos(a) * r) / painting.width) * 100 + '%';
    b.style.top = ((p.y + Math.sin(a) * r) / painting.height) * 100 + '%';
    stage.append(b);
    badges.push(b);
  });
}

// ------------------------------------------------------------------ palette UI
function buildTubes(): void {
  tubes.replaceChildren();
  tubeButtons.clear();
  const ids = dayPalette(game);
  ids.forEach((id, i) => {
    const p = getPigment(id);
    const b = el('button', 'tube');
    b.type = 'button';
    b.dataset.pigment = id;
    const key = i < 6 ? TUBE_KEYS[i].toUpperCase() : id === 'white' ? 'A' : 'S';
    const blob = el('span', 'tube-paint');
    blob.style.background = srgbToHex(mixSrgb([{ pigment: id, count: 1 }]));
    const name = el('span', 'tube-name', p.name);
    const k = el('span', 'tube-key', key);
    b.append(blob, name, k);
    b.setAttribute('aria-label', 'Add a dab of ' + p.name);
    b.addEventListener('click', () => dab(id));
    tubes.append(b);
    tubeButtons.set(id, b);
  });
}

function updatePalette(): void {
  const n = game.dabs.length;
  const hex = mixHex(game.dabs);
  mixSwatch.style.background = hex ?? 'transparent';
  mixSwatch.classList.toggle('empty', hex === null);
  const counts = new Map<string, number>();
  for (const d of game.dabs) counts.set(d, (counts.get(d) ?? 0) + 1);
  mixInfo.replaceChildren();
  mixInfo.append(el('div', 'mix-count', 'Dabs ' + n + '/' + MAX_DABS));
  const list = el('div', 'mix-list');
  if (n === 0) list.textContent = 'Tap a tube to add paint';
  for (const [id, c] of counts) {
    const chip = el('span', 'mix-chip');
    const dot = el('span', 'tube-paint small');
    dot.style.background = srgbToHex(mixSrgb([{ pigment: id, count: 1 }]));
    chip.append(dot, document.createTextNode(c + ' ' + getPigment(id).name));
    list.append(chip);
  }
  mixInfo.append(list);
  const done = isComplete(game);
  const locked = game.applied[game.selected] !== null;
  for (const [id, b] of tubeButtons) b.disabled = done || locked || n >= MAX_DABS || !dayPalette(game).includes(id);
  undoBtn.disabled = done || locked || n === 0;
  clearBtn.disabled = done || locked || n === 0;
  compareBtn.disabled = done || locked || n === 0;
  applyBtn.disabled = done || locked || n === 0;
  if (locked && !done) applyBtn.textContent = 'Applied';
  else if (applyArmed) applyBtn.textContent = 'Apply 1 dab?';
  else applyBtn.textContent = 'Apply';
  clearBtn.textContent = clearArmed ? 'Tap again to clear' : 'Clear';
  badges.forEach((b, i) => {
    b.classList.toggle('selected', i === game.selected);
    b.classList.toggle('done', game.applied[i] !== null);
  });
}

function updateResult(): void {
  result.replaceChildren();
  const a = game.applied[game.selected];
  const p = painting.patches[game.selected];
  if (a) {
    const line = el('div', 'result-line');
    line.append(el('span', 'result-score', a.result.score.toFixed(1) + '%'));
    line.append(el('span', 'result-vis', a.result.visibility));
    if (a.result.bonus > 0) line.append(el('span', 'result-bonus', '+' + a.result.bonus + ' efficient'));
    result.append(el('div', 'result-title', 'Patch ' + p.index + ' touched up'), line);
    const sw = el('div', 'result-swatches');
    const mine = el('span', 'mini-swatch');
    mine.style.background = a.hex;
    const tgt = el('span', 'mini-swatch');
    tgt.style.background = p.target.hex;
    sw.append(mine, document.createTextNode('Your mix'), tgt, document.createTextNode('Target'));
    result.append(sw);
  } else {
    result.append(el('div', 'result-title', 'Patch ' + p.index + ' of ' + painting.patches.length));
    result.append(el('div', 'result-hint', 'Mix paint to match the color around the patch. The match % shows after Apply.'));
  }
}

/** Records a finished daily once (stats, streak, achievements, lock). */
function recordIfDailyComplete(): Meta | null {
  if (isPractice || !isComplete(game)) return null;
  const meta = loadMeta();
  if (isDailyLocked(meta, date)) return meta;
  const score = dailyScore(game)!;
  recordDaily(meta, {
    date,
    score,
    patchScores: game.applied.map((a) => a!.result.score),
    patchDeltaEs: game.applied.map((a) => a!.result.deltaE),
    patchDabs: game.applied.map((a) => Object.values(a!.mix).reduce((s, n) => s + n, 0)),
    recipeDabs: painting.patches.map((p) => p.target.dabs),
    nudges: 0, // nudges arrive in M5
    rank: rankFor(score),
    applied: game.applied.map((a) => ({ mix: { ...a!.mix }, hex: a!.hex, result: { ...a!.result } })),
  });
  saveMeta(meta);
  return meta;
}

function newPractice(): void {
  location.search = '?practice=' + practiceSeed() + (patchCount !== 5 ? '&patches=' + patchCount : '');
}

let resultsShown = false;

/**
 * Results replace the play layout once the painting is complete (and on reload
 * of a finished daily: the lock). A daily recorded as completed stays locked
 * even if its applied patches cannot be restored.
 */
function updateComplete(): void {
  const locked = !isPractice && isDailyLocked(loadMeta(), date);
  const done = isComplete(game) || locked;
  complete.hidden = !done;
  layout.hidden = done;
  hint.hidden = done;
  document.body.classList.toggle('in-results', done);
  if (!done) {
    resultsShown = false;
    return;
  }
  if (resultsShown) return;
  resultsShown = true;
  const recorded = recordIfDailyComplete();
  if (!isComplete(game)) {
    renderLockedSummary(complete, date, loadMeta(), newPractice);
    if (initialPaintDone) window.scrollTo(0, 0);
    return;
  }
  renderResults(complete, game, {
    isPractice,
    date,
    meta: isPractice ? null : (recorded ?? loadMeta()),
    onPracticeAgain: newPractice,
    onPlayPractice: newPractice,
  });
  if (initialPaintDone) window.scrollTo(0, 0);
}

function updateHeader(): void {
  subtitle.textContent =
    (isPractice ? 'Practice' : 'Daily · ' + date) + ' · ' + THEME_NAMES[painting.theme] + ' · ' +
    (!isPractice && !isComplete(game) && isDailyLocked(loadMeta(), date) ? painting.patches.length : appliedCount(game)) +
    '/' + painting.patches.length + ' patches';
}

function updateAll(): void {
  updateHeader();
  updatePalette();
  updateResult();
  updateComplete();
  redraw();
}

// ------------------------------------------------------------------ actions
let clearArmed = false;
let clearTimer = 0;
let applyArmed = false;
let applyTimer = 0;

function disarm(): void {
  clearArmed = false;
  applyArmed = false;
  window.clearTimeout(clearTimer);
  window.clearTimeout(applyTimer);
}

/** True when the palette can still be edited: the selected patch is unapplied and the day is not complete. */
function canEdit(): boolean {
  return !isComplete(game) && game.applied[game.selected] === null;
}

function dab(id: string): void {
  if (!canEdit()) return;
  disarm();
  stopCompare();
  if (addDab(game, id)) {
    updateAll();
  } else {
    flash(mixInfo, 'Palette full (12 dabs)');
  }
}

function undo(): void {
  if (!canEdit()) return;
  disarm();
  if (undoDab(game)) {
    if (game.dabs.length === 0) stopCompare();
    updateAll();
  }
}

function clear(): void {
  if (game.dabs.length === 0 || !canEdit()) return;
  if (!clearArmed) {
    disarm();
    clearArmed = true;
    clearTimer = window.setTimeout(() => {
      clearArmed = false;
      updatePalette();
    }, CLEAR_CONFIRM_MS);
    updatePalette();
    return;
  }
  disarm();
  stopCompare();
  clearDabs(game);
  updateAll();
}

function select(i: number): void {
  if (!selectPatch(game, i)) return;
  disarm();
  stopCompare();
  updateAll();
}

function apply(): void {
  clearArmed = false;
  stopCompare();
  const out = applyMix(game, applyArmed);
  if (out.ok) {
    disarm();
    // Start the next patch from an empty palette.
    clearDabs(game);
    saveGame(game, storageKey);
    updateAll();
    return;
  }
  if (out.reason === 'needs-confirm') {
    applyArmed = true;
    window.clearTimeout(applyTimer);
    applyTimer = window.setTimeout(() => {
      applyArmed = false;
      updatePalette();
    }, APPLY_CONFIRM_MS);
    updatePalette();
  }
  // 'already-applied' (e.g. a fast double tap) and 'empty' do nothing.
}

function startCompare(): void {
  if (comparing || game.dabs.length === 0 || game.applied[game.selected] !== null || isComplete(game)) return;
  comparing = true;
  compareBtn.classList.add('active');
  redraw();
}

function stopCompare(): void {
  if (!comparing) return;
  comparing = false;
  compareBtn.classList.remove('active');
  redraw();
}

function flash(target: HTMLElement, text: string): void {
  const note = el('div', 'flash', text);
  target.append(note);
  window.setTimeout(() => note.remove(), 1200);
}

// ------------------------------------------------------------------ input
function patchAt(clientX: number, clientY: number): number {
  const rect = canvas.getBoundingClientRect();
  const x = ((clientX - rect.left) / rect.width) * painting.width;
  const y = ((clientY - rect.top) / rect.height) * painting.height;
  // Hit areas are at least 48 CSS px across, even for small patches on a phone.
  const scale = rect.width / painting.width; // CSS px per canvas px
  const minHit = 24 / scale;
  let best = -1;
  let bestScore = Infinity;
  painting.patches.forEach((p: Patch, i) => {
    const dx = x - p.x;
    const dy = y - p.y;
    const d = Math.hypot(dx, dy);
    const edge = patchEdge(p, Math.atan2(dy, dx));
    const reach = Math.max(edge + 6, minHit);
    // Prefer the patch whose outline is closest relative to its size.
    if (d <= reach && d / reach < bestScore) {
      best = i;
      bestScore = d / reach;
    }
  });
  return best;
}

stage.addEventListener('click', (e) => {
  const badge = (e.target as HTMLElement).closest('.badge') as HTMLElement | null;
  if (badge) {
    select(Number(badge.dataset.index));
    return;
  }
  const i = patchAt(e.clientX, e.clientY);
  if (i >= 0) select(i);
});

undoBtn.addEventListener('click', undo);
clearBtn.addEventListener('click', clear);
applyBtn.addEventListener('click', apply);

compareBtn.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  try {
    compareBtn.setPointerCapture(e.pointerId);
  } catch {
    // ignore
  }
  startCompare();
});
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture', 'pointerleave']) {
  compareBtn.addEventListener(ev, stopCompare);
}
compareBtn.addEventListener('contextmenu', (e) => e.preventDefault());
stage.addEventListener('contextmenu', (e) => e.preventDefault());

let spaceHeld = false;
window.addEventListener('keydown', (e) => {
  if (e.altKey) return;
  // On the Results screen the play keys do nothing (Space scrolls normally).
  if (!complete.hidden) return;
  const key = e.key;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && key.toLowerCase() === 'z') {
    e.preventDefault();
    undo();
    return;
  }
  if (e.ctrlKey || e.metaKey) return;
  if (key === 'Backspace') {
    e.preventDefault();
    undo();
    return;
  }
  if (key === ' ') {
    if (isComplete(game) && (e.target as HTMLElement).tagName === 'BUTTON') return;
    e.preventDefault();
    if (!spaceHeld) {
      spaceHeld = true;
      startCompare();
    }
    return;
  }
  if (e.repeat) return;
  if (key === 'Enter') {
    if (isComplete(game) && (e.target as HTMLElement).tagName === 'BUTTON') return;
    e.preventDefault();
    apply();
    return;
  }
  if (/^[1-8]$/.test(key)) {
    select(Number(key) - 1);
    return;
  }
  const k = key.toLowerCase();
  const ti = TUBE_KEYS.indexOf(k);
  if (ti >= 0 && ti < game.painting.pigments.length) {
    dab(game.painting.pigments[ti]);
    return;
  }
  if (k === 'a') dab('white');
  else if (k === 's') dab('black');
  else if (k === 'c') clear();
});
window.addEventListener('keyup', (e) => {
  if (e.key === ' ') {
    spaceHeld = false;
    stopCompare();
  }
});
window.addEventListener('blur', () => {
  spaceHeld = false;
  stopCompare();
});

// ------------------------------------------------------------------ start
let initialPaintDone = false;
placeBadges();
buildTubes();
updateAll();
initialPaintDone = true;
document.body.dataset.ready = '1';
