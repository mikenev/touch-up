import { describe, expect, it } from 'vitest';
import { THEME_IDS, WEEKDAY_THEMES, addDays, isValidDateString, localDateString, practiceSeed, themeForDate, weekdayOf } from '../src/daily';
import { generateDaily } from '../src/generator';

describe('daily seed and themes', () => {
  it('uses the local calendar date and resets at local midnight', () => {
    expect(localDateString(new Date(2026, 11, 17, 0, 0, 0))).toBe('2026-12-17');
    expect(localDateString(new Date(2026, 11, 17, 23, 59, 59))).toBe('2026-12-17');
    expect(localDateString(new Date(2026, 11, 18, 0, 0, 0))).toBe('2026-12-18');
    expect(localDateString(new Date(2027, 0, 5, 12))).toBe('2027-01-05');
  });

  it('validates and steps dates', () => {
    expect(isValidDateString('2026-12-17')).toBe(true);
    expect(isValidDateString('2026-02-30')).toBe(false);
    expect(isValidDateString('2026-1-5')).toBe(false);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(() => generateDaily('not-a-date')).toThrow();
  });

  it('rotates the 5 themes by weekday', () => {
    // 2026-12-14 is a Monday.
    expect(weekdayOf('2026-12-14')).toBe(1);
    const week = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'].map(themeForDate);
    expect(week).toEqual(['coast', 'desert-dusk', 'forest', 'city-night', 'abstract-blocks', 'coast', 'forest']);
    expect(new Set(WEEKDAY_THEMES)).toEqual(new Set(THEME_IDS));
  });

  it('the generated painting uses the weekday theme for a whole year', () => {
    let d = '2026-12-17';
    for (let i = 0; i < 365; i++) {
      expect(generateDaily(d).theme).toBe(WEEKDAY_THEMES[weekdayOf(d)]);
      d = addDays(d, 1);
    }
  });

  it('practice seeds are random', () => {
    const seeds = new Set(Array.from({ length: 50 }, () => practiceSeed()));
    expect(seeds.size).toBe(50);
    for (const s of seeds) expect(s).toMatch(/^[0-9a-f]{16}$/);
  });
});
