import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  ciede2000, hexToSrgb, labHue, labToSrgb, linearRgbToLab, srgbHue, srgbToHex, srgbToLab, srgbToLinear,
  linearToSrgb, labToLinearRgb, xyzToLab, type Lab,
} from '../src/color';

describe('sRGB transfer functions', () => {
  it('maps 0 and 1 to themselves', () => {
    expect(srgbToLinear({ r: 0, g: 0, b: 0 })).toEqual({ r: 0, g: 0, b: 0 });
    const w = srgbToLinear({ r: 1, g: 1, b: 1 });
    expect(w.r).toBeCloseTo(1, 12);
  });
  it('round-trips every 8-bit value', () => {
    for (let i = 0; i <= 255; i++) {
      const c = i / 255;
      const back = linearToSrgb(srgbToLinear({ r: c, g: c, b: c })).r;
      expect(back).toBeCloseTo(c, 10);
    }
  });
});

describe('CIELAB', () => {
  it('white is L*=100, a*=b*=0 and black is L*=0', () => {
    const w = srgbToLab(hexToSrgb('#ffffff'));
    expect(w.L).toBeCloseTo(100, 3);
    expect(w.a).toBeCloseTo(0, 3);
    expect(w.b).toBeCloseTo(0, 3);
    expect(srgbToLab(hexToSrgb('#000000')).L).toBeCloseTo(0, 6);
  });

  it('matches known sRGB -> Lab values (D65)', () => {
    // Reference values computed with the standard sRGB/D65 matrices.
    const cases: [string, [number, number, number]][] = [
      ['#ff0000', [53.2408, 80.0925, 67.2032]],
      ['#00ff00', [87.7347, -86.1827, 83.1793]],
      ['#0000ff', [32.2970, 79.1875, -107.8602]],
      ['#808080', [53.5850, 0, 0]],
    ];
    for (const [hex, [L, a, b]] of cases) {
      const lab = srgbToLab(hexToSrgb(hex));
      expect(lab.L).toBeCloseTo(L, 3);
      expect(lab.a).toBeCloseTo(a, 3);
      expect(lab.b).toBeCloseTo(b, 3);
    }
  });

  it('sRGB -> Lab -> sRGB round-trip error < 0.5 (in 8-bit channel units)', () => {
    let maxErr = 0;
    for (let r = 0; r <= 255; r += 5)
      for (let g = 0; g <= 255; g += 5)
        for (let b = 0; b <= 255; b += 5) {
          const c = { r: r / 255, g: g / 255, b: b / 255 };
          const back = labToSrgb(srgbToLab(c));
          maxErr = Math.max(maxErr, Math.abs(back.r - c.r) * 255, Math.abs(back.g - c.g) * 255, Math.abs(back.b - c.b) * 255);
        }
    expect(maxErr).toBeLessThan(0.5);
  });

  it('Lab -> sRGB -> Lab round-trip error < 0.5 for in-gamut colors', () => {
    let maxErr = 0;
    let inGamut = 0;
    for (let L = 0; L <= 100; L += 4)
      for (let a = -100; a <= 100; a += 5)
        for (let b = -100; b <= 100; b += 5) {
          const lab = { L, a, b };
          const lin = labToLinearRgb(lab);
          if ([lin.r, lin.g, lin.b].some((v) => v < 0 || v > 1)) continue;
          inGamut++;
          const chk = srgbToLab(linearToSrgb(lin));
          maxErr = Math.max(maxErr, Math.abs(chk.L - L), Math.abs(chk.a - a), Math.abs(chk.b - b));
        }
    expect(inGamut).toBeGreaterThan(1000);
    expect(maxErr).toBeLessThan(0.5);
  });

  it('XYZ of D65 white gives L*=100', () => {
    expect(xyzToLab({ x: 0.95047, y: 1, z: 1.08883 }).L).toBeCloseTo(100, 9);
  });

  it('hex helpers round-trip', () => {
    expect(srgbToHex(hexToSrgb('#3a8fd6'))).toBe('#3a8fd6');
    expect(srgbToHex(hexToSrgb('#abc'))).toBe('#aabbcc');
    expect(() => hexToSrgb('nope')).toThrow();
  });

  it('hue helpers: Lab hue and HSL hue of pure green', () => {
    expect(labHue(srgbToLab(hexToSrgb('#00ff00')))).toBeGreaterThan(120);
    expect(labHue(srgbToLab(hexToSrgb('#00ff00')))).toBeLessThan(145);
    expect(srgbHue(hexToSrgb('#00ff00'))).toBeCloseTo(120, 6);
    expect(srgbHue(hexToSrgb('#ff0000'))).toBeCloseTo(0, 6);
    expect(srgbHue(hexToSrgb('#0000ff'))).toBeCloseTo(240, 6);
    expect(labHue({ L: 50, a: -0, b: 0 })).toBe(0);
    expect(labHue({ L: 50, a: 0, b: 0 })).toBe(0);
    const tiny = labHue({ L: 50, a: 1, b: -1e-18 });
    expect(tiny).toBeGreaterThanOrEqual(0);
    expect(tiny).toBeLessThan(360);
  });

  it('linear reflectance converts to Lab consistently', () => {
    const lab = linearRgbToLab({ r: 0.5, g: 0.5, b: 0.5 });
    expect(lab.a).toBeCloseTo(0, 3);
    expect(lab.b).toBeCloseTo(0, 3);
  });
});

describe('CIEDE2000 vs Sharma, Wu, Dalal (2005) reference data', () => {
  const text = readFileSync(new URL('./fixtures/ciede2000testdata.txt', import.meta.url), 'utf8');
  const rows = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .map((l) => l.split(/\s+/).map(Number));

  it('has the full published set of 34 pairs', () => {
    expect(rows.length).toBe(34);
    for (const r of rows) expect(r.length).toBe(7);
  });

  it.each(rows.map((r, i) => [i + 1, r] as const))('pair %i matches within 0.0001', (_i, r) => {
    const c1: Lab = { L: r[0], a: r[1], b: r[2] };
    const c2: Lab = { L: r[3], a: r[4], b: r[5] };
    const expected = r[6];
    expect(Math.abs(ciede2000(c1, c2) - expected)).toBeLessThanOrEqual(0.0001);
    // symmetric
    expect(Math.abs(ciede2000(c2, c1) - expected)).toBeLessThanOrEqual(0.0001);
  });

  it('is zero for identical colors', () => {
    expect(ciede2000({ L: 40, a: 10, b: -20 }, { L: 40, a: 10, b: -20 })).toBe(0);
  });
});
