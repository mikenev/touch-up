/**
 * Meta progress in localStorage (design 4.6 and 5): daily stats, streaks,
 * score histogram, achievements, and the record of completed dailies (the
 * daily lock). One versioned document; empty, corrupt or older data is
 * migrated or replaced with defaults.
 */
import { addDays, isValidDateString } from './daily';
import type { StorageLike } from './save';

export const META_VERSION = 1;
export const META_KEY = 'touch-up:meta';

export const ACHIEVEMENTS = [
  { id: 'first-touch-up', name: 'First Touch-Up' },
  { id: 'invisible', name: 'Invisible' },
  { id: 'perfect-day', name: 'Perfect Day' },
  { id: 'thrifty', name: 'Thrifty' },
  { id: 'streak-7', name: '7-day streak' },
  { id: 'no-nudges-90', name: 'No Nudges at 90+' },
] as const;
export type AchievementId = (typeof ACHIEVEMENTS)[number]['id'];

export interface Stats {
  gamesPlayed: number;
  streak: number;
  bestStreak: number;
  /** Sum of daily scores, for the average. */
  scoreSum: number;
  /** 10 buckets: 0-9, 10-19, ..., 90-100. */
  histogram: number[];
  /** Local date of the last completed daily. */
  lastPlayed: string | null;
}

export interface CompletedDaily {
  score: number;
  patchScores: number[];
  nudges: number;
  rank: string;
  /** Applied patches, so the locked Results can be rebuilt even if the day's save is gone. */
  applied?: SavedApplied[];
}

export interface SavedApplied {
  mix: Record<string, number>;
  hex: string;
  result: { deltaE: number; base: number; bonus: number; score: number; visibility: string };
}

export interface Meta {
  version: number;
  stats: Stats;
  achievements: Partial<Record<AchievementId, string>>;
  /** Completed dailies by date; a date here is locked. */
  dailies: Record<string, CompletedDaily>;
}

export function emptyMeta(): Meta {
  return {
    version: META_VERSION,
    stats: { gamesPlayed: 0, streak: 0, bestStreak: 0, scoreSum: 0, histogram: Array(10).fill(0), lastPlayed: null },
    achievements: {},
    dailies: {},
  };
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isDate = (v: unknown): v is string => typeof v === 'string' && isValidDateString(v);
const inRange = (v: unknown): v is number => isNum(v) && v >= 0 && v <= 100;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Parses stored meta, migrating older versions and repairing bad fields. */
function structuredCloneSafe<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export function parseMeta(raw: string | null): Meta {
  const meta = emptyMeta();
  if (!raw) return meta;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return meta;
  }
  if (!data || typeof data !== 'object') return meta;
  const d = data as Record<string, unknown>;
  // Version 0 (unversioned) had the same shape; future versions fall back to defaults.
  const version = d.version === undefined ? 0 : d.version;
  if (!isNum(version) || !Number.isInteger(version) || version < 0 || version > META_VERSION) return meta;
  const st = (d.stats && typeof d.stats === 'object' ? d.stats : {}) as Record<string, unknown>;
  if (isNum(st.gamesPlayed) && st.gamesPlayed >= 0) meta.stats.gamesPlayed = Math.floor(st.gamesPlayed);
  if (isNum(st.streak) && st.streak >= 0) meta.stats.streak = Math.floor(st.streak);
  if (isNum(st.bestStreak) && st.bestStreak >= 0) meta.stats.bestStreak = Math.floor(st.bestStreak);
  meta.stats.bestStreak = Math.max(meta.stats.bestStreak, meta.stats.streak);
  if (isNum(st.scoreSum) && st.scoreSum >= 0) meta.stats.scoreSum = st.scoreSum;
  if (Array.isArray(st.histogram) && st.histogram.length === 10 && st.histogram.every((n) => isNum(n) && n >= 0)) {
    meta.stats.histogram = st.histogram.map((n) => Math.floor(n as number));
  }
  if (isDate(st.lastPlayed)) meta.stats.lastPlayed = st.lastPlayed;
  if (d.achievements && typeof d.achievements === 'object') {
    for (const a of ACHIEVEMENTS) {
      const v = (d.achievements as Record<string, unknown>)[a.id];
      if (isDate(v)) meta.achievements[a.id] = v;
    }
  }
  if (d.dailies && typeof d.dailies === 'object') {
    for (const [date, v] of Object.entries(d.dailies as Record<string, unknown>)) {
      if (!isDate(date) || !isObj(v)) continue;
      const c = v;
      if (!inRange(c.score) || !Array.isArray(c.patchScores) || c.patchScores.length === 0 || !c.patchScores.every(inRange)) continue;
      meta.dailies[date] = {
        score: c.score,
        patchScores: c.patchScores as number[],
        nudges: isNum(c.nudges) && c.nudges >= 0 ? Math.floor(c.nudges) : 0,
        rank: typeof c.rank === 'string' ? c.rank : '',
      };
      if (Array.isArray(c.applied) && c.applied.length === c.patchScores.length) {
        const ok = c.applied.every((a: unknown) => {
          if (!isObj(a) || typeof a.hex !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(a.hex) || !isObj(a.mix) || !isObj(a.result)) return false;
          const mix = Object.entries(a.mix);
          return mix.length > 0 && mix.every(([id, n]) => /^[A-Za-z]+$/.test(id) && isNum(n) && Number.isInteger(n) && n > 0) &&
            isNum(a.result.deltaE) && isNum(a.result.score);
        });
        if (ok) meta.dailies[date].applied = structuredCloneSafe(c.applied) as SavedApplied[];
      }
    }
  }
  return meta;
}

function storageOrNull(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadMeta(storage?: StorageLike | null): Meta {
  const s = storageOrNull(storage);
  if (!s) return emptyMeta();
  try {
    return parseMeta(s.getItem(META_KEY));
  } catch {
    return emptyMeta();
  }
}

export function saveMeta(meta: Meta, storage?: StorageLike | null): void {
  const s = storageOrNull(storage);
  if (!s) return;
  try {
    s.setItem(META_KEY, JSON.stringify(meta));
  } catch {
    // ignore
  }
}

export function averageScore(stats: Stats): number {
  return stats.gamesPlayed === 0 ? 0 : Math.round((stats.scoreSum / stats.gamesPlayed) * 10) / 10;
}

export function histogramBucket(score: number): number {
  return Math.min(9, Math.max(0, Math.floor(score / 10)));
}

/** The streak shown today: 0 if the last completed daily is older than yesterday. */
export function currentStreak(stats: Stats, today: string): number {
  if (!stats.lastPlayed) return 0;
  if (stats.lastPlayed === today || stats.lastPlayed === addDays(today, -1)) return stats.streak;
  return 0;
}

export interface DailyOutcome {
  date: string;
  score: number;
  patchScores: number[];
  /** Patch ΔE values, for the Invisible achievement. */
  patchDeltaEs: number[];
  /** Dabs used per patch and the stored recipe's dab count. */
  patchDabs: number[];
  recipeDabs: number[];
  nudges: number;
  rank: string;
  applied?: SavedApplied[];
}

/**
 * Records a completed daily once. Returns the unlocked achievements (new),
 * or null if that date was already recorded. Updates streak, stats,
 * histogram and achievements.
 */
export function recordDaily(meta: Meta, o: DailyOutcome): AchievementId[] | null {
  if (meta.dailies[o.date]) return null;
  const st = meta.stats;
  const yesterday = addDays(o.date, -1);
  if (st.lastPlayed === yesterday) st.streak += 1;
  else if (st.lastPlayed === o.date) st.streak = Math.max(1, st.streak);
  else if (!st.lastPlayed || o.date > st.lastPlayed) st.streak = 1;
  st.bestStreak = Math.max(st.bestStreak, st.streak);
  if (!st.lastPlayed || o.date > st.lastPlayed) st.lastPlayed = o.date;
  st.gamesPlayed += 1;
  st.scoreSum += o.score;
  st.histogram[histogramBucket(o.score)] += 1;
  meta.dailies[o.date] = { score: o.score, patchScores: o.patchScores.slice(), nudges: o.nudges, rank: o.rank, applied: o.applied };

  const unlocked: AchievementId[] = [];
  const unlock = (id: AchievementId) => {
    if (!meta.achievements[id]) {
      meta.achievements[id] = o.date;
      unlocked.push(id);
    }
  };
  unlock('first-touch-up');
  if (o.patchDeltaEs.some((d) => d < 1)) unlock('invisible');
  if (o.patchScores.length > 0 && o.patchScores.every((s) => s >= 95)) unlock('perfect-day');
  if (o.patchDabs.length > 0 && o.patchDabs.length === o.recipeDabs.length && o.patchDabs.every((d, i) => d <= o.recipeDabs[i])) unlock('thrifty');
  if (st.streak >= 7) unlock('streak-7');
  if (o.nudges === 0 && o.score >= 90) unlock('no-nudges-90');
  return unlocked;
}

export function isDailyLocked(meta: Meta, date: string): boolean {
  return !!meta.dailies[date];
}
