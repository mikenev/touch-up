import { describe, expect, it } from 'vitest';
import { Rng, hashBytes, hashString, hashText, mulberry32 } from '../src/rng';

describe('seeded PRNG', () => {
  it('hashString is stable', () => {
    expect(hashString('')).toBe(2872998923);
    expect(hashString('touch-up')).toBe(1218874129);
    expect(hashString('daily:2026-12-17')).toBe(3630396162);
  });

  it('mulberry32 matches the reference sequence', () => {
    // Cross-checked against an independent Python port of mulberry32.
    const m = mulberry32(12345);
    expect([m(), m(), m()]).toEqual([0.9797282677609473, 0.3067522644996643, 0.484205421525985]);
  });

  it('same seed gives the same sequence; different seeds differ', () => {
    const a = new Rng('2026-12-17');
    const b = new Rng('2026-12-17');
    const c = new Rng('2026-12-18');
    const sa = Array.from({ length: 1000 }, () => a.next());
    const sb = Array.from({ length: 1000 }, () => b.next());
    const sc = Array.from({ length: 1000 }, () => c.next());
    expect(sa).toEqual(sb);
    expect(sa).not.toEqual(sc);
    for (const v of sa) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('int, range, pick and shuffle stay in bounds and are deterministic', () => {
    const r = new Rng('bounds');
    const seen = new Set<number>();
    for (let i = 0; i < 5000; i++) {
      const v = r.int(2, 9);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(2);
      expect(v).toBeLessThanOrEqual(9);
      seen.add(v);
      const f = r.range(-3, 4);
      expect(f).toBeGreaterThanOrEqual(-3);
      expect(f).toBeLessThan(4);
    }
    expect([...seen].sort()).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    const items = ['a', 'b', 'c', 'd', 'e', 'f'];
    const s1 = new Rng('shuffle').shuffle(items);
    const s2 = new Rng('shuffle').shuffle(items);
    expect(s1).toEqual(s2);
    expect([...s1].sort()).toEqual(items);
    expect(items).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(() => r.pick([])).toThrow();
  });

  it('fork gives independent, reproducible streams', () => {
    const a = new Rng('root');
    const x = a.fork('x').next();
    a.next();
    a.next();
    expect(a.fork('x').next()).toBe(x);
    expect(new Rng('root').fork('y').next()).not.toBe(x);
  });

  it('byte and text hashes are stable', () => {
    expect(hashBytes([])).toBe('811c9dc5');
    expect(hashBytes([1, 2, 3])).toBe(hashBytes(new Uint8Array([1, 2, 3])));
    expect(hashText('a')).not.toBe(hashText('b'));
  });
});
