import { describe, expect, it } from 'vitest';
import { baseScore, meanScore, rankFor, scorePatch, visibilityOf } from '../src/scoring';

describe('scoring (4.4)', () => {
  it('patch score = clamp(100 - dE*4, 0, 100) at the thresholds', () => {
    expect(baseScore(0)).toBe(100);
    expect(baseScore(1)).toBe(96);
    expect(baseScore(5)).toBe(80);
    expect(baseScore(25)).toBe(0);
    expect(baseScore(30)).toBe(0);
    expect(baseScore(2.5)).toBe(90);
    expect(baseScore(0.333)).toBe(98.7);
  });

  it('visibility ratings', () => {
    expect(visibilityOf(0)).toBe('Invisible');
    expect(visibilityOf(0.99)).toBe('Invisible');
    expect(visibilityOf(1)).toBe('Museum-grade');
    expect(visibilityOf(2.99)).toBe('Museum-grade');
    expect(visibilityOf(3)).toBe('Close look only');
    expect(visibilityOf(5.99)).toBe('Close look only');
    expect(visibilityOf(6)).toBe('Noticeable');
    expect(visibilityOf(11.99)).toBe('Noticeable');
    expect(visibilityOf(12)).toBe('Obvious patch');
    expect(visibilityOf(30)).toBe('Obvious patch');
  });

  it('efficiency bonus: +2 when dabs <= recipe dabs and base >= 90', () => {
    const t = { L: 50, a: 10, b: 10 };
    const exact = scorePatch(t, t, 3, 3);
    expect(exact.deltaE).toBe(0);
    expect(exact.bonus).toBe(2);
    expect(exact.score).toBe(100); // capped
    expect(scorePatch(t, t, 4, 3).bonus).toBe(0);
    expect(scorePatch(t, t, 2, 3).score).toBe(100);
    // A near color with base below 90 gets no bonus.
    const off = scorePatch({ L: 56, a: 10, b: 10 }, t, 2, 5);
    expect(off.base).toBeLessThan(90);
    expect(off.bonus).toBe(0);
    expect(off.score).toBe(off.base);
  });

  it('scorePatch adds +2 for a base in [90, 98] and caps at 100', () => {
    const t = { L: 50, a: 10, b: 10 };
    let checked = 0;
    for (let dL = 0.5; dL <= 3; dL += 0.05) {
      const mix = { L: 50 + dL, a: 10, b: 10 };
      const plain = scorePatch(mix, t, 9, 3); // too many dabs: no bonus
      if (plain.base < 90 || plain.base > 98) continue;
      const boosted = scorePatch(mix, t, 3, 3);
      expect(boosted.bonus).toBe(2);
      expect(boosted.score).toBeCloseTo(plain.base + 2, 6);
      expect(boosted.score).toBeLessThanOrEqual(100);
      checked++;
    }
    expect(checked).toBeGreaterThan(5);
  });

  it('mean and ranks', () => {
    expect(meanScore([100, 96, 80, 0, 50])).toBe(65.2);
    expect(rankFor(97)).toBe('Master Restorer');
    expect(rankFor(90)).toBe('Conservator');
    expect(rankFor(80)).toBe('Senior Assistant');
    expect(rankFor(65)).toBe('Studio Assistant');
    expect(rankFor(64.9)).toBe('Apprentice');
  });
});
