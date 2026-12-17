/** Scoring (design 4.4): CIEDE2000 distance, patch score, visibility rating, efficiency bonus. */
import { ciede2000, type Lab } from './color';

export type Visibility = 'Invisible' | 'Museum-grade' | 'Close look only' | 'Noticeable' | 'Obvious patch';

/** Rounds to 1 decimal without float drift. */
function round1(v: number): number {
  return Math.round(v * 10 + 1e-9) / 10;
}

/** Patch score before the efficiency bonus: clamp(100 - dE * 4, 0, 100), 1 decimal. */
export function baseScore(deltaE: number): number {
  return round1(Math.min(100, Math.max(0, 100 - deltaE * 4)));
}

export function visibilityOf(deltaE: number): Visibility {
  if (deltaE < 1) return 'Invisible';
  if (deltaE < 3) return 'Museum-grade';
  if (deltaE < 6) return 'Close look only';
  if (deltaE < 12) return 'Noticeable';
  return 'Obvious patch';
}

export interface PatchResult {
  deltaE: number;
  /** Score before the bonus. */
  base: number;
  /** +2 when the player used no more dabs than the stored recipe and the base score is >= 90. */
  bonus: number;
  /** base + bonus, capped at 100. */
  score: number;
  visibility: Visibility;
}

export function scorePatch(mix: Lab, target: Lab, mixDabs: number, recipeDabs: number): PatchResult {
  const deltaE = ciede2000(mix, target);
  const base = baseScore(deltaE);
  const bonus = mixDabs <= recipeDabs && base >= 90 ? 2 : 0;
  return { deltaE, base, bonus, score: Math.min(100, base + bonus), visibility: visibilityOf(deltaE) };
}

/** Daily score: mean of the patch scores, 1 decimal. */
export function meanScore(scores: readonly number[]): number {
  if (scores.length === 0) return 0;
  return round1(scores.reduce((s, v) => s + v, 0) / scores.length);
}

export type Rank = 'Master Restorer' | 'Conservator' | 'Senior Assistant' | 'Studio Assistant' | 'Apprentice';

export function rankFor(score: number): Rank {
  if (score >= 97) return 'Master Restorer';
  if (score >= 90) return 'Conservator';
  if (score >= 80) return 'Senior Assistant';
  if (score >= 65) return 'Studio Assistant';
  return 'Apprentice';
}
