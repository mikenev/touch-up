/**
 * Simplified Kubelka–Munk paint mixing (design §4.2).
 *
 * A mix is a list of dabs, each dab one unit of one pigment. Per band
 * (linear R, G, B) the mix takes the dab-weighted average of each pigment's
 * absorption K and scattering S, then
 *   R = 1 + K/S - sqrt((K/S)^2 + 2 K/S)
 * which is the reflectance of an opaque paint layer. R is linear light and is
 * gamma-encoded to sRGB for display.
 */
import { linearToSrgb, type LinearRGB, type SRGB } from './color';
import pigmentData from '../data/pigments.json';

export interface Pigment {
  id: string;
  name: string;
  kind: 'pigment' | 'white' | 'black';
  /** Hue family used by the daily pigment picker (see pigments.ts). */
  category: string;
  /** Absorption per band [R, G, B], >= 0. */
  k: [number, number, number];
  /** Scattering per band [R, G, B], > 0. */
  s: [number, number, number];
}

export interface Dab {
  pigment: string;
  count: number;
}

export const MIN_DABS = 1;
export const MAX_DABS = 12;

/** Validates pigment data: finite K >= 0 and finite S > 0 in every band. */
export function validatePigments(list: Pigment[]): void {
  const ids = new Set<string>();
  for (const p of list) {
    if (ids.has(p.id)) throw new Error(`Duplicate pigment id: ${p.id}`);
    ids.add(p.id);
    for (let i = 0; i < 3; i++) {
      const k = p.k[i];
      const s = p.s[i];
      if (!Number.isFinite(k) || k < 0) throw new Error(`Pigment ${p.id}: K must be finite and >= 0`);
      if (!Number.isFinite(s) || s <= 0) throw new Error(`Pigment ${p.id}: S must be finite and > 0`);
    }
  }
}

export const PIGMENTS: readonly Pigment[] = (() => {
  const list = pigmentData.pigments as Pigment[];
  validatePigments(list);
  return list;
})();

const BY_ID = new Map(PIGMENTS.map((p) => [p.id, p]));

export function getPigment(id: string): Pigment {
  const p = BY_ID.get(id);
  if (!p) throw new Error(`Unknown pigment: ${id}`);
  return p;
}

/** Kubelka–Munk reflectance for a single K/S ratio. */
export function kmReflectance(kOverS: number): number {
  // Algebraically equal to 1 + x - sqrt(x^2 + 2x), rewritten to avoid
  // cancellation for large x: 1 / (1 + x + sqrt(x^2 + 2x)).
  if (!(kOverS >= 0) || !Number.isFinite(kOverS)) {
    throw new Error(`K/S must be a finite number >= 0, got ${kOverS}`);
  }
  const x = kOverS;
  return 1 / (1 + x + Math.sqrt(x * x + 2 * x));
}

/** Total dab count of a recipe. */
export function totalDabs(dabs: readonly Dab[]): number {
  return dabs.reduce((n, d) => n + d.count, 0);
}

/**
 * Mix dabs into a linear reflectance per band.
 * Throws if the recipe is empty, has a non-integer or negative count,
 * names an unknown pigment, or totals less than 1 or more than 12 dabs.
 */
export function mixLinear(dabs: readonly Dab[]): LinearRGB {
  let total = 0;
  const k = [0, 0, 0];
  const s = [0, 0, 0];
  for (const d of dabs) {
    if (!Number.isInteger(d.count) || d.count < 0) {
      throw new Error(`Dab count must be a non-negative integer, got ${d.count}`);
    }
    const p = getPigment(d.pigment);
    if (d.count === 0) continue;
    total += d.count;
    for (let i = 0; i < 3; i++) {
      k[i] += d.count * p.k[i];
      s[i] += d.count * p.s[i];
    }
  }
  if (total < MIN_DABS || total > MAX_DABS) {
    throw new Error(`A mix needs ${MIN_DABS}-${MAX_DABS} dabs, got ${total}`);
  }
  const r = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    // S is > 0 for every pigment in every band, so the weighted S is > 0.
    r[i] = kmReflectance(k[i] / s[i]);
  }
  return { r: r[0], g: r[1], b: r[2] };
}

/** Mix dabs into an sRGB color (0..1 per channel). */
export function mixSrgb(dabs: readonly Dab[]): SRGB {
  return linearToSrgb(mixLinear(dabs));
}

/** Shorthand: build a recipe from a record of pigment id -> dab count. */
export function recipe(counts: Record<string, number>): Dab[] {
  return Object.entries(counts).map(([pigment, count]) => ({ pigment, count }));
}
