/**
 * Results screen (M4): score, rank, before/after slider, per-patch breakdown
 * with the recipe reveal, share text, and stats for dailies.
 */
import type { GameState } from '../game';
import { dailyScore } from '../game';
import { getPigment } from '../mix';
import { renderPainting } from '../render';
import { THEME_NAMES, localDateString } from '../daily';
import { rankFor, visibilityOf } from '../scoring';
import { copyText, shareText } from '../share';
import { averageScore, currentStreak, histogramBucket, type CompletedDaily, type Meta } from '../meta';

export interface ResultsOptions {
  isPractice: boolean;
  date: string;
  /** Meta after recording (dailies); null for practice. */
  meta: Meta | null;
  onPracticeAgain?: () => void;
  onPlayPractice?: () => void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function swatch(hex: string, label: string): HTMLElement {
  const s = el('span', 'mini-swatch');
  s.style.background = hex;
  s.title = label;
  return s;
}

function recipeText(recipe: Record<string, number>): string {
  return Object.entries(recipe)
    .map(([id, n]) => n + ' ' + getPigment(id).name)
    .join(' + ');
}

/** Builds the before/after slider. Returns the root element. */
export function buildSlider(game: GameState): HTMLElement {
  const p = game.painting;
  const wrap = el('div', 'ba');
  const canvas = el('canvas', 'ba-canvas');
  canvas.width = p.width;
  canvas.height = p.height;
  const ctx = canvas.getContext('2d')!;
  const before = renderPainting(p);
  const after = renderPainting(p, { fills: game.applied.map((a) => (a ? a.hex : null)) });
  const handle = el('div', 'ba-handle');
  handle.setAttribute('role', 'slider');
  handle.setAttribute('aria-label', 'Before and after');
  handle.setAttribute('aria-valuemin', '0');
  handle.setAttribute('aria-valuemax', '100');
  handle.tabIndex = 0;
  const tagL = el('span', 'ba-tag ba-tag-left', 'Before');
  const tagR = el('span', 'ba-tag ba-tag-right', 'After');
  wrap.append(canvas, handle, tagL, tagR);

  const afterImage = new ImageData(after as Uint8ClampedArray<ArrayBuffer>, p.width, p.height);
  const beforeImage = new ImageData(before as Uint8ClampedArray<ArrayBuffer>, p.width, p.height);
  let pos = 50; // percent from the left; left of the divider is "before"
  const draw = () => {
    ctx.putImageData(afterImage, 0, 0);
    const x = Math.round((pos / 100) * p.width);
    if (x > 0) {
      ctx.putImageData(beforeImage, 0, 0, 0, 0, x, p.height);
    }
    ctx.fillStyle = '#fffdf8';
    ctx.fillRect(Math.max(0, x - 2), 0, 4, p.height);
    handle.style.left = pos + '%';
    handle.setAttribute('aria-valuenow', String(Math.round(pos)));
    wrap.dataset.pos = String(Math.round(pos));
  };
  const setFromClientX = (clientX: number) => {
    const r = canvas.getBoundingClientRect();
    if (r.width <= 0) return;
    pos = Math.min(100, Math.max(0, ((clientX - r.left) / r.width) * 100));
    draw();
  };
  let activePointer: number | null = null;
  wrap.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (activePointer !== null) return; // ignore extra fingers
    e.preventDefault();
    activePointer = e.pointerId;
    try {
      wrap.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    handle.focus({ preventScroll: true });
    setFromClientX(e.clientX);
  });
  wrap.addEventListener('pointermove', (e) => {
    if (activePointer === e.pointerId) setFromClientX(e.clientX);
  });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    wrap.addEventListener(ev, (e) => {
      if (activePointer === (e as PointerEvent).pointerId) activePointer = null;
    });
  }
  wrap.addEventListener('contextmenu', (e) => e.preventDefault());
  handle.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') pos = Math.max(0, pos - 5);
    else if (e.key === 'ArrowRight') pos = Math.min(100, pos + 5);
    else if (e.key === 'Home') pos = 0;
    else if (e.key === 'End') pos = 100;
    else return;
    e.preventDefault();
    e.stopPropagation();
    draw();
  });
  draw();
  return wrap;
}

export function renderResults(root: HTMLElement, game: GameState, opts: ResultsOptions): void {
  root.replaceChildren();
  root.className = 'complete results';
  const score = dailyScore(game) ?? 0;
  const patchScores = game.applied.map((a) => a!.result.score);

  const head = el('div', 'results-head');
  head.append(el('h2', undefined, opts.isPractice ? 'Practice results' : 'Results · ' + opts.date));
  head.append(el('p', 'results-theme', THEME_NAMES[game.painting.theme]));
  head.append(el('div', 'results-score complete-score', score.toFixed(1) + '%'));
  head.append(el('div', 'results-rank', rankFor(score)));
  root.append(head);

  root.append(buildSlider(game));
  root.append(el('p', 'ba-help', 'Drag the slider, or focus it and use ←/→, to compare before and after.'));

  const table = el('table', 'breakdown');
  const hr = el('tr');
  for (const h of ['Patch', 'Your mix', 'Target', 'Score', 'Rating', 'Recipe']) hr.append(el('th', undefined, h));
  table.append(hr);
  game.applied.forEach((a, i) => {
    const patch = game.painting.patches[i];
    const tr = el('tr', 'complete-row');
    const mine = el('td');
    mine.append(swatch(a!.hex, 'Your mix'));
    const target = el('td');
    target.append(swatch(patch.target.hex, 'Target'));
    const bonus = a!.result.bonus > 0 ? ' (+' + a!.result.bonus + ')' : '';
    const recipe = el('td', 'recipe');
    const targetRecipe: Record<string, number> = {};
    for (const d of patch.target.recipe) targetRecipe[d.pigment] = d.count;
    recipe.append(el('div', undefined, recipeText(targetRecipe)));
    const used = Object.values(a!.mix).reduce((s, n) => s + n, 0);
    recipe.append(el('div', 'recipe-used', 'You used ' + used + ' dab' + (used === 1 ? '' : 's') + ': ' + recipeText(a!.mix)));
    tr.append(
      el('td', undefined, String(i + 1)),
      mine,
      target,
      el('td', 'patch-score', a!.result.score.toFixed(1) + '%' + bonus),
      el('td', undefined, a!.result.visibility ?? visibilityOf(a!.result.deltaE)),
      recipe,
    );
    table.append(tr);
  });
  const bd = el('div', 'breakdown-wrap');
  bd.append(el('h3', undefined, 'Patches and recipes'), table);
  root.append(bd);

  // Share
  const nudgesUsed = opts.isPractice ? 0 : (opts.meta?.dailies[opts.date]?.nudges ?? 0);
  const text = shareText({ date: opts.isPractice ? undefined : opts.date, score, patchScores, nudgesUsed });
  const share = el('div', 'share');
  const shareBtn = el('button', 'btn btn-primary', 'Share');
  shareBtn.type = 'button';
  shareBtn.id = 'share';
  const pre = el('pre', 'share-text', text);
  pre.id = 'share-text';
  const status = el('span', 'share-status');
  status.setAttribute('role', 'status');
  shareBtn.addEventListener('click', async () => {
    const ok = await copyText(text);
    status.textContent = ok ? 'Copied!' : 'Copy failed. Select the text below to copy it.';
    if (!ok) {
      const range = document.createRange();
      range.selectNodeContents(pre);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
  });
  share.append(shareBtn, status, pre);
  root.append(share);

  if (!opts.isPractice && opts.meta) {
    const st = opts.meta.stats;
    const box = el('div', 'stats');
    box.append(el('h3', undefined, 'Your stats'));
    const grid = el('div', 'stats-grid');
    const item = (label: string, value: string) => {
      const d = el('div', 'stat');
      d.append(el('div', 'stat-value', value), el('div', 'stat-label', label));
      return d;
    };
    grid.append(
      item('Played', String(st.gamesPlayed)),
      item('Streak', String(currentStreak(st, streakReferenceDate(opts.date)))),
      item('Best streak', String(st.bestStreak)),
      item('Average', averageScore(st).toFixed(1) + '%'),
    );
    box.append(grid);
    const hist = el('div', 'histogram');
    hist.setAttribute('aria-label', 'Score histogram');
    const max = Math.max(1, ...st.histogram);
    st.histogram.forEach((n, i) => {
      const col = el('div', 'hist-col');
      const bar = el('div', 'hist-bar');
      bar.style.height = Math.round((n / max) * 48) + 2 + 'px';
      if (histogramBucket(score) === i) bar.classList.add('today');
      col.append(el('span', 'hist-n', n > 0 ? String(n) : ''), bar, el('span', 'hist-label', String(i * 10)));
      hist.append(col);
    });
    box.append(hist);
    root.append(box);
    root.append(el('p', 'results-note', lockedNote(opts.date)));
  }

  const buttons = el('div', 'results-actions');
  if (opts.isPractice && opts.onPracticeAgain) {
    const again = el('button', 'btn btn-primary', 'New practice painting');
    again.type = 'button';
    again.id = 'practice-again';
    again.addEventListener('click', opts.onPracticeAgain);
    buttons.append(again);
  } else if (opts.onPlayPractice) {
    const pr = el('button', 'btn', 'Practice');
    pr.type = 'button';
    pr.id = 'go-practice';
    pr.addEventListener('click', opts.onPlayPractice);
    buttons.append(pr);
  }
  root.append(buttons);
}

/** "Today" for the streak: the real local date, or a later ?date used for testing. */
function streakReferenceDate(date: string): string {
  const today = localDateString();
  return date > today ? date : today;
}

function lockedNote(date: string): string {
  return date === localDateString()
    ? 'Today’s painting is locked. Come back tomorrow for a new one.'
    : 'This daily (' + date + ') is locked.';
}

function statsBlock(meta: Meta, date: string, score: number | null): HTMLElement {
  const st = meta.stats;
  const box = el('div', 'stats');
  box.append(el('h3', undefined, 'Your stats'));
  const grid = el('div', 'stats-grid');
  const item = (label: string, value: string) => {
    const d = el('div', 'stat');
    d.append(el('div', 'stat-value', value), el('div', 'stat-label', label));
    return d;
  };
  grid.append(
    item('Played', String(st.gamesPlayed)),
    item('Streak', String(currentStreak(st, streakReferenceDate(date)))),
    item('Best streak', String(st.bestStreak)),
    item('Average', averageScore(st).toFixed(1) + '%'),
  );
  box.append(grid);
  const hist = el('div', 'histogram');
  hist.setAttribute('aria-label', 'Score histogram');
  const max = Math.max(1, ...st.histogram);
  st.histogram.forEach((n, i) => {
    const col = el('div', 'hist-col');
    const bar = el('div', 'hist-bar');
    bar.style.height = Math.round((n / max) * 48) + 2 + 'px';
    if (score !== null && histogramBucket(score) === i) bar.classList.add('today');
    col.append(el('span', 'hist-n', n > 0 ? String(n) : ''), bar, el('span', 'hist-label', String(i * 10)));
    hist.append(col);
  });
  box.append(hist);
  return box;
}

/**
 * Locked Results for a completed daily whose applied patches can't be restored
 * (day save missing and no stored patches). Shows the recorded score, rank,
 * per-patch scores, share text and stats, without the slider or mix swatches.
 */
export function renderLockedSummary(root: HTMLElement, date: string, meta: Meta, onPlayPractice: () => void): void {
  root.replaceChildren();
  root.className = 'complete results results-locked';
  const rec: CompletedDaily | undefined = meta.dailies[date];
  const score = rec ? rec.score : 0;
  const head = el('div', 'results-head');
  head.append(el('h2', undefined, 'Results · ' + date));
  head.append(el('div', 'results-score complete-score', score.toFixed(1) + '%'));
  head.append(el('div', 'results-rank', rankFor(score)));
  root.append(head);
  if (rec) {
    const table = el('table', 'breakdown');
    const hr = el('tr');
    for (const h of ['Patch', 'Score']) hr.append(el('th', undefined, h));
    table.append(hr);
    rec.patchScores.forEach((s, i) => {
      const tr = el('tr', 'complete-row');
      tr.append(el('td', undefined, String(i + 1)), el('td', 'patch-score', s.toFixed(1) + '%'));
      table.append(tr);
    });
    root.append(table);
    const text = shareText({ date, score, patchScores: rec.patchScores, nudgesUsed: rec.nudges });
    const share = el('div', 'share');
    const shareBtn = el('button', 'btn btn-primary', 'Share');
    shareBtn.type = 'button';
    shareBtn.id = 'share';
    const status = el('span', 'share-status');
    status.setAttribute('role', 'status');
    shareBtn.addEventListener('click', async () => {
      const ok = await copyText(text);
      status.textContent = ok ? 'Copied!' : 'Copy failed. Select the text below to copy it.';
      if (!ok) {
        const range = document.createRange();
        range.selectNodeContents(pre);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      }
    });
    const pre = el('pre', 'share-text', text);
    pre.id = 'share-text';
    share.append(shareBtn, status, pre);
    root.append(share);
  }
  root.append(statsBlock(meta, date, rec ? score : null));
  root.append(el('p', 'results-note', lockedNote(date) + ' The patch details from this play are no longer stored.'));
  const pr = el('button', 'btn', 'Practice');
  pr.type = 'button';
  pr.id = 'go-practice';
  pr.addEventListener('click', onPlayPractice);
  const buttons = el('div', 'results-actions');
  buttons.append(pr);
  root.append(buttons);
}
