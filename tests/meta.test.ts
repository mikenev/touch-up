import { describe, expect, it } from 'vitest';
import {
  META_KEY, averageScore, currentStreak, emptyMeta, histogramBucket, isDailyLocked, loadMeta,
  parseMeta, recordDaily, saveMeta, type DailyOutcome, type Meta,
} from '../src/meta';
import type { StorageLike } from '../src/save';
import { shareEmoji, shareText } from '../src/share';
import { addDays } from '../src/daily';

class MemStorage implements StorageLike {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

function outcome(date: string, score = 80, extra: Partial<DailyOutcome> = {}): DailyOutcome {
  return {
    date,
    score,
    patchScores: [score, score, score, score, score],
    patchDeltaEs: [3, 3, 3, 3, 3],
    patchDabs: [5, 5, 5, 5, 5],
    recipeDabs: [4, 4, 4, 4, 4],
    nudges: 0,
    rank: 'x',
    ...extra,
  };
}

/** Plays a daily on the given date against storage, like the game does (load, record, save). */
function play(storage: MemStorage, date: string, score = 80, extra: Partial<DailyOutcome> = {}) {
  const meta = loadMeta(storage);
  const unlocked = recordDaily(meta, outcome(date, score, extra));
  saveMeta(meta, storage);
  return unlocked;
}

describe('share text', () => {
  it('formats the daily share card', () => {
    expect(shareText({ date: '2026-12-17', score: 91.4, patchScores: [95, 91.2, 80, 60, 30] })).toBe(
      'Touch-Up 2026-12-17 — 91.4% Conservator\n🟩🟩🟨🟧🟥',
    );
  });
  it('uses the emoji thresholds', () => {
    expect([100, 90, 89.9, 75, 74.9, 50, 49.9, 0].map(shareEmoji)).toEqual(['🟩', '🟩', '🟨', '🟨', '🟧', '🟧', '🟥', '🟥']);
  });
  it('adds 💡 only when nudges were used', () => {
    expect(shareText({ date: '2026-12-17', score: 91.4, patchScores: [95, 95, 95, 95, 95], nudgesUsed: 2 }).split('\n')[1]).toBe('🟩🟩🟩🟩🟩 💡');
    expect(shareText({ date: '2026-12-17', score: 91.4, patchScores: [95, 95, 95, 95, 95], nudgesUsed: 0 })).not.toContain('💡');
  });
  it('labels practice without a date', () => {
    expect(shareText({ score: 50, patchScores: [50] })).toBe('Touch-Up practice — 50.0% Apprentice\n🟧');
  });
  it('shows one decimal', () => {
    expect(shareText({ date: '2027-01-04', score: 97, patchScores: [97] })).toContain('97.0% Master Restorer');
  });
});

describe('streaks (mocked clock via dates)', () => {
  it('starts at 1 on the first daily', () => {
    const s = new MemStorage();
    play(s, '2026-12-17');
    expect(loadMeta(s).stats.streak).toBe(1);
  });
  it('increments on consecutive local days, across month and year ends', () => {
    const s = new MemStorage();
    for (const d of ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']) play(s, d);
    const st = loadMeta(s).stats;
    expect(st.streak).toBe(4);
    expect(st.bestStreak).toBe(4);
  });
  it('does not count the same day twice', () => {
    const s = new MemStorage();
    play(s, '2026-12-17');
    expect(play(s, '2026-12-17')).toBeNull();
    expect(loadMeta(s).stats.gamesPlayed).toBe(1);
    expect(loadMeta(s).stats.streak).toBe(1);
  });
  it('resets to 1 after a missed day but keeps the best streak', () => {
    const s = new MemStorage();
    play(s, '2026-12-10');
    play(s, '2026-12-11');
    play(s, '2026-12-12');
    play(s, '2026-12-14'); // missed the 13th
    const st = loadMeta(s).stats;
    expect(st.streak).toBe(1);
    expect(st.bestStreak).toBe(3);
  });
  it('handles leap days', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    const s = new MemStorage();
    play(s, '2028-02-28');
    play(s, '2028-02-29');
    play(s, '2028-03-01');
    expect(loadMeta(s).stats.streak).toBe(3);
  });
  it('shows a lapsed streak as 0 today', () => {
    const st = { ...emptyMeta().stats, streak: 5, lastPlayed: '2026-12-10' };
    expect(currentStreak(st, '2026-12-10')).toBe(5);
    expect(currentStreak(st, '2026-12-11')).toBe(5);
    expect(currentStreak(st, '2026-12-12')).toBe(0);
  });
  it('playing an older date with ?date does not break the streak', () => {
    const s = new MemStorage();
    play(s, '2026-12-16');
    play(s, '2026-12-17');
    play(s, '2026-12-15');
    const st = loadMeta(s).stats;
    expect(st.streak).toBe(2);
    expect(st.lastPlayed).toBe('2026-12-17');
    play(s, '2026-12-18');
    expect(loadMeta(s).stats.streak).toBe(3);
  });
});

describe('stats', () => {
  it('tracks games, average and histogram', () => {
    const s = new MemStorage();
    play(s, '2026-12-01', 5);
    play(s, '2026-12-02', 55.5);
    play(s, '2026-12-03', 91.4);
    play(s, '2026-12-04', 100);
    const st = loadMeta(s).stats;
    expect(st.gamesPlayed).toBe(4);
    expect(averageScore(st)).toBe(63);
    expect(st.histogram).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 2]);
  });
  it('buckets scores', () => {
    expect([0, 9.9, 10, 89.9, 90, 99.9, 100].map(histogramBucket)).toEqual([0, 0, 1, 8, 9, 9, 9]);
  });
  it('average is 0 with no games', () => {
    expect(averageScore(emptyMeta().stats)).toBe(0);
  });
});

describe('daily lock', () => {
  it('locks a date only after it is recorded, and persists', () => {
    const s = new MemStorage();
    expect(isDailyLocked(loadMeta(s), '2026-12-17')).toBe(false);
    play(s, '2026-12-17', 88);
    const meta = loadMeta(s);
    expect(isDailyLocked(meta, '2026-12-17')).toBe(true);
    expect(isDailyLocked(meta, '2026-12-18')).toBe(false);
    expect(meta.dailies['2026-12-17'].score).toBe(88);
  });
  it('keeps the applied patches for rebuilding the locked results', () => {
    const s = new MemStorage();
    const applied = [{ mix: { sky: 2 }, hex: '#112233', result: { deltaE: 1, base: 96, bonus: 0, score: 96, visibility: 'Museum-grade' } }];
    play(s, '2026-12-17', 96, { applied });
    expect(loadMeta(s).dailies['2026-12-17'].applied).toEqual(applied);
  });
});

describe('practice separation', () => {
  it('practice never writes meta: the game only records dailies', async () => {
    // The UI guards recording with !isPractice; verify statically that the recorder is only called behind that guard.
    const src = await import('node:fs').then((fs) => fs.readFileSync('src/ui/game.ts', 'utf8'));
    const fn = src.slice(src.indexOf('function recordIfDailyComplete'), src.indexOf('function newPractice'));
    expect(fn).toMatch(/if \(isPractice \|\| !isComplete\(game\)\) return;/);
    expect((src.match(/recordDaily\(/g) ?? []).length).toBe(1);
  });
});

describe('storage migration', () => {
  it('empty storage gives defaults', () => {
    expect(parseMeta(null)).toEqual(emptyMeta());
    expect(parseMeta('')).toEqual(emptyMeta());
    expect(loadMeta(new MemStorage())).toEqual(emptyMeta());
  });
  it('corrupt values give defaults', () => {
    for (const bad of ['{', 'null', '42', '"str"', '[]', '{"version": 99}']) {
      expect(parseMeta(bad)).toEqual(emptyMeta());
    }
    const s = new MemStorage();
    s.setItem(META_KEY, 'not json');
    expect(loadMeta(s)).toEqual(emptyMeta());
  });
  it('migrates unversioned (v0) data and repairs bad fields', () => {
    const v0 = JSON.stringify({
      stats: { gamesPlayed: 3, streak: 2, bestStreak: -1, scoreSum: 200, histogram: [1, 2], lastPlayed: '2026-12-03' },
      achievements: { invisible: '2026-12-02', bogus: 'x' },
      dailies: { '2026-12-03': { score: 70, patchScores: [70] }, bad: { score: 1, patchScores: [] } },
    });
    const m = parseMeta(v0);
    expect(m.version).toBe(1);
    expect(m.stats.gamesPlayed).toBe(3);
    expect(m.stats.bestStreak).toBe(0);
    expect(m.stats.histogram).toEqual(Array(10).fill(0));
    expect(m.achievements).toEqual({ invisible: '2026-12-02' });
    expect(Object.keys(m.dailies)).toEqual(['2026-12-03']);
  });
  it('round-trips through storage', () => {
    const s = new MemStorage();
    play(s, '2026-12-17', 91);
    const m: Meta = loadMeta(s);
    expect(m.version).toBe(1);
    expect(parseMeta(JSON.stringify(m))).toEqual(m);
  });
  it('survives a throwing storage', () => {
    const bad: StorageLike = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); }, removeItem() {} };
    expect(loadMeta(bad)).toEqual(emptyMeta());
    expect(() => saveMeta(emptyMeta(), bad)).not.toThrow();
  });
});

describe('achievements', () => {
  it('unlocks First Touch-Up on the first daily', () => {
    const s = new MemStorage();
    expect(play(s, '2026-12-17', 50)).toEqual(['first-touch-up']);
    expect(loadMeta(s).achievements['first-touch-up']).toBe('2026-12-17');
  });
  it('unlocks Invisible for any patch ΔE < 1', () => {
    const s = new MemStorage();
    expect(play(s, '2026-12-17', 80, { patchDeltaEs: [4, 0.8, 3, 3, 3] })).toContain('invisible');
  });
  it('unlocks Perfect Day when all patches are ≥ 95', () => {
    const s = new MemStorage();
    expect(play(s, '2026-12-17', 96, { patchScores: [95, 96, 100, 97, 95] })).toContain('perfect-day');
    const t = new MemStorage();
    expect(play(t, '2026-12-17', 96, { patchScores: [95, 94.9, 100, 97, 95] })).not.toContain('perfect-day');
  });
  it('unlocks Thrifty when every patch used ≤ recipe dabs', () => {
    const s = new MemStorage();
    expect(play(s, '2026-12-17', 80, { patchDabs: [4, 3, 4, 2, 4] })).toContain('thrifty');
  });
  it('unlocks No Nudges at 90+ only with no nudges and score ≥ 90', () => {
    const s = new MemStorage();
    expect(play(s, '2026-12-17', 90)).toContain('no-nudges-90');
    const t = new MemStorage();
    expect(play(t, '2026-12-17', 95, { nudges: 1 })).not.toContain('no-nudges-90');
    const u = new MemStorage();
    expect(play(u, '2026-12-17', 89.9)).not.toContain('no-nudges-90');
  });
  it('unlocks 7-day streak on the seventh consecutive day', () => {
    const s = new MemStorage();
    let last: string[] | null = null;
    for (let i = 0; i < 7; i++) last = play(s, addDays('2026-12-17', i));
    expect(last).toContain('streak-7');
    const t = new MemStorage();
    for (let i = 0; i < 6; i++) play(t, addDays('2026-12-17', i));
    play(t, addDays('2026-12-17', 8));
    expect(loadMeta(t).achievements['streak-7']).toBeUndefined();
  });
  it('unlocks each achievement once', () => {
    const s = new MemStorage();
    play(s, '2026-12-17');
    expect(play(s, '2026-12-18')).toEqual([]);
  });
});
