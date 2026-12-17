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
import { MAX_DABS, mixLinear, mixSrgb, totalDabs, type Dab } from './mix';
import { srgbToHex } from './color';
import { CHROMATIC, chooseDayPigments, categoryOf, sortPigmentIds, type PigmentCategory } from './pigments';
import { Rng } from './rng';
import { THEME_IDS, isValidDateString, themeForDate, type ThemeId } from './daily';
import { boxesOverlap, clipBox, shapeBounds, shapeDistance, type Box, type ShapeGeom } from './shapes';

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
export const GENERATOR_VERSION = 2;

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
  /** Background scenery, a detail of a scene object, or a patch's anchor. */
  role?: 'filler' | 'detail' | 'anchor';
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
/** Background scenery drawn first (under the patch anchors). */
type FillerKind = 'cloud' | 'orb' | 'hill' | 'mesa' | 'tree' | 'tower' | 'star' | 'block' | 'disc' | 'rock' | 'sail' | 'reed';
interface FillerSpec {
  kind: FillerKind;
  x: Range;
  y: Range;
  w: Range;
  h: Range;
  pal: PaletteSpec;
  /** How many of this filler to draw. */
  count: Range;
}
/** Scene objects that carry a patch (their paint is the patch's target color). */
type AnchorKind = 'orb' | 'tree' | 'bush' | 'cabin' | 'building' | 'boat' | 'rock' | 'headland' | 'mesa' | 'dune' | 'cactus' | 'block' | 'disc' | 'slab';
interface ThemeSpec {
  bands: BandSpec[];
  fillers: FillerSpec[];
  anchors: AnchorKind[];
}

const THEMES: Record<ThemeId, ThemeSpec> = {
  coast: {
    bands: [
      { y: [-1, -1], amp: [0, 0], pal: { cats: ['blue'], white: [4, 7] } },
      { y: [150, 175], amp: [0, 1], pal: { cats: ['blue', 'green'], white: [0, 1] } },
      { y: [215, 240], amp: [2, 5], pal: { cats: ['blue'], white: [1, 2] } },
      { y: [300, 330], amp: [5, 12], pal: { cats: ['earth', 'yellow'], white: [2, 4] } },
    ],
    fillers: [
      { kind: 'cloud', x: [40, 560], y: [25, 110], w: [40, 80], h: [10, 18], pal: { cats: ['blue'], white: [6, 9] }, count: [2, 4] },
      { kind: 'hill', x: [0, 600], y: [175, 185], w: [80, 160], h: [25, 45], pal: { cats: ['green', 'blue'], white: [1, 3] }, count: [1, 2] },
      { kind: 'sail', x: [30, 570], y: [140, 160], w: [6, 10], h: [12, 20], pal: { cats: ['yellow'], white: [5, 8] }, count: [1, 3] },
      { kind: 'rock', x: [20, 580], y: [320, 390], w: [12, 26], h: [10, 18], pal: { cats: ['earth'], black: [0, 1] }, count: [1, 3] },
    ],
    anchors: ['orb', 'boat', 'rock', 'headland', 'boat'],
  },
  'desert-dusk': {
    bands: [
      { y: [-1, -1], amp: [0, 0], pal: { cats: ['violet', 'blue'], white: [2, 3], black: [0, 1] } },
      { y: [70, 100], amp: [0, 2], pal: { cats: ['violet', 'warm'], white: [2, 4] } },
      { y: [140, 165], amp: [0, 2], pal: { cats: ['warm', 'yellow'], white: [2, 4] } },
      { y: [235, 260], amp: [6, 14], pal: { cats: ['earth', 'warm'], white: [0, 2] } },
      { y: [320, 345], amp: [6, 14], pal: { cats: ['earth', 'yellow'], white: [1, 3] } },
    ],
    fillers: [
      { kind: 'orb', x: [80, 520], y: [120, 160], w: [40, 60], h: [40, 60], pal: { cats: ['yellow', 'warm'], white: [3, 5] }, count: [1, 1] },
      { kind: 'mesa', x: [0, 600], y: [180, 215], w: [40, 90], h: [60, 120], pal: { cats: ['violet', 'earth'], white: [2, 3] }, count: [2, 3] },
      { kind: 'hill', x: [0, 600], y: [430, 470], w: [140, 240], h: [160, 220], pal: { cats: ['earth', 'warm'], white: [0, 2] }, count: [1, 2] },
      { kind: 'reed', x: [20, 580], y: [300, 380], w: [3, 5], h: [14, 26], pal: { cats: ['green', 'earth'], black: [0, 1] }, count: [2, 4] },
    ],
    anchors: ['orb', 'mesa', 'dune', 'cactus', 'mesa'],
  },
  forest: {
    bands: [
      { y: [-1, -1], amp: [0, 0], pal: { cats: ['blue'], white: [4, 6] } },
      { y: [120, 150], amp: [8, 16], pal: { cats: ['blue', 'green'], white: [1, 3] } },
      { y: [215, 245], amp: [4, 10], pal: { cats: ['green', 'yellow'], white: [0, 1] } },
      { y: [320, 345], amp: [3, 8], pal: { cats: ['earth', 'green'] } },
    ],
    fillers: [
      { kind: 'cloud', x: [40, 560], y: [25, 90], w: [36, 70], h: [10, 16], pal: { cats: ['blue'], white: [6, 9] }, count: [1, 3] },
      { kind: 'tree', x: [20, 580], y: [150, 230], w: [14, 26], h: [22, 40], pal: { cats: ['green', 'blue'], white: [0, 2], black: [0, 1] }, count: [4, 7] },
      { kind: 'hill', x: [0, 600], y: [410, 440], w: [150, 260], h: [150, 220], pal: { cats: ['green', 'yellow'], white: [0, 1] }, count: [1, 1] },
    ],
    anchors: ['tree', 'tree', 'bush', 'cabin', 'orb', 'tree'],
  },
  'city-night': {
    bands: [
      { y: [-1, -1], amp: [0, 0], pal: { cats: ['blue', 'violet'], black: [4, 5] } },
      { y: [120, 150], amp: [0, 0], pal: { cats: ['blue', 'violet'], black: [2, 3], white: [0, 1] } },
      { y: [250, 275], amp: [0, 0], pal: { cats: ['violet', 'warm'], black: [2, 3], white: [1, 1] } },
      { y: [355, 370], amp: [0, 0], pal: { cats: ['earth'], black: [2, 3] } },
    ],
    fillers: [
      { kind: 'star', x: [8, 592], y: [8, 140], w: [1, 2], h: [1, 2], pal: { cats: ['yellow'], white: [6, 9] }, count: [10, 18] },
      { kind: 'tower', x: [10, 590], y: [130, 230], w: [16, 34], h: [0, 0], pal: { cats: ['blue', 'violet'], black: [3, 5], white: [0, 1] }, count: [5, 8] },
      { kind: 'star', x: [20, 580], y: [190, 330], w: [2, 3], h: [3, 4], pal: { cats: ['yellow', 'warm'], white: [2, 4] }, count: [8, 14] },
    ],
    anchors: ['building', 'building', 'building', 'orb', 'building'],
  },
  'abstract-blocks': {
    bands: [
      { y: [-1, -1], amp: [0, 0], pal: { cats: ['any'], white: [3, 6] } },
      { y: [130, 150], amp: [0, 0], pal: { cats: ['any'], white: [2, 4] } },
      { y: [260, 280], amp: [0, 0], pal: { cats: ['any'], white: [1, 3] } },
    ],
    fillers: [
      { kind: 'block', x: [40, 560], y: [40, 360], w: [30, 110], h: [20, 90], pal: { cats: ['any', 'any'], white: [1, 3] }, count: [2, 3] },
      { kind: 'disc', x: [40, 560], y: [40, 360], w: [20, 60], h: [20, 60], pal: { cats: ['any'], white: [1, 3] }, count: [1, 2] },
    ],
    anchors: ['block', 'disc', 'slab', 'block'],
  },
};

function fillOf(counts: Map<string, number>): Fill {
  // Scenery mixes stay within the 12-dab palette limit (scaled down, same proportions).
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  if (total > MAX_DABS) {
    for (const [id, c] of counts) counts.set(id, Math.max(1, Math.floor((c * MAX_DABS) / (total + counts.size))));
  }
  const recipe = canonical(counts);
  return { hex: srgbToHex(mixSrgb(recipe)), recipe };
}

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
  if (counts.size === 0) counts.set(day[0], 1);
  return fillOf(counts);
}

/** A tint (extra White) or shade (extra Black) of a recipe, for highlights and shadows of a scene object. */
function variant(recipe: readonly Dab[], extra: 'white' | 'black', n: number): Fill {
  const counts = new Map<string, number>();
  for (const d of recipe) counts.set(d.pigment, d.count);
  counts.set(extra, (counts.get(extra) ?? 0) + n);
  return fillOf(counts);
}

function rect(cx: number, cy: number, hw: number, hh: number, r = 1): ShapeGeom {
  return { kind: 'rect', cx: r2(cx), cy: r2(cy), hw: r2(hw), hh: r2(hh), r: r2(Math.min(r, hw, hh)) };
}
function rectSpan(x0: number, y0: number, x1: number, y1: number, r = 1): ShapeGeom {
  return rect((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2, r);
}
function ellipse(cx: number, cy: number, rx: number, ry: number): ShapeGeom {
  return { kind: 'ellipse', cx: r2(cx), cy: r2(cy), rx: r2(rx), ry: r2(ry) };
}
function poly(pts: number[]): ShapeGeom {
  const p = pts.map(r2);
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < p.length; i += 2) {
    cx += p[i];
    cy += p[i + 1];
  }
  return { kind: 'poly', cx: r2(cx / (p.length / 2)), cy: r2(cy / (p.length / 2)), pts: p };
}

function fillerShapes(rng: Rng, day: readonly string[], f: FillerSpec, h: number): Shape[] {
  const cx = rng.range(f.x[0], f.x[1]);
  const cy = rng.range(f.y[0], f.y[1]);
  const w = rng.range(f.w[0], f.w[1]);
  const hh = rng.range(f.h[0], f.h[1]);
  const fill = paletteFill(rng, day, f.pal);
  const S = (geom: ShapeGeom, fl: Fill = fill, feather = 2.5): Shape => ({ geom, fill: fl, feather, role: 'filler' });
  switch (f.kind) {
    case 'cloud': {
      const out = [S(ellipse(cx, cy, w, hh), fill, 6)];
      out.push(S(ellipse(cx - w * 0.35, cy - hh * 0.6, w * 0.45, hh * 0.9), fill, 6));
      out.push(S(ellipse(cx + w * 0.25, cy - hh * 0.7, w * 0.4, hh), fill, 6));
      return out;
    }
    case 'orb':
      return [S(ellipse(cx, cy, w * 1.5, w * 1.5), variant(fill.recipe, 'white', 3), 18), S(ellipse(cx, cy, w, w), fill, 2)];
    case 'hill':
      return [S({ kind: 'hill', cx: r2(cx), cy: r2(cy), rx: r2(w), ry: r2(hh) })];
    case 'mesa': {
      const top = cy - hh * 0.5;
      const tw = w * rng.range(0.45, 0.7);
      return [S(poly([cx - tw, top, cx + tw, top, cx + w, h + 10, cx - w, h + 10]), fill, 1.5)];
    }
    case 'tree': {
      const trunk = paletteFill(rng, day, { cats: ['earth'], black: [1, 2] });
      return [
        S(rectSpan(cx - 3, cy, cx + 3, cy + hh + rng.range(18, 40), 1), trunk, 1.5),
        S(ellipse(cx, cy, w, hh), fill, 2.5),
        S(ellipse(cx - w * 0.3, cy - hh * 0.35, w * 0.55, hh * 0.5), variant(fill.recipe, 'white', 1), 3),
      ];
    }
    case 'tower':
      return [S(rectSpan(cx - w, cy, cx + w, h + 10, 1), fill, 1)];
    case 'star':
      return [S(rect(cx, cy, w, hh, 0.5), fill, 1)];
    case 'block':
      return [S(rect(cx, cy, w, hh, rng.range(1, 4)), fill, 1.5)];
    case 'disc':
      return [S(ellipse(cx, cy, w, w), fill, 1.5)];
    case 'rock':
      return [S({ kind: 'blob', cx: r2(cx), cy: r2(cy), r: r2(w), harm: blobHarm(rng, 0.2) }, fill, 2)];
    case 'sail':
      return [
        S(poly([cx, cy - hh, cx + w, cy, cx - w * 0.2, cy]), fill, 1.2),
        S(rectSpan(cx - w * 0.6, cy, cx + w * 1.1, cy + 4, 1), paletteFill(rng, day, { cats: ['earth'], black: [1, 2] }), 1.2),
      ];
    case 'reed':
      return [S(rect(cx, cy, w, hh, w), fill, 1.5), S(rect(cx + w * 3, cy + hh * 0.3, w * 0.8, hh * 0.6, w), fill, 1.5)];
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

interface AnchorPlan {
  geom: ShapeGeom;
  /** Parts drawn before the anchors (an anchor or another anchor may cover them). */
  under: Shape[];
  /** Parts drawn on top; dropped if they come near any patch's clear disc. */
  over: Shape[];
}

/**
 * Builds the scene object that carries a patch at (px, py). Its main shape is
 * painted with exactly the target color and contains the patch's clear disc
 * (radius need). Returns null when the kind doesn't suit the spot.
 */
function anchorPlan(rng: Rng, kind: AnchorKind, px: number, py: number, need: number, w: number, h: number, target: Target, day: readonly string[]): AnchorPlan | null {
  const under: Shape[] = [];
  const over: Shape[] = [];
  const D = (geom: ShapeGeom, fill: Fill, feather = 1.5): Shape => ({ geom, fill, feather, role: 'detail' });
  const earth = () => paletteFill(rng, day, { cats: ['earth'], black: [1, 2] });
  switch (kind) {
    case 'orb': {
      if (py > h * 0.45) return null;
      const r = need + rng.int(2, 10);
      under.push(D(ellipse(px, py, r * 1.45, r * 1.45), variant(target.recipe, 'white', 3), 16));
      return { geom: ellipse(px + rng.range(-2, 2), py + rng.range(-2, 2), r, r), under, over };
    }
    case 'tree': {
      if (py < h * 0.22 || py > h * 0.78) return null;
      const rx = need + rng.int(4, 14);
      const ry = need + rng.int(8, 22);
      const cy = py + rng.range(-3, 3);
      const tw = rng.int(6, 10);
      under.push(D(rectSpan(px - tw, cy, px + tw, Math.min(h + 5, cy + ry + rng.int(30, 70)), 2), earth()));
      under.push(D(ellipse(px + (rng.chance(0.5) ? -1 : 1) * rx * 0.55, cy + ry * 0.35, rx * 0.7, ry * 0.6), variant(target.recipe, 'black', 1), 2));
      return { geom: ellipse(px, cy, rx, ry), under, over };
    }
    case 'bush':
    case 'headland':
    case 'dune': {
      if (py < h * 0.58) return null;
      const cy = h + rng.int(10, 40);
      const ry = cy - py + need + rng.int(6, 20);
      const rx = Math.max(need + 20, Math.round(ry * rng.range(1.2, 1.8)));
      const cx = px + rng.range(-12, 12);
      under.push(D({ kind: 'hill', cx: r2(cx + rx * 0.3), cy, rx: r2(rx * 0.9), ry: r2(ry + 8) }, variant(target.recipe, 'black', 1), 3));
      return { geom: { kind: 'hill', cx: r2(cx), cy, rx, ry }, under, over };
    }
    case 'cabin': {
      if (py < h * 0.3) return null;
      const hw = need + rng.int(6, 22);
      const hh = need + rng.int(6, 12);
      const cy = py - rng.int(0, 4);
      const top = cy - hh;
      const roof = paletteFill(rng, day, { cats: ['warm', 'earth'], black: [0, 1] });
      under.push(D(rectSpan(px + hw * 0.4, top - 40, px + hw * 0.4 + 12, top, 1), earth()));
      over.push(D(poly([px - hw - 10, top + 1, px + hw + 10, top + 1, px, top - rng.int(26, 44)]), roof, 1.2));
      return { geom: rect(px, cy, hw, hh, 1), under, over };
    }
    case 'building': {
      const hw = need + rng.int(4, 18);
      const top = py - need - rng.int(8, 70);
      if (top < 8) return null;
      const g = rectSpan(px - hw, top, px + hw, h + 10, 1);
      // Rooftop and lit windows (windows are dropped near the patch).
      over.push(D(rectSpan(px - hw * 0.5, top - rng.int(6, 14), px - hw * 0.5 + 4, top + 1, 0.5), variant(target.recipe, 'black', 2), 1));
      const lit = paletteFill(rng, day, { cats: ['yellow'], white: [3, 5] });
      const dark = variant(target.recipe, 'black', 2);
      for (let y = top + 10; y < h - 10; y += 16) {
        for (let x = px - hw + 8; x + 6 < px + hw - 4; x += 14) {
          over.push(D(rectSpan(x, y, x + 6, y + 8, 0.5), rng.chance(0.4) ? lit : dark, 1));
        }
      }
      return { geom: g, under, over };
    }
    case 'boat': {
      if (py < h * 0.42 || py > h * 0.8) return null;
      const hw = need + rng.int(2, 8);
      const hh = need + rng.int(8, 18);
      const cy = py + rng.range(-2, 2);
      const bottom = cy + hh;
      under.push(D(rectSpan(px - 3, cy - hh - rng.int(14, 26), px + 3, bottom + 4, 1), earth()));
      under.push(D(poly([px - hw - 26, bottom - 2, px + hw + 26, bottom - 2, px + hw + 10, bottom + 20, px - hw - 10, bottom + 20]), earth(), 1.2));
      return { geom: rect(px, cy, hw, hh, 4), under, over };
    }
    case 'rock': {
      if (py < h * 0.5) return null;
      return { geom: { kind: 'blob', cx: px, cy: py, r: Math.ceil((need + 3) / 0.85) + rng.int(0, 8), harm: blobHarm(rng, 0.15) }, under, over };
    }
    case 'mesa': {
      if (py < h * 0.35) return null;
      const top = py - need - rng.int(6, 26);
      const tw = need + rng.int(4, 16);
      const bw = tw + rng.int(8, 26);
      const cx = px + rng.range(-6, 6);
      under.push(D(poly([cx + tw * 0.2, top + 10, cx + tw + 14, top + 10, cx + bw + 20, h + 10, cx, h + 10]), variant(target.recipe, 'black', 1), 1.5));
      return { geom: poly([cx - tw, top, cx + tw, top, cx + bw, h + 10, cx - bw, h + 10]), under, over };
    }
    case 'cactus': {
      if (py < h * 0.35) return null;
      const hw = need + rng.int(1, 4);
      const top = py - need - rng.int(10, 40);
      const g = rectSpan(px - hw, top, px + hw, h + 10, hw * 0.9);
      const armY = py + rng.int(-10, 20);
      under.push(D(rectSpan(px - hw - 34, armY, px, armY + 18, 9), { hex: target.hex, recipe: target.recipe }, 1.5));
      under.push(D(rectSpan(px - hw - 34, armY - rng.int(30, 50), px - hw - 16, armY + 18, 9), { hex: target.hex, recipe: target.recipe }, 1.5));
      return { geom: g, under, over };
    }
    case 'block':
    case 'slab': {
      const hw = need + rng.int(4, kind === 'slab' ? 50 : 24);
      const hh = need + rng.int(4, kind === 'slab' ? 10 : 30);
      const g = rect(px + rng.range(-3, 3), py + rng.range(-3, 3), hw, hh, rng.int(1, 4));
      const bar = paletteFill(rng, day, { cats: ['any'], black: [3, 4] });
      over.push(D(rectSpan(0, py - hh - 4, w, py - hh - 1, 0.5), bar, 1));
      over.push(D(rectSpan(px + hw + 1, 0, px + hw + 4, h, 0.5), bar, 1));
      return { geom: g, under, over };
    }
    case 'disc': {
      const r = need + rng.int(3, 18);
      under.push(D(ellipse(px + r * 0.25, py + r * 0.25, r, r), variant(target.recipe, 'black', 1), 2));
      return { geom: ellipse(px, py, r, r), under, over };
    }
  }
}

interface Placed {
  patch: Omit<Patch, 'target' | 'index' | 'tier'>;
  plan: AnchorPlan;
  kind: AnchorKind;
}

function layoutPatches(rng: Rng, n: number, theme: ThemeSpec, w: number, h: number, targets: Target[], day: readonly string[]): Placed[] {
  for (let round = 0; round < 60; round++) {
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
        // Crowded paintings (up to 8 patches) fall back to compact round shapes after a while.
        const kind: AnchorKind = round >= 15 && lr.chance(0.5) ? 'disc' : lr.pick(theme.anchors);
        // One sun or moon per painting.
        if (kind === 'orb' && placed.some((q) => q.kind === 'orb')) continue;
        const plan = anchorPlan(lr, kind, px, py, need, w, h, targets[i], day);
        if (!plan) continue;
        const box = clipBox(shapeBounds(plan.geom, 4), w, h);
        if (boxes.some((b) => boxesOverlap(b, box))) continue;
        if (!shapeContainsDisc(plan.geom, px, py, need)) continue;
        const profile = patchProfile(lr);
        placed.push({ patch: { x: px, y: py, radius, profile, cracks: patchCracks(lr, radius, profile) }, plan, kind });
        boxes.push(box);
        done = true;
      }
      if (!done) ok = false;
    }
    if (ok) return placed;
  }
  throw new Error('Could not lay out patches');
}

/** True when a detail shape stays clear of every patch's clear disc (bounding-box test, conservative). */
function clearOfPatches(s: Shape, placed: Placed[]): boolean {
  const b = shapeBounds(s.geom, s.feather + 2);
  return placed.every(({ patch }) => {
    const c = patch.radius + CLEAR_MARGIN + 2;
    return !boxesOverlap(b, { x0: patch.x - c, y0: patch.y - c, x1: patch.x + c, y1: patch.y + c });
  });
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
  for (const spec of theme.fillers) {
    const count = fr.int(spec.count[0], spec.count[1]);
    for (let i = 0; i < count; i++) shapes.push(...fillerShapes(fr, pigments, spec, h));
  }

  const placed = layoutPatches(rng.fork('layout'), n, theme, w, h, targets, pigments);
  const patches: Patch[] = placed.map((p, i) => ({ index: i + 1, tier: tierFor(i, n), ...p.patch, target: targets[i] }));
  for (const p of placed) shapes.push(...p.plan.under);
  placed.forEach((p, i) => {
    shapes.push({ geom: p.plan.geom, fill: { hex: targets[i].hex, recipe: targets[i].recipe }, feather: 1, anchorFor: i + 1, role: 'anchor' });
  });
  for (const p of placed) for (const s of p.plan.over) if (clearOfPatches(s, placed)) shapes.push(s);

  const tr = rng.fork('texture');
  const texture: TextureSpec = { seed: tr.int(1, 0x7fffffff), angle: r2(tr.range(-0.45, 0.45)), amp: 0.06 };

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
