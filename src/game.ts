/**
 * Play-state rules for one painting (M3): selection, palette dabs, undo,
 * clear, and one apply per patch. Pure data, no DOM, so it is unit-testable.
 */
import { ciede2000, linearRgbToLab, srgbToHex } from './color';
import type { Painting } from './generator';
import { MAX_DABS, getPigment, mixLinear, mixSrgb, totalDabs, type Dab } from './mix';
import { scorePatch, meanScore, type PatchResult } from './scoring';
import { NUDGES_PER_DAY, nudgeFor, type Nudge } from './nudge';

export interface AppliedPatch {
  /** The player's mix, as pigment id -> dab count. */
  mix: Record<string, number>;
  /** The mix color as displayed. */
  hex: string;
  result: PatchResult;
}

export interface GameState {
  painting: Painting;
  /** Selected patch, 0-based. */
  selected: number;
  /** Dabs on the palette, in the order they were added (each entry one dab). */
  dabs: string[];
  /** Applied patches by patch index; null while unapplied. */
  applied: (AppliedPatch | null)[];
  /** Nudges used on this painting (max NUDGES_PER_DAY). */
  nudgesUsed: number;
}

export type ApplyOutcome =
  | { ok: true; index: number; applied: AppliedPatch }
  | { ok: false; reason: 'already-applied' | 'empty' | 'needs-confirm' };

export function createGame(painting: Painting): GameState {
  return { painting, selected: 0, dabs: [], applied: painting.patches.map(() => null), nudgesUsed: 0 };
}

export function isComplete(g: GameState): boolean {
  return g.applied.every((a) => a !== null);
}

export function appliedCount(g: GameState): number {
  return g.applied.filter((a) => a !== null).length;
}

/** Selects patch i (0-based). Returns false if out of range. */
export function selectPatch(g: GameState, i: number): boolean {
  if (!Number.isInteger(i) || i < 0 || i >= g.painting.patches.length) return false;
  g.selected = i;
  return true;
}

/** Pigments the player may dab today: the day's 6 plus White and Black. */
export function dayPalette(g: GameState): string[] {
  return [...g.painting.pigments, 'white', 'black'];
}

export function addDab(g: GameState, pigment: string): boolean {
  if (!dayPalette(g).includes(pigment)) return false;
  if (g.dabs.length >= MAX_DABS) return false;
  g.dabs.push(pigment);
  return true;
}

export function undoDab(g: GameState): boolean {
  return g.dabs.pop() !== undefined;
}

export function clearDabs(g: GameState): boolean {
  if (g.dabs.length === 0) return false;
  g.dabs = [];
  return true;
}

/** Palette dabs as a recipe in pool order. */
export function dabRecipe(dabs: readonly string[]): Dab[] {
  const counts = new Map<string, number>();
  for (const id of dabs) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts.entries()]
    .map(([pigment, count]) => ({ pigment, count }))
    .sort((a, b) => a.pigment.localeCompare(b.pigment));
}

export function mixHex(dabs: readonly string[]): string | null {
  if (dabs.length === 0) return null;
  return srgbToHex(mixSrgb(dabRecipe(dabs)));
}

/**
 * Applies the palette mix to the selected patch. Each patch can be applied
 * only once; a repeat (e.g. a fast double tap) returns 'already-applied'
 * and changes nothing. Mixes of fewer than 2 dabs need confirmed = true.
 */
export function applyMix(g: GameState, confirmed = false): ApplyOutcome {
  const i = g.selected;
  if (g.applied[i] !== null) return { ok: false, reason: 'already-applied' };
  if (g.dabs.length === 0) return { ok: false, reason: 'empty' };
  if (g.dabs.length < 2 && !confirmed) return { ok: false, reason: 'needs-confirm' };
  const patch = g.painting.patches[i];
  const recipe = dabRecipe(g.dabs);
  const mixLab = linearRgbToLab(mixLinear(recipe));
  const mix: Record<string, number> = {};
  for (const d of recipe) mix[d.pigment] = d.count;
  const applied: AppliedPatch = {
    mix,
    hex: srgbToHex(mixSrgb(recipe)),
    result: scorePatch(mixLab, patch.target.lab, totalDabs(recipe), patch.target.dabs),
  };
  g.applied[i] = applied;
  return { ok: true, index: i, applied };
}

/** Delta between a mix and a target, exposed for tests. */
export function mixDeltaE(dabs: readonly string[], target: Parameters<typeof ciede2000>[1]): number {
  return ciede2000(linearRgbToLab(mixLinear(dabRecipe(dabs))), target);
}

export function dailyScore(g: GameState): number | null {
  if (!isComplete(g)) return null;
  return meanScore(g.applied.map((a) => a!.result.score));
}

export function pigmentName(id: string): string {
  return getPigment(id).name;
}

/** Nudges still available on this painting. */
export function nudgesLeft(g: GameState): number {
  return Math.max(0, NUDGES_PER_DAY - g.nudgesUsed);
}

/** True when a nudge can be used now: mix on the palette, patch not applied, nudges left. */
export function canNudge(g: GameState): boolean {
  return g.dabs.length > 0 && g.applied[g.selected] === null && nudgesLeft(g) > 0;
}

/** Uses one nudge on the current mix vs the selected patch's target. Returns null when not allowed. */
export function useNudge(g: GameState): Nudge | null {
  if (!canNudge(g)) return null;
  g.nudgesUsed++;
  const mix = linearRgbToLab(mixLinear(dabRecipe(g.dabs)));
  return nudgeFor(mix, g.painting.patches[g.selected].target.lab);
}

/** Lab of an applied (or any) mix, for the optional delta readout. */
export function mixLab(mix: Record<string, number>) {
  return linearRgbToLab(mixLinear(Object.entries(mix).map(([pigment, count]) => ({ pigment, count }))));
}
