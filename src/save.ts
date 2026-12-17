/**
 * Versioned localStorage save of applied patches, so a reload mid-day keeps
 * them. M4 builds the daily lock and stats on top of this.
 */
import type { GameState, AppliedPatch } from './game';
import { hashText } from './rng';
import { NUDGES_PER_DAY } from './nudge';

export const SAVE_VERSION = 1;
const PREFIX = 'touch-up:v1:';

export interface SavedGame {
  version: number;
  key: string;
  /** Hash of every patch's recipe, to detect a changed generator without storing the solutions. */
  targets: string;
  applied: (AppliedPatch | null)[];
  /** Nudges used (added in M5; older saves have none). */
  nudges?: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function saveKey(mode: 'daily' | 'practice', id: string): string {
  return PREFIX + mode + ':' + id;
}

export function targetFingerprint(g: GameState): string {
  return hashText(g.painting.patches.map((p) => p.target.recipe.map((d) => d.pigment + d.count).join('+')).join('|'));
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function saveGame(g: GameState, key: string, storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  const data: SavedGame = { version: SAVE_VERSION, key, targets: targetFingerprint(g), applied: g.applied, nudges: g.nudgesUsed };
  try {
    storage.setItem(key, JSON.stringify(data));
  } catch {
    // Storage full or blocked: play continues without saving.
  }
}

function isApplied(a: unknown): a is AppliedPatch {
  if (!a || typeof a !== 'object') return false;
  const o = a as AppliedPatch;
  return (
    typeof o.hex === 'string' &&
    /^#[0-9a-f]{6}$/.test(o.hex) &&
    !!o.mix && typeof o.mix === 'object' &&
    Object.values(o.mix).every((n) => Number.isInteger(n) && n > 0) &&
    !!o.result && typeof o.result === 'object' &&
    typeof o.result.score === 'number' && typeof o.result.deltaE === 'number' &&
    typeof o.result.base === 'number' && typeof o.result.bonus === 'number' &&
    typeof o.result.visibility === 'string'
  );
}

/** Restores applied patches into g. Returns true if anything was restored. Corrupt or mismatched data is dropped. */
export function restoreGame(g: GameState, key: string, storage: StorageLike | null = defaultStorage()): boolean {
  if (!storage) return false;
  let raw: string | null = null;
  try {
    raw = storage.getItem(key);
  } catch {
    return false;
  }
  if (!raw) return false;
  try {
    const data = JSON.parse(raw) as SavedGame;
    if (data.version !== SAVE_VERSION || data.key !== key || data.targets !== targetFingerprint(g)) throw new Error('mismatch');
    if (!Array.isArray(data.applied) || data.applied.length !== g.applied.length) throw new Error('shape');
    // Validate every entry before changing the game, so a corrupt save never half-restores.
    const entries = data.applied.map((a) => {
      if (a === null) return null;
      if (!isApplied(a)) throw new Error('entry');
      return a;
    });
    let any = false;
    if (typeof data.nudges === 'number' && Number.isInteger(data.nudges) && data.nudges > 0) {
      g.nudgesUsed = Math.min(NUDGES_PER_DAY, data.nudges);
      any = true;
    }
    entries.forEach((a, i) => {
      if (a === null) return;
      g.applied[i] = a;
      any = true;
    });
    return any;
  } catch {
    try {
      storage.removeItem(key);
    } catch {
      // ignore
    }
    return false;
  }
}
