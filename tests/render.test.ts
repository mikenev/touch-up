import { describe, expect, it } from 'vitest';
import { ciede2000, hexToSrgb, linearRgbToLab, srgbToLinear } from '../src/color';
import { addDays } from '../src/daily';
import { generateDaily, generatePractice } from '../src/generator';
import { clearRadius, patchEdge, renderPainting, scaleLuminance, surroundSamples, textureFactor } from '../src/render';
import { hashBytes } from '../src/rng';

const rgbOf = (hex: string) => {
  const c = hexToSrgb(hex);
  return [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)];
};

describe('rendering', () => {
  it('renders the same pixels twice', () => {
    const p = generateDaily('2026-12-17');
    expect(hashBytes(renderPainting(p))).toBe(hashBytes(renderPainting(generateDaily('2026-12-17'))));
    expect(hashBytes(renderPainting(p))).not.toBe(hashBytes(renderPainting(generateDaily('2026-12-18'))));
  });

  it('paint around every patch is exactly the target color, for 365 days', { timeout: 120000 }, () => {
    let patches = 0;
    let ringPixels = 0;
    let discPixels = 0;
    for (let i = 0; i < 365; i++) {
      const p = generateDaily(addDays('2026-12-17', i));
      const px = renderPainting(p);
      for (const pt of p.patches) {
        const [r, g, b] = rgbOf(pt.target.hex);
        // Sample ring just outside the patch.
        for (const [x, y] of surroundSamples(pt)) {
          const k = (y * p.width + x) * 4;
          expect([px[k], px[k + 1], px[k + 2]]).toEqual([r, g, b]);
          ringPixels++;
        }
        // Every pixel of the clear disc outside the patch outline.
        const cr = clearRadius(pt);
        for (let y = Math.ceil(pt.y - cr); y <= pt.y + cr; y++) {
          for (let x = Math.ceil(pt.x - cr); x <= pt.x + cr; x++) {
            const dx = x - pt.x;
            const dy = y - pt.y;
            const d = Math.hypot(dx, dy);
            if (d > cr || d <= patchEdge(pt, Math.atan2(dy, dx)) + 0.5) continue;
            const k = (y * p.width + x) * 4;
            if (px[k] !== r || px[k + 1] !== g || px[k + 2] !== b) {
              throw new Error('pixel ' + x + ',' + y + ' around patch ' + pt.index + ' on ' + p.date + ' is not the target');
            }
            discPixels++;
          }
        }
        patches++;
      }
    }
    expect(patches).toBe(365 * 5);
    expect(ringPixels).toBeGreaterThan(patches * 200);
    expect(discPixels).toBeGreaterThan(patches * 1000);
  });

  it('repaired mode fills each patch with the target', () => {
    const p = generatePractice('repaired');
    const px = renderPainting(p, { repaired: true });
    for (const pt of p.patches) {
      const k = (pt.y * p.width + pt.x) * 4;
      expect([px[k], px[k + 1], px[k + 2]]).toEqual(rgbOf(pt.target.hex));
    }
  });

  it('every pixel is opaque', () => {
    const px = renderPainting(generateDaily('2026-12-20'));
    for (let i = 3; i < px.length; i += 4) if (px[i] !== 255) throw new Error('transparent pixel at ' + (i >> 2));
  });
});

describe('brush texture is luminance-only and subtle', () => {
  it('factor stays within the amplitude', () => {
    const p = generateDaily('2026-12-17');
    let lo = 2;
    let hi = 0;
    for (let y = 0; y < p.height; y += 3)
      for (let x = 0; x < p.width; x += 3) {
        const f = textureFactor(p, x, y);
        lo = Math.min(lo, f);
        hi = Math.max(hi, f);
      }
    expect(lo).toBeGreaterThanOrEqual(1 - p.texture.amp);
    expect(hi).toBeLessThanOrEqual(1 + p.texture.amp);
  });

  it('does not shift chromaticity or hue', () => {
    // Scaling linear RGB equally keeps CIE xy chromaticity; only 8-bit rounding can move it.
    let worstXy = 0;
    let worstChromaDe = 0;
    let worstDe = 0;
    const levels = [20, 35, 50, 65, 80, 95, 110, 125, 140, 155, 170, 185, 200, 215, 230, 245, 250, 255];
    for (const r of levels)
      for (const g of levels)
        for (const b of levels)
          for (const f of [0.95, 0.97, 1.03, 1.05]) {
            const base: [number, number, number] = [r, g, b];
            const out = scaleLuminance(base, f);
            const xy = (c: number[]) => {
              const l = srgbToLinear({ r: c[0] / 255, g: c[1] / 255, b: c[2] / 255 });
              const X = 0.4124564 * l.r + 0.3575761 * l.g + 0.1804375 * l.b;
              const Y = 0.2126729 * l.r + 0.7151522 * l.g + 0.072175 * l.b;
              const Z = 0.0193339 * l.r + 0.119192 * l.g + 0.9503041 * l.b;
              return [X / (X + Y + Z), Y / (X + Y + Z)];
            };
            const a = xy(base);
            const c = xy(out);
            worstXy = Math.max(worstXy, Math.hypot(a[0] - c[0], a[1] - c[1]));
            const la = linearRgbToLab(srgbToLinear({ r: r / 255, g: g / 255, b: b / 255 }));
            const lb = linearRgbToLab(srgbToLinear({ r: out[0] / 255, g: out[1] / 255, b: out[2] / 255 }));
            // Color difference with lightness taken out: what is left is chroma/hue shift.
            worstChromaDe = Math.max(worstChromaDe, ciede2000(la, { L: la.L, a: lb.a, b: lb.b }));
            worstDe = Math.max(worstDe, ciede2000(la, lb));
          }
    console.log('texture: worst xy shift ' + worstXy.toFixed(4) + ', worst chroma/hue-only dE00 ' + worstChromaDe.toFixed(3) + ', worst total dE00 ' + worstDe.toFixed(3));
    // The worst xy shifts are 8-bit rounding on dark colors (channel value 20).
    expect(worstXy).toBeLessThan(0.008);
    expect(worstChromaDe).toBeLessThan(1.2);
    expect(worstDe).toBeLessThan(2.5);
  });
});

describe('texture in the rendered painting', () => {
  it('changes lightness only, and leaves the clear discs untouched', { timeout: 60000 }, () => {
    let changed = 0;
    let worstChroma = 0;
    for (let i = 0; i < 10; i++) {
      const p = generateDaily(addDays('2026-12-17', i * 3));
      const plain = renderPainting(p, { noTexture: true });
      const tex = renderPainting(p);
      for (let y = 0; y < p.height; y++)
        for (let x = 0; x < p.width; x++) {
          const k = (y * p.width + x) * 4;
          if (plain[k] === tex[k] && plain[k + 1] === tex[k + 1] && plain[k + 2] === tex[k + 2]) continue;
          // Pixels inside a clear disc must never be touched by the texture.
          for (const pt of p.patches) expect(Math.hypot(x - pt.x, y - pt.y) > clearRadius(pt)).toBe(true);
          changed++;
          if (changed % 7 !== 0) continue; // sample the chroma check
          const la = linearRgbToLab(srgbToLinear({ r: plain[k] / 255, g: plain[k + 1] / 255, b: plain[k + 2] / 255 }));
          const lb = linearRgbToLab(srgbToLinear({ r: tex[k] / 255, g: tex[k + 1] / 255, b: tex[k + 2] / 255 }));
          worstChroma = Math.max(worstChroma, ciede2000(la, { L: la.L, a: lb.a, b: lb.b }));
        }
    }
    console.log('rendered texture: ' + changed + ' pixels changed, worst chroma/hue-only dE00 ' + worstChroma.toFixed(3));
    expect(changed).toBeGreaterThan(10 * 600 * 400 * 0.3);
    expect(worstChroma).toBeLessThan(1.2);
  });
});

describe('performance', () => {
  it('generation takes < 50 ms (median and max over a year)', { timeout: 120000 }, () => {
    for (let i = 0; i < 20; i++) renderPainting(generateDaily(addDays('2025-01-01', i))); // warm up
    const gen: number[] = [];
    const total: number[] = [];
    for (let i = 0; i < 365; i++) {
      const d = addDays('2026-12-17', i);
      const t0 = performance.now();
      const p = generateDaily(d);
      const t1 = performance.now();
      renderPainting(p);
      const t2 = performance.now();
      gen.push(t1 - t0);
      total.push(t2 - t0);
    }
    const stats = (a: number[]) => {
      const s = a.slice().sort((x, y) => x - y);
      return { median: s[s.length >> 1], p95: s[Math.floor(s.length * 0.95)], max: s[s.length - 1] };
    };
    const g = stats(gen);
    const t = stats(total);
    console.log(
      'generate: median ' + g.median.toFixed(2) + ' ms, max ' + g.max.toFixed(2) + ' ms; ' +
      'generate + render: median ' + t.median.toFixed(2) + ' ms, p95 ' + t.p95.toFixed(2) + ' ms, max ' + t.max.toFixed(2) + ' ms',
    );
    expect(g.max).toBeLessThan(50);
    expect(t.median).toBeLessThan(50);
    expect(t.p95).toBeLessThan(50);
  });
});
