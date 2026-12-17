/** Pigment pool helpers and the daily pigment picker (design 4.1). */
import { PIGMENTS, getPigment, type Pigment } from './mix';
import type { Rng } from './rng';

export type PigmentCategory = 'warm' | 'cool-red' | 'yellow' | 'blue' | 'green' | 'violet' | 'earth' | 'neutral';

/** The 12 chromatic pigments, in display order. */
export const CHROMATIC: readonly Pigment[] = PIGMENTS.filter((p) => p.kind === 'pigment');

/** Every day's set includes one of each of these. */
export const REQUIRED_CATEGORIES: readonly PigmentCategory[] = ['warm', 'blue', 'yellow', 'earth'];

export const DAILY_PIGMENT_COUNT = 6;

/** White and Black are always on the palette, on top of the day's 6. */
export const NEUTRALS: readonly string[] = ['white', 'black'];

const ORDER = new Map(PIGMENTS.map((p, i) => [p.id, i]));

export function categoryOf(id: string): PigmentCategory {
  return getPigment(id).category as PigmentCategory;
}

/** Sorts pigment ids into pool order (the 12 pigments, then White, Black). */
export function sortPigmentIds(ids: readonly string[]): string[] {
  return ids.slice().sort((a, b) => (ORDER.get(a) ?? 99) - (ORDER.get(b) ?? 99));
}

/** Picks the day's 6 pigments: one warm, one blue, one yellow, one earth, then 2 more. */
export function chooseDayPigments(rng: Rng): string[] {
  const chosen: string[] = [];
  for (const cat of REQUIRED_CATEGORIES) {
    const options = CHROMATIC.filter((p) => p.category === cat && !chosen.includes(p.id));
    chosen.push(rng.pick(options).id);
  }
  const rest = rng.shuffle(CHROMATIC.filter((p) => !chosen.includes(p.id)));
  for (const p of rest.slice(0, DAILY_PIGMENT_COUNT - chosen.length)) chosen.push(p.id);
  return sortPigmentIds(chosen);
}
