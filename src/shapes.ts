/** Painting geometry: shape types and signed distance (negative = inside, in px). */

export type ShapeGeom =
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number }
  | { kind: 'hill'; cx: number; cy: number; rx: number; ry: number }
  | { kind: 'rect'; cx: number; cy: number; hw: number; hh: number; r: number }
  | { kind: 'blob'; cx: number; cy: number; r: number; harm: number[] }
  /** Polygon (convex or simple) with flat absolute [x0, y0, x1, y1, ...] points; cx/cy is a reference point. */
  | { kind: 'poly'; cx: number; cy: number; pts: number[] };

export type ShapeKind = ShapeGeom['kind'];

/** Blob outline: r * (1 + sum amp_i * sin((i + 2) * theta + phase_i)); harm = [amp0, phase0, amp1, phase1, ...]. */
export function blobRadius(r: number, harm: readonly number[], theta: number): number {
  let m = 1;
  for (let i = 0; i + 1 < harm.length; i += 2) m += harm[i] * Math.sin((i / 2 + 2) * theta + harm[i + 1]);
  return r * m;
}

export function blobMaxRadius(r: number, harm: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < harm.length; i += 2) s += Math.abs(harm[i]);
  return r * (1 + s);
}

/** Approximate signed distance from (x, y) to the shape's edge. */
export function shapeDistance(s: ShapeGeom, x: number, y: number): number {
  switch (s.kind) {
    case 'ellipse':
    case 'hill': {
      const ex = (x - s.cx) / s.rx;
      const ey = (y - s.cy) / s.ry;
      const k = Math.sqrt(ex * ex + ey * ey);
      return (k - 1) * Math.min(s.rx, s.ry);
    }
    case 'rect': {
      const qx = Math.abs(x - s.cx) - (s.hw - s.r);
      const qy = Math.abs(y - s.cy) - (s.hh - s.r);
      const ox = Math.max(qx, 0);
      const oy = Math.max(qy, 0);
      const outside = Math.sqrt(ox * ox + oy * oy);
      return outside + Math.min(Math.max(qx, qy), 0) - s.r;
    }
    case 'blob': {
      const dx = x - s.cx;
      const dy = y - s.cy;
      return Math.sqrt(dx * dx + dy * dy) - blobRadius(s.r, s.harm, Math.atan2(dy, dx));
    }
    case 'poly':
      return polyDistance(s.pts, x, y);
  }
}

/** Exact signed distance to a simple polygon (negative inside). */
export function polyDistance(pts: readonly number[], x: number, y: number): number {
  const n = pts.length / 2;
  let best = Infinity;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = pts[j * 2];
    const ay = pts[j * 2 + 1];
    const bx = pts[i * 2];
    const by = pts[i * 2 + 1];
    const ex = bx - ax;
    const ey = by - ay;
    const len2 = ex * ex + ey * ey;
    const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * ex + (y - ay) * ey) / len2)) : 0;
    const dx = x - (ax + ex * t);
    const dy = y - (ay + ey * t);
    best = Math.min(best, dx * dx + dy * dy);
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  const d = Math.sqrt(best);
  return inside ? -d : d;
}

export interface Box { x0: number; y0: number; x1: number; y1: number }

/** Axis-aligned bounds of the shape, padded by pad px. */
export function shapeBounds(s: ShapeGeom, pad = 0): Box {
  let hw: number;
  let hh: number;
  switch (s.kind) {
    case 'ellipse':
    case 'hill':
      hw = s.rx;
      hh = s.ry;
      break;
    case 'rect':
      hw = s.hw;
      hh = s.hh;
      break;
    case 'blob':
      hw = hh = blobMaxRadius(s.r, s.harm);
      break;
    case 'poly': {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < s.pts.length; i += 2) {
        x0 = Math.min(x0, s.pts[i]);
        x1 = Math.max(x1, s.pts[i]);
        y0 = Math.min(y0, s.pts[i + 1]);
        y1 = Math.max(y1, s.pts[i + 1]);
      }
      return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
    }
  }
  return { x0: s.cx - hw - pad, y0: s.cy - hh - pad, x1: s.cx + hw + pad, y1: s.cy + hh + pad };
}

export function boxesOverlap(a: Box, b: Box): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

export function clipBox(b: Box, w: number, h: number): Box {
  return { x0: Math.max(0, b.x0), y0: Math.max(0, b.y0), x1: Math.min(w, b.x1), y1: Math.min(h, b.y1) };
}
