/** Daily seed, weekday themes and practice seeds (design 4.6 and 5). */

export type ThemeId = 'coast' | 'desert-dusk' | 'forest' | 'city-night' | 'abstract-blocks';

export const THEME_NAMES: Record<ThemeId, string> = {
  coast: 'Coast',
  'desert-dusk': 'Desert dusk',
  forest: 'Forest',
  'city-night': 'City night',
  'abstract-blocks': 'Abstract blocks',
};

export const THEME_IDS: readonly ThemeId[] = ['coast', 'desert-dusk', 'forest', 'city-night', 'abstract-blocks'];

/**
 * Theme by weekday (0 = Sunday). Five themes over seven days: Monday to Friday
 * run through all five, and the weekend repeats Coast and Forest.
 */
export const WEEKDAY_THEMES: readonly ThemeId[] = [
  'forest', // Sunday
  'coast', // Monday
  'desert-dusk', // Tuesday
  'forest', // Wednesday
  'city-night', // Thursday
  'abstract-blocks', // Friday
  'coast', // Saturday
];

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The player's local calendar date as YYYY-MM-DD. The daily resets at local midnight. */
export function localDateString(d: Date = new Date()): string {
  const y = String(d.getFullYear()).padStart(4, '0');
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + day;
}

export function isValidDateString(date: string): boolean {
  const m = DATE_RE.exec(date);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

/** Weekday (0 = Sunday) of a YYYY-MM-DD date, independent of the time zone. */
export function weekdayOf(date: string): number {
  if (!isValidDateString(date)) throw new Error('Invalid date: ' + date);
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function themeForDate(date: string): ThemeId {
  return WEEKDAY_THEMES[weekdayOf(date)];
}

/** Adds days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return (
    String(t.getUTCFullYear()).padStart(4, '0') + '-' +
    String(t.getUTCMonth() + 1).padStart(2, '0') + '-' +
    String(t.getUTCDate()).padStart(2, '0')
  );
}

/** A fresh random seed for practice mode. */
export function practiceSeed(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
