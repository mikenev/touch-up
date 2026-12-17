/**
 * Software renderer for a generated painting. It writes RGBA bytes directly
 * (no canvas drawing calls), so the pixels are the same in every browser and
 * in Node, and the paint around each patch is exactly the target color.
 */
import { hexToSrgb, linearToSrgbChannel, srgbToLinearChannel } from './color';
import { CLEAR_MARGIN, type Painting, type Patch, type TextureSpec } from './generator';
import { clipBox, shapeBounds, shapeDistance } from './shapes';

export interface RenderOptions {
  /** Fill each patch with its target color instead of bare canvas. */
  repaired?: boolean;
  /** Skip the brush texture (for tests and comparisons). */
  noTexture?: boolean;
  /**
   * Per-patch fill (hex), by patch index. A string paints the patch with that
   * color, null leaves it bare. Overrides 'repaired'. Used by the game to
   * paint applied patches with the player's mix, and while comparing.
   */
  fills?: readonly (string | null)[];
}

type RGB = [number, number, number];

const LIN = new Float64Array(256);
for (let i = 0; i < 256; i++) LIN[i] = srgbToLinearChannel(i / 255);
const ENC_SIZE = 4096;
const ENC = new Uint8Array(ENC_SIZE + 1);
for (let i = 0; i <= ENC_SIZE; i++) ENC[i] = Math.round(linearToSrgbChannel(i / ENC_SIZE) * 255);

function hexRgb(hex: string): RGB {
  const c = hexToSrgb(hex);
  return [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)];
}

function put(buf: Uint8ClampedArray, w: number, x: number, y: number, c: RGB, a: number): void {
  const i = (y * w + x) * 4;
  if (a >= 1) {
    buf[i] = c[0];
    buf[i + 1] = c[1];
    buf[i + 2] = c[2];
  } else if (a > 0) {
    buf[i] = Math.round(c[0] * a + buf[i] * (1 - a));
    buf[i + 1] = Math.round(c[1] * a + buf[i + 1] * (1 - a));
    buf[i + 2] = Math.round(c[2] * a + buf[i + 2] * (1 - a));
  }
  buf[i + 3] = 255;
}

function hash3(a: number, b: number, seed: number): number {
  let h = Math.imul(a, 0x27d4eb2d) ^ Math.imul(b, 0x165667b1) ^ seed;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Brush-stroke luminance factor at (x, y): short strokes along the texture
 * angle plus fine bristle lines. The factor scales linear R, G and B equally,
 * so it changes lightness only, never the chromaticity.
 */
export function textureFactor(p: Painting, x: number, y: number): number {
  return new StrokeTexture(p.texture).factor(x, y);
}

/** Evaluates the brush texture, caching the per-stroke hashes along a scanline. */
class StrokeTexture {
  private readonly c: number;
  private readonly s: number;
  private readonly rowOff = new Map<number, number>();
  private lastRow = NaN;
  private lastOff = 0;
  private lastStrokeKey = NaN;
  private lastStroke = 0;
  private lastBristleKey = NaN;
  private lastBristle = 0;

  constructor(private readonly t: TextureSpec) {
    this.c = Math.cos(t.angle);
    this.s = Math.sin(t.angle);
  }

  factor(x: number, y: number): number {
    const t = this.t;
    const u = x * this.c + y * this.s;
    const v = -x * this.s + y * this.c;
    const row = Math.floor(v / 5);
    let off = this.lastOff;
    if (row !== this.lastRow) {
      let o = this.rowOff.get(row);
      if (o === undefined) {
        o = hash3(row, 7, t.seed) * 40;
        this.rowOff.set(row, o);
      }
      this.lastRow = row;
      this.lastOff = off = o;
    }
    const seg = Math.floor((u + off) / 36);
    const sk = row * 100003 + seg;
    if (sk !== this.lastStrokeKey) {
      this.lastStrokeKey = sk;
      this.lastStroke = hash3(row, seg, t.seed) - 0.5;
    }
    const br = Math.floor(v * 0.9);
    const bc = Math.floor((u + off) / 9);
    const bk = br * 100003 + bc;
    if (bk !== this.lastBristleKey) {
      this.lastBristleKey = bk;
      this.lastBristle = hash3(br, bc, t.seed ^ 0x5bd1e995) - 0.5;
    }
    return 1 + t.amp * (this.lastStroke * 1.4 + this.lastBristle * 0.6);
  }
}

/**
 * Scales the linear R, G and B of the pixel at byte offset i by the same
 * factor f, in place. If that would clip a channel at 1, f is lowered so the
 * brightest channel just reaches 1; clipping one channel would shift the hue.
 */
export function scaleLuminanceAt(buf: Uint8ClampedArray, i: number, f: number): void {
  const r = LIN[buf[i]];
  const g = LIN[buf[i + 1]];
  const b = LIN[buf[i + 2]];
  const max = r > g ? (r > b ? r : b) : g > b ? g : b;
  if (max * f > 1) f = 1 / max;
  buf[i] = ENC[(r * f * ENC_SIZE + 0.5) | 0];
  buf[i + 1] = ENC[(g * f * ENC_SIZE + 0.5) | 0];
  buf[i + 2] = ENC[(b * f * ENC_SIZE + 0.5) | 0];
}

/** Applies a luminance-only factor to an 8-bit sRGB pixel (same code path as the renderer). */
export function scaleLuminance(c: RGB, f: number): RGB {
  const px = new Uint8ClampedArray([c[0], c[1], c[2], 255]);
  scaleLuminanceAt(px, 0, f);
  return [px[0], px[1], px[2]];
}

/** Radius of the patch outline at an angle. */
export function patchEdge(patch: Patch, theta: number): number {
  const n = patch.profile.length;
  let t = (theta / (Math.PI * 2)) * n;
  t = ((t % n) + n) % n;
  const i = Math.floor(t);
  const f = t - i;
  const m = patch.profile[i] * (1 - f) + patch.profile[(i + 1) % n] * f;
  return patch.radius * m;
}

/** Radius of the clean, untextured disc around a patch. */
export function clearRadius(patch: Patch): number {
  return patch.radius + CLEAR_MARGIN;
}

/**
 * Pixel coordinates in the ring just outside a patch, where the paint must be
 * exactly the target color. All of them lie inside the clear disc.
 */
export function surroundSamples(patch: Patch): [number, number][] {
  const out: [number, number][] = [];
  for (let d = patch.radius + 2; d <= patch.radius + CLEAR_MARGIN - 2; d += 2) {
    for (let k = 0; k < 48; k++) {
      const th = (k / 48) * Math.PI * 2;
      out.push([Math.round(patch.x + Math.cos(th) * d), Math.round(patch.y + Math.sin(th) * d)]);
    }
  }
  return out;
}

const CANVAS: RGB = [196, 190, 178];
const RIM: RGB = [96, 90, 82];
const CRACK: RGB = [74, 68, 62];

export function renderPainting(p: Painting, opts: RenderOptions = {}): Uint8ClampedArray {
  const w = p.width;
  const h = p.height;
  const buf = new Uint8ClampedArray(w * h * 4);

  // Horizon bands, top to bottom; each covers from its wavy top edge down.
  // A band only needs to be painted down to where the next band fully covers it.
  p.bands.forEach((b, bi) => {
    const c = hexRgb(b.fill.hex);
    const next = p.bands[bi + 1];
    const yEnd = next ? Math.min(h, Math.max(0, Math.ceil(next.y + Math.abs(next.amp) + 2))) : h;
    for (let x = 0; x < w; x++) {
      const yb = b.y + b.amp * Math.sin(x * b.freq + b.phase);
      const y0 = Math.max(0, Math.floor(yb - 1));
      for (let y = y0; y < yEnd; y++) put(buf, w, x, y, c, Math.min(1, Math.max(0, y - yb + 0.5)));
    }
  });

  // Filler and anchor shapes.
  for (const s of p.shapes) {
    const c = hexRgb(s.fill.hex);
    const box = clipBox(shapeBounds(s.geom, s.feather + 1), w, h);
    const half = s.feather / 2;
    for (let y = Math.floor(box.y0); y < Math.ceil(box.y1); y++) {
      for (let x = Math.floor(box.x0); x < Math.ceil(box.x1); x++) {
        const d = shapeDistance(s.geom, x, y);
        if (d >= half) continue;
        put(buf, w, x, y, c, d <= -half ? 1 : 0.5 - d / s.feather);
      }
    }
  }

  // Brush texture (luminance only), kept off the clear disc around each patch.
  if (!opts.noTexture) {
    const tex = new StrokeTexture(p.texture);
    for (let y = 0; y < h; y++) {
      // Spans of this row inside a clear disc, sorted by x.
      const spans: number[] = [];
      for (const pt of p.patches) {
        const cr = clearRadius(pt);
        const dy = y - pt.y;
        if (dy * dy > cr * cr) continue;
        const half = Math.sqrt(cr * cr - dy * dy);
        spans.push(Math.ceil(pt.x - half), Math.floor(pt.x + half));
      }
      for (let x = 0; x < w; x++) {
        let skip = false;
        for (let k = 0; k < spans.length; k += 2) {
          if (x >= spans[k] && x <= spans[k + 1]) {
            skip = true;
            break;
          }
        }
        if (skip) continue;
        scaleLuminanceAt(buf, (y * w + x) * 4, tex.factor(x, y));
      }
    }
  }

  // Patches: bare canvas with a dark flaked rim and cracks, or the repair.
  p.patches.forEach((pt, pi) => {
    const inside = new Set<number>();
    const fill = opts.fills ? opts.fills[pi] : opts.repaired ? pt.target.hex : null;
    const fillRgb = fill ? hexRgb(fill) : null;
    for (let y = pt.y - pt.radius; y <= pt.y + pt.radius; y++) {
      for (let x = pt.x - pt.radius; x <= pt.x + pt.radius; x++) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const dx = x - pt.x;
        const dy = y - pt.y;
        const dist = Math.hypot(dx, dy);
        const edge = patchEdge(pt, Math.atan2(dy, dx));
        if (dist > edge) continue;
        inside.add(y * w + x);
        if (fillRgb) {
          put(buf, w, x, y, fillRgb, 1);
        } else if (edge - dist < 2.2) {
          put(buf, w, x, y, RIM, 1);
        } else {
          const weave = ((x + y) & 3) === 0 ? -9 : ((x - y) & 3) === 0 ? -5 : 0;
          const shade = Math.round((dist / edge) * -10);
          put(buf, w, x, y, [CANVAS[0] + weave + shade, CANVAS[1] + weave + shade, CANVAS[2] + weave + shade], 1);
        }
      }
    }
    const filled = opts.fills ? !!opts.fills[pi] : !!opts.repaired;
    if (!filled) {
      for (const crack of pt.cracks) {
        for (let k = 0; k + 1 < crack.length; k += 2) {
          const x = pt.x + crack[k];
          const y = pt.y + crack[k + 1];
          if (inside.has(y * w + x)) put(buf, w, x, y, CRACK, 1);
        }
      }
    }
  });
  return buf;
}
