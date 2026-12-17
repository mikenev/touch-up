/**
 * Daily painting generator (design 4.1, 4.3, 4.6, 4.7 and 5).
 *
 * A painting is plain data: horizon bands, soft filler shapes, one anchor
 * shape per patch, the patches and a texture seed. render.ts turns it into
 * pixels. Every color in the painting is a real Kubelka-Munk mix of the
 * day's pigments, and each patch sits inside an anchor shape painted with
 * exactly the patch's target mix, so the paint around a patch is the target.
 */
import { linearRgbToLab, ciede2000, type Lab } from './color';
import { mixLinear, mixSrgb, totalDabs, type Dab } from './mix';
import { srgbToHex } from './color';
import { CHROMATIC, chooseDayPigments, categoryOf, sortPigmentIds, type PigmentCategory } from './pigments';
import { Rng } from './rng';
import { THEME_IDS, isValidDateString, themeForDate, type ThemeId } from './daily';
import { boxesOverlap, clipBox, shapeBounds, shapeDistance, type Box, type ShapeGeom, type ShapeKind } from './shapes';

export const PAINTING_WIDTH = 600;
export const PAINTING_HEIGHT = 400;
export const DAILY_PATCHES = 5;
export const MIN_PATCH_RADIUS = 20; // 40 px across
export const MAX_PATCH_RADIUS = 35; // 70 px across
/** Untextured ring of exact target color around each patch, in px beyond the patch radius. */
export const CLEAR_MARGIN = 14;
export const MIN_RECIPE_DABS = 2;
export const MAX_RECIPE_DABS = 9;
/** Targets are kept in this L* range so none is too dark or too pale to play. */
export const TARGET_L_MIN = 25;
export const TARGET_L_MAX = 93;
/** Patch targets in one painting differ from each other by at least this CIEDE2000. */
export const MIN_TARGET_SEPARATION = 10;
export const GENERATOR_VERSION = 1;

export interface Fill {
  hex: string;
  recipe: Dab[];
}

export interface Target {
  /** The stored solution, in pool order. Its mix is exactly the target. */
  recipe: Dab[];
  /** Total dabs in the recipe (used by the efficiency bonus). */
  dabs: number;
  /** Display color of the target, i.e. of the paint around the patch. */
  hex: string;
  /** CIELAB of the exact (unquantized) mix; scoring compares against this. */
  lab: Lab;
}

export type Tier = 1 | 2 | 3;

export interface Patch {
  /** 1-based patch number. */
  index: number;
  tier: Tier;
  x: number;
  y: number;
  /** Maximum extent of the patch outline from its center, px. */
  radius: number;
  /** 64 outline radii as fractions of radius, evenly spaced from angle 0. */
  profile: number[];
  /** Crack polylines inside the patch, as flat [dx, dy, dx, dy, ...] offsets from the center. */
  cracks: number[][];
  target: Target;
}

export interface Band {
  y: number;
  amp: number;
  freq: number;
  phase: number;
  fill: Fill;
}

export interface Shape {
  geom: ShapeGeom;
  fill: Fill;
  /** Edge softness in px. */
  feather: number;
  /** Set on a patch's anchor shape. */
  anchorFor?: number;
}

export interface TextureSpec {
  seed: number;
  angle: number;
  /** Maximum relative change of linear luminance. */
  amp: number;
}

export interface Painting {
  version: number;
  seed: string;
  mode: 'daily' | 'practice';
  date?: string;
  theme: ThemeId;
  width: number;
  height: number;
  /** The day's 6 pigments, in pool order. White and Black are always available too. */
  pigments: string[];
  bands: Band[];
  shapes: Shape[];
  patches: Patch[];
  texture: TextureSpec;
}

export interface GenerateOptions {
  seed: string;
  mode: 'daily' | 'practice';
  date?: string;
  theme?: ThemeId;
  patchCount?: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** The daily painting for a local date (YYYY-MM-DD). */
export function generateDaily(date: string): Painting {
  if (!isValidDateString(date)) throw new Error('Invalid date: ' + date);
  return generatePainting({ seed: 'daily:' + date, mode: 'daily', date, theme: themeForDate(date), patchCount: DAILY_PATCHES });
}

/** A practice painting from any seed (use practiceSeed() for a random one). */
export function generatePractice(seed: string, patchCount = DAILY_PATCHES): Painting {
  return generatePainting({ seed: 'practice:' + seed, mode: 'practice', patchCount });
}

/** Difficulty tier of patch i (0-based) out of n: 2 pigments, 3 pigments, then 3-4 with White or Black. */
export function tierFor(i: number, n: number): Tier {
  if (n < 3) return i === 0 ? 1 : 2;
  if (i === n - 1) return 3;
  return (i + 1) / n <= 0.4 ? 1 : 2;
}

function gcd(a: number, b: number): number {
  while (b) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

function canonical(counts: Map<string, number>): Dab[] {
  return sortPigmentIds([...counts.keys()]).map((pigment) => ({ pigment, count: counts.get(pigment)! }));
}

/**
 * Rounds to 6 decimals. Math.pow and Math.cbrt can differ in the last bit
 * between JavaScript engines; rounding the stored Lab (and making every
 * generator decision on the rounded value) keeps the painting data identical
 * across browsers.
 */
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

export function mixTarget(recipe: Dab[]): Target {
  const lab = linearRgbToLab(mixLinear(recipe));
  return {
    recipe,
    dabs: totalDabs(recipe),
    hex: srgbToHex(mixSrgb(recipe)),
    lab: { L: r6(lab.L), a: r6(lab.a), b: r6(lab.b) },
  };
}

/** One candidate patch recipe for a tier (may be rejected by the caller). */
function candidateRecipe(rng: Rng, day: readonly string[], tier: Tier): Dab[] {
  let nPig: number;
  let neutral: 'white' | 'black' | null = null;
  if (tier === 1) nPig = 2;
  else if (tier === 2) nPig = 3;
  else {
    nPig = rng.chance(0.5) ? 3 : 4;
    neutral = rng.chance(0.6) ? 'white' : 'black';
  }
  const chrom = rng.shuffle(day).slice(0, neutral ? nPig - 1 : nPig);
  // Black is strong: at most 1 dab of it, in a mix of at least 5 dabs.
  const minTotal = neutral === 'black' ? Math.max(nPig, 5) : Math.max(nPig, MIN_RECIPE_DABS);
  const total = rng.int(minTotal, MAX_RECIPE_DABS);
  const counts = new Map<string, number>();
  for (const id of chrom) counts.set(id, 1);
  if (neutral) counts.set(neutral, 1);
  const growable = neutral === 'black' ? chrom : [...chrom, ...(neutral ? [neutral] : [])];
  for (let left = total - nPig; left > 0; left--) {
    const id = rng.pick(growable);
    counts.set(id, counts.get(id)! + 1);
  }
  return canonical(counts);
}

function recipeAcceptable(recipe: Dab[], target: Target, others: Target[], separation: number): boolean {
  // A recipe whose counts share a factor (2:2) mixes the same as a smaller one (1:1).
  if (recipe.map((d) => d.count).reduce(gcd) !== 1) return false;
  if (target.lab.L < TARGET_L_MIN || target.lab.L > TARGET_L_MAX) return false;
  for (const o of others) if (ciede2000(o.lab, target.lab) < separation) return false;
  return true;
}

function makeTargets(rng: Rng, day: readonly string[], n: number): Target[] {
  const out: Target[] = [];
  for (let i = 0; i < n; i++) {
    const tier = tierFor(i, n);
    let found: Target | null = null;
    for (let attempt = 0; attempt < 2000 && !found; attempt++) {
      const separation = attempt < 1000 ? MIN_TARGET_SEPARATION : MIN_TARGET_SEPARATION / 2;
      const recipe = candidateRecipe(rng, day, tier);
      const t = mixTarget(recipe);
      if (recipeAcceptable(recipe, t, out, separation)) found = t;
    }
    if (!found) throw new Error('Could not find a recipe for patch ' + (i + 1));
    out.push(found);
  }
  return out;
}

// ---------------------------------------------------------------- themes

type Cat = PigmentCategory | 'any';
interface PaletteSpec {
  cats: Cat[];
  white?: [number, number];
  black?: [number, number];
}
type Range = [number, number];
interface BandSpec {
  y: Range;
  amp: Range;
  pal: PaletteSpec;
}
interface FillerSpec {
  kind: ShapeKind;
  x: Range;
  y: Range;
  w: Range;
  h: Range;
  pal: PaletteSpec;
}
interface ThemeSpec {
  bands: BandSpec[];
  fillers: FillerSpec[];
  anchors: ShapeKind[];
}

const THEMES: Record<ThemeId, ThemeSpec> = {
  coast: {
    bands: [
      { y: [-1, -1], amp: [0, 0], pal: { cats: ['blue'], white: [3, 6] } },
      { y: [70, 110], amp: [2, 6], pal: { cats: ['blue', 'yellow'], white: [3, 5] } },
      { y: [165, 205], amp: [1, 4], pal: { cats: ['blue', 'green'], white: [0, 1] } },
      { y: [290, 330], amp: [4, 10], pal: { cats: ['earth', 'yellow'], white: [1, 3] } },
    ],
    fillers: [
      { kind: 'ellipse', x: [60, 540], y: [30, 110], w: [22, 40], h: [22, 40], pal: { cats: ['yellow', 'warm'], white: [1, 2] } },
      { kind: 'ellipse', x: [40, 560], y: [30, 130], w: [40, 80], h: [12, 22], pal: { cats: ['blue'], white: [4, 7] } },
      { kind: 'blob', x: [40, 560], y: [230, 360], w: [20, 45], h: [20, 45], pal: { cats: ['earth'], black: [0, 1] } },
    ],
    anchors: ['blob', 'ellipse', 'hill'],
  },
  'desert-dusk': {
    bands: [
      { y: [-1, -1], amp: [0, 0], pal: { cats: ['warm', 'violet'], white: [2, 4] } },
      { y: [80, 120], amp: [1, 4], pal: { cats: ['warm', 'yellow'], white: [1, 3] } },
      { y: [200, 240], amp: [6, 14], pal: { cats: ['earth', 'warm'], white: [0, 2] } },
      { y: [300, 340], amp: [6, 14], pal: { cats: ['earth', 'yellow'], white: [1, 2] } },
    ],
    fillers: [
      { kind: 'ellipse', x: [80, 520], y: [60, 150], w: [26, 48], h: [26, 48], pal: { cats: ['warm', 'yellow'], white: [1, 2] } },
      { kind: 'hill', x: [0, 600], y: [420, 460], w: [120, 220], h: [140, 220], pal: { cats: ['earth'], white: [0, 2] } },
      { kind: 'rect', x: [40, 560], y: [200, 260], w: [30, 80], h: [25, 60], pal: { cats: ['earth', 'warm'], black: [0, 1] } },
    ],
    anchors: ['hill', 'ellipse', 'blob'],
  },
  forest: {
    bands: [
      { y: [-1, -1], amp: [0, 0], pal: { cats: ['blue'], white: [3, 5] } },
      { y: [110, 150], amp: [6, 14], pal: { cats: ['blue', 'yellow'], white: [1, 2] } },
      { y: [220, 260], amp: [4, 10], pal: { cats: ['green', 'yellow'] } },
      { y: [310, 340], amp: [3, 8], pal: { cats: ['earth', 'green'] } },
    ],
    fillers: [
      { kind: 'ellipse', x: [30, 570], y: [140, 260], w: [20, 40], h: [35, 70], pal: { cats: ['green', 'blue', 'yellow'] } },
      { kind: 'hill', x: [0, 600], y: [400, 440], w: [140, 260], h: [150, 230], pal: { cats: ['green', 'yellow'], white: [0, 1] } },
      { kind: 'rect', x: [30, 570], y: [250, 330], w: [5, 9], h: [25, 45], pal: { cats: ['earth'], black: [0, 1] } },
    ],
    anchors: ['ellipse', 'blob', 'hill'],
  },
  'city-night': {
    bands: [
      { y: [-1, -1], amp: [0, 0], pal: { cats: ['blue', 'violet'], black: [1, 1], white: [1, 2] } },
      { y: [150, 200], amp: [0, 2], pal: { cats: ['blue', 'violet'], black: [0, 1], white: [1, 2] } },
      { y: [330, 360], amp: [0, 1], pal: { cats: ['earth'], white: [0, 1], black: [0, 1] } },
    ],
    fillers: [
      { kind: 'rect', x: [30, 570], y: [230, 330], w: [25, 50], h: [60, 140], pal: { cats: ['blue', 'earth'], black: [0, 1], white: [0, 1] } },
      { kind: 'ellipse', x: [60, 540], y: [40, 110], w: [20, 32], h: [20, 32], pal: { cats: ['yellow'], white: [3, 5] } },
      { kind: 'rect', x: [30, 570], y: [180, 330], w: [6, 12], h: [6, 12], pal: { cats: ['yellow', 'warm'], white: [1, 2] } },
    ],
    anchors: ['rect', 'rect', 'ellipse'],
  },
  'abstract-blocks': {
    bands: [
      { y: [-1, -1], amp: [0, 0], pal: { cats: ['any'], white: [1, 4] } },
      { y: [110, 150], amp: [0, 0], pal: { cats: ['any', 'any'], white: [0, 2] } },
      { y: [240, 290], amp: [0, 0], pal: { cats: ['any'], white: [0, 3] } },
    ],
    fillers: [
      { kind: 'rect', x: [40, 560], y: [40, 360], w: [30, 110], h: [20, 90], pal: { cats: ['any', 'any'], white: [0, 3] } },
      { kind: 'ellipse', x: [40, 560], y: [40, 360], w: [20, 60], h: [20, 60], pal: { cats: ['any'], white: [0, 2] } },
    ],
    anchors: ['rect', 'ellipse', 'blob'],
  },
};

function paletteFill(rng: Rng, day: readonly string[], spec: PaletteSpec): Fill {
  const counts = new Map<string, number>();
  for (const cat of spec.cats) {
    const options = cat === 'any' ? day : day.filter((id) => categoryOf(id) === cat);
    const id = rng.pick(options.length > 0 ? options : day);
    counts.set(id, (counts.get(id) ?? 0) + rng.int(1, 3));
  }
  if (spec.white) {
    const n = rng.int(spec.white[0], spec.white[1]);
    if (n > 0) counts.set('white', n);
  }
  if (spec.black) {
    const n = rng.int(spec.black[0], spec.black[1]);
    if (n > 0) counts.set('black', n);
  }
  const recipe = canonical(counts);
  return { hex: srgbToHex(mixSrgb(recipe)), recipe };
}

function fillerGeom(rng: Rng, f: FillerSpec): ShapeGeom {
  const cx = r2(rng.range(f.x[0], f.x[1]));
  const cy = r2(rng.range(f.y[0], f.y[1]));
  const w = r2(rng.range(f.w[0], f.w[1]));
  const h = r2(rng.range(f.h[0], f.h[1]));
  switch (f.kind) {
    case 'ellipse':
      return { kind: 'ellipse', cx, cy, rx: w, ry: h };
    case 'hill':
      return { kind: 'hill', cx, cy, rx: w, ry: h };
    case 'rect':
      return { kind: 'rect', cx, cy, hw: w, hh: h, r: r2(Math.min(w, h, rng.range(1, 6))) };
    case 'blob':
      return { kind: 'blob', cx, cy, r: w, harm: blobHarm(rng, 0.18) };
  }
}

function blobHarm(rng: Rng, maxSum: number): number[] {
  const harm: number[] = [];
  for (let i = 0; i < 3; i++) harm.push(r2(rng.range(0, maxSum / 3)), r2(rng.range(0, Math.PI * 2)));
  return harm;
}

// ---------------------------------------------------------------- layout

function patchProfile(rng: Rng): number[] {
  const harm: number[] = [];
  for (let i = 0; i < 4; i++) harm.push(rng.range(0.02, 0.07), rng.range(0, Math.PI * 2));
  const raw: number[] = [];
  for (let k = 0; k < 64; k++) {
    const th = (k / 64) * Math.PI * 2;
    let m = 0.84;
    for (let i = 0; i < harm.length; i += 2) m += harm[i] * Math.sin((i / 2 + 2) * th + harm[i + 1]);
    m += rng.range(-0.035, 0.035); // jagged, flaked edge
    raw.push(m);
  }
  const max = Math.max(...raw);
  return raw.map((m) => r2(Math.max(0.55, m / max)));
}

function patchCracks(rng: Rng, radius: number, profile: number[]): number[][] {
  const cracks: number[][] = [];
  const n = rng.int(4, 7);
  for (let c = 0; c < n; c++) {
    const k = rng.int(0, 63);
    let th = (k / 64) * Math.PI * 2;
    let r = radius * profile[k] - 2;
    const len = rng.int(5, Math.round(radius * 0.5));
    const pts: number[] = [];
    for (let s = 0; s < len && r > 2; s++) {
      pts.push(Math.round(Math.cos(th) * r), Math.round(Math.sin(th) * r));
      r -= 1;
      th += rng.range(-0.06, 0.06);
    }
    cracks.push(pts);
  }
  return cracks;
}

/** True when the shape covers a disc of radius rad around (x, y) with at least 1.5 px to spare. */
export function shapeContainsDisc(g: ShapeGeom, x: number, y: number, rad: number): boolean {
  if (shapeDistance(g, x, y) > -rad) return false;
  for (let k = 0; k < 96; k++) {
    const th = (k / 96) * Math.PI * 2;
    if (shapeDistance(g, x + Math.cos(th) * rad, y + Math.sin(th) * rad) > -1.5) return false;
  }
  return true;
}

function anchorGeom(rng: Rng, kind: ShapeKind, px: number, py: number, need: number, h: number): ShapeGeom {
  switch (kind) {
    case 'ellipse': {
      const rx = need + rng.int(4, 26);
      const ry = need + rng.int(3, 16);
      const flip = rng.chance(0.4);
      return {
        kind: 'ellipse',
        cx: r2(px + rng.range(-3, 3)),
        cy: r2(py + rng.range(-3, 3)),
        rx: flip ? ry : rx,
        ry: flip ? rx : ry,
      };
    }
    case 'rect': {
      const hw = need + rng.int(4, 28);
      const hh = need + rng.int(4, 40);
      return { kind: 'rect', cx: r2(px + rng.range(-3, 3)), cy: r2(py + rng.range(-3, 3)), hw, hh, r: rng.int(2, 8) };
    }
    case 'blob': {
      const harm = blobHarm(rng, 0.15);
      return { kind: 'blob', cx: px, cy: py, r: Math.ceil((need + 3) / 0.85) + rng.int(0, 10), harm };
    }
    case 'hill': {
      const cy = h + rng.int(10, 40);
      const ry = cy - py + need + rng.int(6, 20);
      const rx = Math.max(need + 20, Math.round(ry * rng.range(1.1, 1.6)));
      return { kind: 'hill', cx: r2(px + rng.range(-10, 10)), cy, rx, ry };
    }
  }
}

interface Placed {
  patch: Omit<Patch, 'target' | 'index' | 'tier'>;
  anchor: ShapeGeom;
}

function layoutPatches(rng: Rng, n: number, theme: ThemeSpec, w: number, h: number): Placed[] {
  for (let round = 0; round < 50; round++) {
    const lr = rng.fork('layout' + round);
    const placed: Placed[] = [];
    const boxes: Box[] = [];
    let ok = true;
    for (let i = 0; i < n && ok; i++) {
      let done = false;
      for (let attempt = 0; attempt < 400 && !done; attempt++) {
        const radius = lr.int(MIN_PATCH_RADIUS, MAX_PATCH_RADIUS);
        const clear = radius + CLEAR_MARGIN;
        const need = clear + 4;
        const px = lr.int(need + 4, w - need - 4);
        const py = lr.int(need + 4, h - need - 4);
        let kind = lr.pick(theme.anchors);
        if (kind === 'hill' && py < h * 0.6) kind = 'ellipse';
        const g = anchorGeom(lr, kind, px, py, need, h);
        if (!shapeContainsDisc(g, px, py, need)) continue;
        const box = clipBox(shapeBounds(g, 4), w, h);
        if (boxes.some((b) => boxesOverlap(b, box))) continue;
        const profile = patchProfile(lr);
        placed.push({ patch: { x: px, y: py, radius, profile, cracks: patchCracks(lr, radius, profile) }, anchor: g });
        boxes.push(box);
        done = true;
      }
      if (!done) ok = false;
    }
    if (ok) return placed;
  }
  throw new Error('Could not lay out patches');
}

export function generatePainting(opts: GenerateOptions): Painting {
  const rng = new Rng('touch-up/v' + GENERATOR_VERSION + '/' + opts.seed);
  const n = opts.patchCount ?? DAILY_PATCHES;
  if (!Number.isInteger(n) || n < 1 || n > 8) throw new Error('patchCount must be 1-8');
  const w = PAINTING_WIDTH;
  const h = PAINTING_HEIGHT;
  const pigments = chooseDayPigments(rng.fork('pigments'));
  const themeId = opts.theme ?? rng.fork('theme').pick(THEME_IDS);
  const theme = THEMES[themeId];
  const targets = makeTargets(rng.fork('targets'), pigments, n);

  const br = rng.fork('bands');
  const bands: Band[] = theme.bands.map((b) => ({
    y: r2(br.range(b.y[0], b.y[1])),
    amp: r2(br.range(b.amp[0], b.amp[1])),
    freq: r2(br.range(0.008, 0.03)),
    phase: r2(br.range(0, Math.PI * 2)),
    fill: paletteFill(br, pigments, b.pal),
  }));

  const fr = rng.fork('fillers');
  const shapes: Shape[] = [];
  const fillerCount = fr.int(3, 6);
  for (let i = 0; i < fillerCount; i++) {
    const spec = i < theme.fillers.length ? theme.fillers[i] : fr.pick(theme.fillers);
    shapes.push({ geom: fillerGeom(fr, spec), fill: paletteFill(fr, pigments, spec.pal), feather: 2.5 });
  }

  const placed = layoutPatches(rng.fork('layout'), n, theme, w, h);
  const patches: Patch[] = placed.map((p, i) => ({ index: i + 1, tier: tierFor(i, n), ...p.patch, target: targets[i] }));
  placed.forEach((p, i) => {
    shapes.push({ geom: p.anchor, fill: { hex: targets[i].hex, recipe: targets[i].recipe }, feather: 1, anchorFor: i + 1 });
  });

  const tr = rng.fork('texture');
  const texture: TextureSpec = { seed: tr.int(1, 0x7fffffff), angle: r2(tr.range(-0.45, 0.45)), amp: 0.05 };

  const painting: Painting = {
    version: GENERATOR_VERSION,
    seed: opts.seed,
    mode: opts.mode,
    theme: themeId,
    width: w,
    height: h,
    pigments,
    bands,
    shapes,
    patches,
    texture,
  };
  if (opts.date) painting.date = opts.date;
  return painting;
}

/** Pool pigments plus White and Black, i.e. everything a player can dab on a given day. */
export function paletteFor(p: Painting): string[] {
  return [...p.pigments, 'white', 'black'];
}

export const POOL_IDS: readonly string[] = CHROMATIC.map((p) => p.id);
