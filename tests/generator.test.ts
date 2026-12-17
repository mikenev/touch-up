import { describe, expect, it } from 'vitest';
import { ciede2000, hexToSrgb, linearRgbToLab, srgbToHex } from '../src/color';
import { mixLinear, mixSrgb } from '../src/mix';
import { addDays } from '../src/daily';
import { CHROMATIC, REQUIRED_CATEGORIES, categoryOf } from '../src/pigments';
import {
  CLEAR_MARGIN, DAILY_PATCHES, MAX_PATCH_RADIUS, MAX_RECIPE_DABS, MIN_PATCH_RADIUS, MIN_RECIPE_DABS,
  PAINTING_HEIGHT, PAINTING_WIDTH, TARGET_L_MAX, TARGET_L_MIN, generateDaily, generatePractice, tierFor,
  type Painting,
} from '../src/generator';

const START = '2026-12-17';
const DAYS = 365;
const year: { date: string; p: Painting }[] = [];
for (let i = 0; i < DAYS; i++) {
  const date = addDays(START, i);
  year.push({ date, p: generateDaily(date) });
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

describe('determinism', () => {
  it('same date gives identical output, serialized', () => {
    for (const { date, p } of year.slice(0, 60)) {
      const again = generateDaily(date);
      expect(JSON.stringify(again)).toBe(JSON.stringify(p));
    }
  });

  it('different dates give different paintings', () => {
    const json = new Set(year.map(({ p }) => JSON.stringify(p)));
    expect(json.size).toBe(DAYS);
  });

  it('practice paintings are deterministic per seed and separate from the daily', () => {
    expect(JSON.stringify(generatePractice('abc'))).toBe(JSON.stringify(generatePractice('abc')));
    expect(JSON.stringify(generatePractice('abc'))).not.toBe(JSON.stringify(generatePractice('abd')));
    expect(generatePractice('abc').mode).toBe('practice');
    expect(JSON.stringify(generatePractice('2026-12-17').patches)).not.toBe(JSON.stringify(generateDaily('2026-12-17').patches));
  });
});

describe('day pigments (4.1)', () => {
  it('6 distinct pool pigments with a warm, a blue, a yellow and an earth', () => {
    const pool = CHROMATIC.map((c) => c.id);
    const used = new Set<string>();
    for (const { p } of year) {
      expect(p.pigments.length).toBe(6);
      expect(new Set(p.pigments).size).toBe(6);
      for (const id of p.pigments) {
        expect(pool).toContain(id);
        used.add(id);
      }
      const cats = p.pigments.map(categoryOf);
      for (const c of REQUIRED_CATEGORIES) expect(cats).toContain(c);
    }
    // Over a year every pool pigment shows up.
    expect(used.size).toBe(12);
  });
});

describe('targets and recipes (4.3)', () => {
  it('every target is reached exactly by its stored recipe (CIEDE2000 < 0.01)', () => {
    let worst = 0;
    let n = 0;
    for (const { p } of year) {
      for (const pt of p.patches) {
        const lab = linearRgbToLab(mixLinear(pt.target.recipe));
        const de = ciede2000(lab, pt.target.lab);
        worst = Math.max(worst, de);
        expect(de).toBeLessThan(0.01);
        expect(srgbToHex(mixSrgb(pt.target.recipe))).toBe(pt.target.hex);
        // The displayed (8-bit) target is within rounding of the exact target.
        const shown = linearRgbToLab(srgbLinear(pt.target.hex));
        // 8-bit quantization of dark colors can reach ~0.7 ΔE00; scoring always uses the exact Lab.
        expect(ciede2000(shown, pt.target.lab)).toBeLessThan(1);
        n++;
      }
    }
    expect(n).toBe(DAYS * DAILY_PATCHES);
    // Only the 6-decimal rounding of the stored Lab separates them.
    expect(worst).toBeLessThan(1e-4);
    console.log('recipe vs stored target: worst CIEDE2000 ' + worst.toExponential(2) + ' over ' + n + ' patches');
  });

  it('recipes follow the difficulty ramp and dab limits', () => {
    for (const { p } of year) {
      expect(p.patches.length).toBe(DAILY_PATCHES);
      const palette = new Set([...p.pigments, 'white', 'black']);
      p.patches.forEach((pt, i) => {
        const r = pt.target.recipe;
        const ids = r.map((d) => d.pigment);
        const neutrals = ids.filter((id) => id === 'white' || id === 'black');
        expect(pt.index).toBe(i + 1);
        expect(new Set(ids).size).toBe(ids.length);
        for (const id of ids) expect(palette.has(id)).toBe(true);
        for (const d of r) expect(d.count).toBeGreaterThanOrEqual(1);
        expect(pt.target.dabs).toBe(r.reduce((s, d) => s + d.count, 0));
        expect(pt.target.dabs).toBeGreaterThanOrEqual(MIN_RECIPE_DABS);
        expect(pt.target.dabs).toBeLessThanOrEqual(MAX_RECIPE_DABS);
        // No reducible recipe (2:2 mixes like 1:1, which would inflate the dab count).
        expect(r.map((d) => d.count).reduce(gcd)).toBe(1);
        if (i < 2) {
          expect(pt.tier).toBe(1);
          expect(ids.length).toBe(2);
          expect(neutrals.length).toBe(0);
        } else if (i < 4) {
          expect(pt.tier).toBe(2);
          expect(ids.length).toBe(3);
          expect(neutrals.length).toBe(0);
        } else {
          expect(pt.tier).toBe(3);
          expect([3, 4]).toContain(ids.length);
          expect(neutrals.length).toBe(1);
        }
      });
    }
  });

  it('black stays balanced and targets stay playable', () => {
    let blackPatches = 0;
    let whitePatches = 0;
    for (const { p } of year) {
      for (const pt of p.patches) {
        const black = pt.target.recipe.find((d) => d.pigment === 'black');
        if (black) {
          blackPatches++;
          expect(black.count).toBe(1);
          expect(pt.target.dabs).toBeGreaterThanOrEqual(5);
        }
        if (pt.target.recipe.some((d) => d.pigment === 'white')) whitePatches++;
        expect(pt.target.lab.L).toBeGreaterThanOrEqual(TARGET_L_MIN);
        expect(pt.target.lab.L).toBeLessThanOrEqual(TARGET_L_MAX);
      }
      for (let a = 0; a < p.patches.length; a++)
        for (let b = a + 1; b < p.patches.length; b++)
          expect(ciede2000(p.patches[a].target.lab, p.patches[b].target.lab)).toBeGreaterThanOrEqual(5);
    }
    expect(blackPatches).toBeGreaterThan(30);
    expect(whitePatches).toBeGreaterThan(100);
  });

  it('tiers ramp for practice sizes too', () => {
    expect([0, 1, 2, 3, 4].map((i) => tierFor(i, 5))).toEqual([1, 1, 2, 2, 3]);
    expect([0, 1, 2].map((i) => tierFor(i, 3))).toEqual([1, 2, 3]);
    expect(tierFor(0, 1)).toBe(1);
    expect([0, 1].map((i) => tierFor(i, 2))).toEqual([1, 2]);
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((i) => tierFor(i, 8))).toEqual([1, 1, 1, 2, 2, 2, 2, 3]);
    for (const n of [3, 5, 8]) {
      const p = generatePractice('size' + n, n);
      expect(p.patches.length).toBe(n);
      p.patches.forEach((pt, i) => expect(pt.tier).toBe(tierFor(i, n)));
    }
  });
});

describe('layout (4.7)', () => {
  it('patches are 40-70 px blobs, inside the canvas, with non-overlapping clear discs', () => {
    for (const { p } of year) {
      expect(p.width).toBe(PAINTING_WIDTH);
      expect(p.height).toBe(PAINTING_HEIGHT);
      expect(p.bands.length).toBeGreaterThanOrEqual(3);
      const fillers = p.shapes.filter((s) => s.role === 'filler').length;
      expect(fillers).toBeGreaterThanOrEqual(3);
      // Scenery comes first, anchors after all background shapes.
      const firstAnchor = p.shapes.findIndex((s) => s.role === 'anchor');
      expect(p.shapes.slice(firstAnchor).every((s) => s.role !== 'filler')).toBe(true);
      for (const pt of p.patches) {
        expect(pt.radius).toBeGreaterThanOrEqual(MIN_PATCH_RADIUS);
        expect(pt.radius).toBeLessThanOrEqual(MAX_PATCH_RADIUS);
        expect(pt.profile.length).toBe(64);
        expect(Math.max(...pt.profile)).toBe(1);
        const clear = pt.radius + CLEAR_MARGIN;
        expect(pt.x - clear).toBeGreaterThanOrEqual(0);
        expect(pt.y - clear).toBeGreaterThanOrEqual(0);
        expect(pt.x + clear).toBeLessThanOrEqual(PAINTING_WIDTH);
        expect(pt.y + clear).toBeLessThanOrEqual(PAINTING_HEIGHT);
        const anchor = p.shapes.filter((s) => s.anchorFor === pt.index);
        expect(anchor.length).toBe(1);
        expect(anchor[0].fill.hex).toBe(pt.target.hex);
      }
      for (let a = 0; a < p.patches.length; a++)
        for (let b = a + 1; b < p.patches.length; b++) {
          const A = p.patches[a];
          const B = p.patches[b];
          expect(Math.hypot(A.x - B.x, A.y - B.y)).toBeGreaterThan(A.radius + B.radius + 2 * CLEAR_MARGIN);
        }
    }
  });
});

function srgbLinear(hex: string): { r: number; g: number; b: number } {
  const c = hexToSrgb(hex);
  const f = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return { r: f(c.r), g: f(c.g), b: f(c.b) };
}
