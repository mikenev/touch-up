import { describe, expect, it } from 'vitest';
import { labHue, linearRgbToLab, srgbHue, srgbToHex, type Lab } from '../src/color';
import {
  MAX_DABS, MIN_DABS, PIGMENTS, getPigment, kmReflectance, mixLinear, mixSrgb, recipe, totalDabs,
  validatePigments, type Pigment,
} from '../src/mix';

const mixLab = (counts: Record<string, number>): Lab => linearRgbToLab(mixLinear(recipe(counts)));
const chroma = (l: Lab) => Math.hypot(l.a, l.b);
const chromatic = PIGMENTS.filter((p) => p.kind === 'pigment');
const blues = ['deepSea', 'sky'];
const yellows = ['lemon', 'marigold'];

describe('pigment data', () => {
  it('has the 12 pigments plus White and Black', () => {
    expect(PIGMENTS.length).toBe(14);
    expect(chromatic.map((p) => p.id).sort()).toEqual(
      ['deepSea', 'ember', 'lemon', 'marigold', 'moss', 'ochre', 'plum', 'rose', 'sienna', 'sky', 'teal', 'umber'],
    );
    expect(getPigment('white').kind).toBe('white');
    expect(getPigment('black').kind).toBe('black');
  });

  it('every pigment has finite K >= 0 and S > 0 in every band', () => {
    for (const p of PIGMENTS) {
      for (let i = 0; i < 3; i++) {
        expect(Number.isFinite(p.k[i]) && p.k[i] >= 0, `${p.id} K`).toBe(true);
        expect(Number.isFinite(p.s[i]) && p.s[i] > 0, `${p.id} S`).toBe(true);
      }
    }
  });

  it('rejects S <= 0, negative K and duplicate ids', () => {
    const base: Pigment = { id: 'x', name: 'X', kind: 'pigment', category: 'earth', k: [1, 1, 1], s: [1, 1, 1] };
    expect(() => validatePigments([{ ...base, s: [1, 0, 1] }])).toThrow(/S/);
    expect(() => validatePigments([{ ...base, s: [1, -1, 1] }])).toThrow(/S/);
    expect(() => validatePigments([{ ...base, k: [1, NaN, 1] }])).toThrow(/K/);
    expect(() => validatePigments([{ ...base, k: [-1, 1, 1] }])).toThrow(/K/);
    expect(() => validatePigments([base, { ...base }])).toThrow(/Duplicate/);
  });
});

describe('Kubelka-Munk reflectance', () => {
  it('matches 1 + x - sqrt(x^2 + 2x) and the endpoints', () => {
    expect(kmReflectance(0)).toBe(1);
    for (const x of [0.001, 0.01, 0.1, 1, 10, 100, 1e4, 1e8]) {
      // The direct form 1 + x - sqrt(x^2 + 2x) loses precision by cancellation for
      // large x, so only compare it where it is accurate.
      if (x <= 100) {
        const direct = 1 + x - Math.sqrt(x * x + 2 * x);
        expect(Math.abs(kmReflectance(x) - direct)).toBeLessThan(1e-12);
      }
      // KM inversion: K/S = (1 - R)^2 / (2 R)
      const R = kmReflectance(x);
      expect(Math.abs(((1 - R) * (1 - R)) / (2 * R) / x - 1)).toBeLessThan(1e-9);
      expect(kmReflectance(x)).toBeGreaterThan(0);
      expect(kmReflectance(x)).toBeLessThan(1);
    }
  });

  it('a single-pigment mix equals that pigment masstone', () => {
    for (const p of PIGMENTS) {
      const lin = mixLinear(recipe({ [p.id]: 1 }));
      [lin.r, lin.g, lin.b].forEach((v, i) => expect(v).toBeCloseTo(kmReflectance(p.k[i] / p.s[i]), 12));
    }
  });

  it('is independent of how the dabs are listed and of their order', () => {
    const a = mixLinear([{ pigment: 'sky', count: 2 }, { pigment: 'lemon', count: 3 }, { pigment: 'white', count: 1 }]);
    const b = mixLinear([
      { pigment: 'white', count: 1 }, { pigment: 'lemon', count: 1 }, { pigment: 'sky', count: 1 },
      { pigment: 'lemon', count: 2 }, { pigment: 'sky', count: 1 },
    ]);
    for (const ch of ['r', 'g', 'b'] as const) expect(a[ch]).toBeCloseTo(b[ch], 12);
  });
});

describe('blue + yellow mixes read as green (hue 90-160 deg)', () => {
  for (const b of blues) {
    for (const y of yellows) {
      for (const [nb, ny] of [[1, 1], [2, 1], [1, 2], [3, 1], [1, 3], [2, 3], [3, 2]]) {
        it(`${b} x${nb} + ${y} x${ny}`, () => {
          const lin = mixLinear(recipe({ [b]: nb, [y]: ny }));
          const lab = linearRgbToLab(lin);
          const h = labHue(lab);
          expect(h).toBeGreaterThanOrEqual(90);
          expect(h).toBeLessThanOrEqual(160);
          // green channel dominates, and the mix is chromatic (not gray)
          expect(lin.g).toBeGreaterThan(lin.r);
          expect(lin.g).toBeGreaterThan(lin.b);
          expect(chroma(lab)).toBeGreaterThan(20);
          const hh = srgbHue(mixSrgb(recipe({ [b]: nb, [y]: ny })));
          expect(hh).toBeGreaterThanOrEqual(75);
          expect(hh).toBeLessThanOrEqual(165);
        });
      }
    }
  }
});

describe('white lightens and black darkens', () => {
  for (const p of chromatic) {
    it(`white raises L* of ${p.id}, more white = lighter`, () => {
      const base = mixLab({ [p.id]: 2 }).L;
      let prev = base;
      for (const w of [1, 2, 4, 8]) {
        const L = mixLab({ [p.id]: 2, white: w }).L;
        expect(L).toBeGreaterThan(prev);
        prev = L;
      }
      expect(mixLab({ [p.id]: 1, white: 1 }).L).toBeGreaterThan(mixLab({ [p.id]: 1 }).L);
    });

    it(`black lowers L* of ${p.id}, more black = darker`, () => {
      const base = mixLab({ [p.id]: 2 }).L;
      let prev = base;
      for (const k of [1, 2, 4, 8]) {
        const L = mixLab({ [p.id]: 2, black: k }).L;
        expect(L).toBeLessThan(prev);
        prev = L;
      }
    });
  }

  it('white + black gives neutral grays that darken with more black', () => {
    let prev = mixLab({ white: 1 }).L;
    for (const k of [1, 2, 3]) {
      const l = mixLab({ white: 4, black: k });
      expect(chroma(l)).toBeLessThan(1);
      expect(l.L).toBeLessThan(prev);
      prev = l.L;
    }
  });
});

describe('dab limits and invalid recipes', () => {
  it('accepts 1 to 12 dabs', () => {
    expect(MIN_DABS).toBe(1);
    expect(MAX_DABS).toBe(12);
    for (let n = 1; n <= 12; n++) {
      const lin = mixLinear(recipe({ sky: n }));
      expect(Number.isFinite(lin.r + lin.g + lin.b)).toBe(true);
      expect(totalDabs(recipe({ sky: Math.ceil(n / 2), lemon: Math.floor(n / 2) }))).toBe(n);
    }
    for (let n = 1; n <= 12; n++) {
      expect(() => mixLinear(recipe({ sky: Math.ceil(n / 2), lemon: Math.floor(n / 2) }))).not.toThrow();
    }
  });

  it('rejects empty, zero-dab, 13+ dab and malformed recipes', () => {
    expect(() => mixLinear([])).toThrow();
    expect(() => mixLinear(recipe({ sky: 0 }))).toThrow();
    expect(() => mixLinear(recipe({ sky: 13 }))).toThrow();
    expect(() => mixLinear(recipe({ sky: 7, lemon: 6 }))).toThrow();
    expect(() => mixLinear(recipe({ sky: 1.5 }))).toThrow();
    expect(() => mixLinear(recipe({ sky: -1 }))).toThrow();
    expect(() => mixLinear(recipe({ nope: 1 }))).toThrow(/Unknown/);
    expect(() => mixLinear(recipe({ sky: 1, nope: 0 }))).toThrow(/Unknown/);
    expect(() => kmReflectance(-0.5)).toThrow();
    expect(() => kmReflectance(NaN)).toThrow();
  });
});

describe('no NaN at extremes', () => {
  it('every 1-3 pigment combination with every dab split (1-12 total) gives finite colors in 0..1', { timeout: 60000 }, () => {
    const ids = PIGMENTS.map((p) => p.id);
    let checked = 0;
    const check = (counts: Record<string, number>) => {
      const lin = mixLinear(recipe(counts));
      const srgb = mixSrgb(recipe(counts));
      const lab = linearRgbToLab(lin);
      for (const v of [lin.r, lin.g, lin.b, srgb.r, srgb.g, srgb.b, lab.L, lab.a, lab.b]) {
        expect(Number.isFinite(v)).toBe(true);
      }
      for (const v of [lin.r, lin.g, lin.b, srgb.r, srgb.g, srgb.b]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      expect(srgbToHex(srgb)).toMatch(/^#[0-9a-f]{6}$/);
      checked++;
    };
    for (const a of ids) for (let i = 1; i <= 12; i++) check({ [a]: i });
    for (const a of ids) for (const b of ids) {
      if (a >= b) continue;
      for (let i = 1; i < 12; i++) for (let total = 2; total <= 12; total++) {
        if (i >= total) continue;
        check({ [a]: i, [b]: total - i });
      }
    }
    for (const a of ids) for (const b of ids) for (const c of ids) {
      if (!(a < b && b < c)) continue;
      for (let i = 1; i <= 10; i++)
        for (let j = 1; i + j <= 11; j++)
          for (let k = 1; i + j + k <= 12; k++) check({ [a]: i, [b]: j, [c]: k });
    }
    // extremes: all white, all black, black + white, and 4-pigment mixes
    check({ white: 12 });
    check({ black: 12 });
    check({ white: 6, black: 6 });
    check({ deepSea: 3, lemon: 3, white: 3, black: 3 });
    expect(checked).toBeGreaterThan(1000);
    console.log('NaN sweep mixes checked:', checked);
  });
});
