/**
 * Playable game: select a patch, mix dabs on the palette, undo, clear,
 * compare, nudge, apply, see the score; then the results. Mouse, keyboard
 * and touch. Synthesized SFX and small animations (skipped with reduced motion).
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
import { canNudge, mixLab, nudgesLeft, useNudge } from '../game';
import { NUDGES_PER_DAY } from '../nudge';
import {
  getSettings, setLabReadout, setMuted, setVolume, sfxBell, sfxChime, sfxDab, sfxKnife, sfxPad, sfxWhoosh,
  toggleMute, unlockAudio,
} from '../audio';
import { glyphSvg, inkOn, tubeSvg } from './tubes';

const motionQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const reducedMotion = (): boolean => !!motionQuery?.matches;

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
const titleBox = el('div', 'title-box');
titleBox.append(title, subtitle);
const tools = el('div', 'top-tools');
const muteBtn = el('button', 'btn icon-btn');
muteBtn.type = 'button';
muteBtn.id = 'mute-btn';
const gearBtn = el('button', 'btn icon-btn', '⚙');
gearBtn.type = 'button';
gearBtn.id = 'settings-btn';
gearBtn.setAttribute('aria-label', 'Settings');
gearBtn.title = 'Settings (Esc)';
tools.append(muteBtn, gearBtn);
header.append(titleBox, tools);
if (isPractice) {
  const restart = el('button', 'btn practice-restart', 'New practice painting');
  restart.type = 'button';
  restart.id = 'practice-restart';
  restart.addEventListener('click', newPractice);
  tools.prepend(restart);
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
mixSwatch.setAttribute('role', 'img');
mixSwatch.setAttribute('aria-label', 'Mixed paint');
const mixInfo = el('div', 'mix-info');
const knife = el('span', 'knife');
knife.setAttribute('aria-hidden', 'true');
const swatchWrap = el('div', 'swatch-wrap');
swatchWrap.append(mixSwatch, knife);
palette.append(swatchWrap, mixInfo);
const nudgeRow = el('div', 'nudge-row');
const nudgeBtn = el('button', 'btn nudge-btn');
nudgeBtn.type = 'button';
nudgeBtn.id = 'nudge';
const nudgeText = el('p', 'nudge-text');
nudgeText.setAttribute('role', 'status');
nudgeText.setAttribute('aria-live', 'polite');
nudgeRow.append(nudgeBtn, nudgeText);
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
right.append(palette, tubes, nudgeRow, actions);
layout.append(left, right);

const complete = el('section', 'complete');
complete.hidden = true;

const hint = el('p', 'keys-hint', 'Keys: 1–5 patch · Q W E R T Y tubes · A white · S black · Ctrl+Z undo · C clear · hold Space compare · N nudge · Enter apply · M mute · Esc settings');
const toast = el('div', 'toast');
toast.setAttribute('role', 'status');
toast.setAttribute('aria-live', 'polite');

// Settings dialog (Esc or the gear).
const dialog = el('dialog', 'settings');
dialog.id = 'settings';
dialog.setAttribute('aria-labelledby', 'settings-title');
{
  const h = el('h2', undefined, 'Settings');
  h.id = 'settings-title';
  const muteLabel = el('label', 'setting');
  const muteBox = el('input');
  muteBox.type = 'checkbox';
  muteBox.id = 'set-mute';
  muteLabel.append(muteBox, document.createTextNode(' Mute all sound (M)'));
  const volLabel = el('label', 'setting setting-col');
  volLabel.append(document.createTextNode('Volume'));
  const vol = el('input');
  vol.type = 'range';
  vol.min = '0';
  vol.max = '100';
  vol.step = '5';
  vol.id = 'set-volume';
  volLabel.append(vol);
  const labLabel = el('label', 'setting');
  const labBox = el('input');
  labBox.type = 'checkbox';
  labBox.id = 'set-lab';
  labLabel.append(labBox, document.createTextNode(' Show the numeric color difference (ΔL*, Δa*, Δb*, ΔE) after Apply'));
  const note = el('p', 'cv-note', 'Color-vision note: this game is about color. If some colors are hard to tell apart, Nudges describe the direction in words, every tube has a glyph as well as a name, and the numeric readout above shows exactly how far off a patch was.');
  const close = el('button', 'btn btn-primary', 'Close');
  close.type = 'button';
  close.id = 'settings-close';
  dialog.append(h, muteLabel, volLabel, labLabel, note, close);
  const sync = () => {
    const s = getSettings();
    muteBox.checked = s.muted;
    vol.value = String(Math.round(s.volume * 100));
    labBox.checked = s.labReadout;
  };
  muteBox.addEventListener('change', () => {
    setMuted(muteBox.checked);
    updateMuteBtn();
  });
  vol.addEventListener('input', () => setVolume(Number(vol.value) / 100));
  labBox.addEventListener('change', () => {
    setLabReadout(labBox.checked);
    updateResult();
    if (!complete.hidden) {
      resultsShown = false;
      updateComplete();
    }
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
  (dialog as HTMLDialogElement & { sync?: () => void }).sync = sync;
}
function openSettings(): void {
  (dialog as HTMLDialogElement & { sync?: () => void }).sync?.();
  if (!dialog.open) dialog.showModal();
}
gearBtn.addEventListener('click', openSettings);
muteBtn.addEventListener('click', () => {
  toggleMute();
  updateMuteBtn();
});
function updateMuteBtn(): void {
  const m = getSettings().muted;
  muteBtn.textContent = m ? '🔇' : '🔊';
  muteBtn.setAttribute('aria-label', 'Mute sound');
  muteBtn.setAttribute('aria-pressed', String(m));
  muteBtn.title = (m ? 'Unmute' : 'Mute') + ' (M)';
}

app.append(header, layout, complete, hint, toast, dialog);

// ------------------------------------------------------------------ rendering
let base: Uint8ClampedArray | null = null;
let comparing = false;

function fills(): (string | null)[] {
  return game.applied.map((a) => (a ? a.hex : null));
}

function redraw(): void {
  cancelWipe();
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
    const hex = srgbToHex(mixSrgb([{ pigment: id, count: 1 }]));
    const name = el('span', 'tube-name', p.name);
    const k = el('span', 'tube-key', key);
    b.append(tubeSvg(id, hex), name, k);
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
    const hex = srgbToHex(mixSrgb([{ pigment: id, count: 1 }]));
    dot.style.background = hex;
    dot.append(glyphSvg(id, inkOn(hex)));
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
  const left = nudgesLeft(game);
  nudgeBtn.textContent = 'Nudge · ' + left + '/' + NUDGES_PER_DAY;
  nudgeBtn.disabled = done || !canNudge(game) || nudgeText.classList.contains('shown');
  nudgeBtn.title = left === 0 ? 'No nudges left today' : 'A hint in words about which way your mix is off (N)';
  nudgeRow.hidden = done;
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
    if (getSettings().labReadout) result.append(el('div', 'lab-readout', labReadout(a.mix, p.target.lab, a.result.deltaE)));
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
    nudges: game.nudgesUsed,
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
    labReadout: getSettings().labReadout,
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
    clearNudge();
    sfxDab();
    sfxKnife();
    updateAll();
    splat(id);
  } else {
    flash(mixInfo, 'Palette full (12 dabs)');
  }
}

function undo(): void {
  if (!canEdit()) return;
  disarm();
  if (undoDab(game)) {
    clearNudge();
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
  clearNudge();
  updateAll();
}

function select(i: number): void {
  if (!selectPatch(game, i)) return;
  if (i !== lastSelected) clearNudge();
  lastSelected = i;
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
    clearNudge();
    const before = base;
    // Start the next patch from an empty palette.
    clearDabs(game);
    saveGame(game, storageKey);
    const r = out.applied.result;
    sfxWhoosh();
    sfxChime(r.score);
    if (r.visibility === 'Invisible') sfxBell();
    const finished = isComplete(game);
    if (finished) {
      sfxPad();
    }
    if (finished && !reducedMotion() && before) {
      // Let the fill-in wipe play on the painting before the results replace it.
      updatePalette();
      updateResult();
      updateHeader();
      const after = renderPainting(painting, { fills: fills() });
      wipe(out.index, before, after, () => updateAll());
    } else {
      updateAll();
      if (before && !reducedMotion()) wipe(out.index, before, base!, () => drawSelection());
    }
    if (r.visibility === 'Invisible' && !reducedMotion()) sparkle(out.index);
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

// ------------------------------------------------------------------ nudges
let lastSelected = game.selected;

function clearNudge(): void {
  nudgeText.textContent = '';
  nudgeText.classList.remove('shown');
}

function nudge(): void {
  if (!canEdit()) return;
  // The hint for this exact mix is already showing; don't spend another nudge.
  if (nudgeText.classList.contains('shown')) return;
  const n = useNudge(game);
  if (!n) {
    if (nudgesLeft(game) === 0) flash(mixInfo, 'No nudges left today');
    return;
  }
  saveGame(game, storageKey);
  nudgeText.textContent = '💡 ' + n.text;
  nudgeText.classList.add('shown');
  nudgeText.dataset.axis = n.axis;
  updatePalette();
}
nudgeBtn.addEventListener('click', nudge);

function labReadout(mix: Record<string, number>, target: Lab, deltaE: number): string {
  const m = mixLab(mix);
  const f = (v: number) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1);
  return 'ΔL* ' + f(m.L - target.L) + ' · Δa* ' + f(m.a - target.a) + ' · Δb* ' + f(m.b - target.b) + ' · ΔE00 ' + deltaE.toFixed(2);
}

// ------------------------------------------------------------------ juice
let wipeFrame = 0;
function cancelWipe(): void {
  if (wipeFrame) cancelAnimationFrame(wipeFrame);
  wipeFrame = 0;
  delete stage.dataset.wiping;
}

/** 600 ms brush wipe revealing the newly painted patch, left to right with a ragged edge. */
function wipe(index: number, before: Uint8ClampedArray, after: Uint8ClampedArray, done: () => void): void {
  cancelWipe();
  const p = painting.patches[index];
  const x0 = Math.max(0, p.x - p.radius - 2);
  const x1 = Math.min(painting.width, p.x + p.radius + 2);
  const y0 = Math.max(0, p.y - p.radius - 2);
  const y1 = Math.min(painting.height, p.y + p.radius + 2);
  const w = painting.width;
  const beforeImg = new ImageData(before as Uint8ClampedArray<ArrayBuffer>, w, painting.height);
  const afterImg = new ImageData(after as Uint8ClampedArray<ArrayBuffer>, w, painting.height);
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / 600);
    const ease = 1 - (1 - t) * (1 - t);
    ctx.putImageData(beforeImg, 0, 0, x0, y0, x1 - x0, y1 - y0);
    const span = x1 - x0 + 16;
    for (let y = y0; y < y1; y++) {
      const jag = Math.sin(y * 0.9) * 4 + Math.sin(y * 0.37) * 3;
      const cut = Math.round(x0 - 8 + span * ease + jag);
      if (cut > x0) ctx.putImageData(afterImg, 0, 0, x0, y, Math.min(cut, x1) - x0, 1);
    }
    if (t < 1) wipeFrame = requestAnimationFrame(step);
    else {
      wipeFrame = 0;
      delete stage.dataset.wiping;
      ctx.putImageData(afterImg, 0, 0, x0, y0, x1 - x0, y1 - y0);
      done();
    }
  };
  stage.dataset.wiping = '1';
  // Put the bare patch back right away, so the filled patch never flashes before the wipe.
  ctx.putImageData(beforeImg, 0, 0, x0, y0, x1 - x0, y1 - y0);
  wipeFrame = requestAnimationFrame(step);
}

/** Soft sparkle over an Invisible patch. */
function sparkle(index: number): void {
  const p = painting.patches[index];
  const box = el('div', 'sparkle');
  box.style.left = (p.x / painting.width) * 100 + '%';
  box.style.top = (p.y / painting.height) * 100 + '%';
  for (let k = 0; k < 8; k++) {
    const s = el('span');
    const a = (k / 8) * Math.PI * 2;
    s.style.setProperty('--dx', Math.cos(a) * (28 + (k % 3) * 8) + 'px');
    s.style.setProperty('--dy', Math.sin(a) * (28 + (k % 3) * 8) + 'px');
    s.style.animationDelay = k * 40 + 'ms';
    box.append(s);
  }
  stage.append(box);
  window.setTimeout(() => box.remove(), 1400);
}

/** Dab splat on the palette swatch plus the 300 ms knife swirl. */
function splat(id: string): void {
  if (reducedMotion()) return;
  const drop = el('span', 'splat');
  drop.style.background = srgbToHex(mixSrgb([{ pigment: id, count: 1 }]));
  swatchWrap.append(drop);
  window.setTimeout(() => drop.remove(), 450);
  swatchWrap.classList.remove('stir');
  void swatchWrap.offsetWidth;
  swatchWrap.classList.add('stir');
}

function showToast(text: string): void {
  toast.textContent = text;
  toast.classList.add('shown');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('shown'), 1400);
}
let toastTimer = 0;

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
  const target = e.target as HTMLElement;
  const typing = target.tagName === 'INPUT' && !['checkbox', 'range'].includes((target as HTMLInputElement).type);
  if (!e.ctrlKey && !e.metaKey && !e.repeat && !typing) {
    if (e.key === 'Escape') {
      if (!dialog.open) {
        e.preventDefault();
        openSettings();
      }
      return;
    }
    if (e.key.toLowerCase() === 'm') {
      e.preventDefault();
      const m = toggleMute();
      updateMuteBtn();
      (dialog as HTMLDialogElement & { sync?: () => void }).sync?.();
      if (!dialog.open) showToast(m ? 'Sound muted' : 'Sound on');
      return;
    }
  }
  if (dialog.open) return;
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
  if (k === 'n') {
    nudge();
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

// Audio may start only after the first user gesture.
for (const ev of ['pointerdown', 'keydown', 'touchend'] as const) window.addEventListener(ev, unlockAudio, { capture: true });

// ------------------------------------------------------------------ start
let initialPaintDone = false;
updateMuteBtn();
placeBadges();
buildTubes();
updateAll();
initialPaintDone = true;
document.body.dataset.ready = '1';
