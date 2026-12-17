import { describe, expect, it } from 'vitest';
import { generateDaily } from '../src/generator';
import {
  addDab, applyMix, clearDabs, createGame, dailyScore, isComplete, selectPatch, undoDab,
} from '../src/game';
import { restoreGame, saveGame, saveKey, type StorageLike } from '../src/save';

const painting = generateDaily('2026-12-17');

function addRecipe(g: ReturnType<typeof createGame>, i: number): void {
  for (const d of painting.patches[i].target.recipe) for (let k = 0; k < d.count; k++) addDab(g, d.pigment);
}

class MemStorage implements StorageLike {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

describe('palette', () => {
  it('adds dabs up to 12, only from the day palette', () => {
    const g = createGame(painting);
    for (let i = 0; i < 12; i++) expect(addDab(g, painting.pigments[0])).toBe(true);
    expect(addDab(g, painting.pigments[0])).toBe(false);
    expect(g.dabs.length).toBe(12);
    const other = ['ember', 'rose', 'marigold', 'lemon', 'deepSea', 'sky', 'moss', 'plum', 'ochre', 'sienna', 'umber', 'teal']
      .find((id) => !painting.pigments.includes(id))!;
    const g2 = createGame(painting);
    expect(addDab(g2, other)).toBe(false);
    expect(addDab(g2, 'white')).toBe(true);
    expect(addDab(g2, 'black')).toBe(true);
  });

  it('undo removes the last dab and clear empties the palette', () => {
    const g = createGame(painting);
    expect(undoDab(g)).toBe(false);
    addDab(g, painting.pigments[0]);
    addDab(g, 'white');
    expect(undoDab(g)).toBe(true);
    expect(g.dabs).toEqual([painting.pigments[0]]);
    expect(clearDabs(g)).toBe(true);
    expect(g.dabs).toEqual([]);
    expect(clearDabs(g)).toBe(false);
  });
});

describe('apply', () => {
  it('the stored recipe scores 100 and one apply per patch is enforced', () => {
    const g = createGame(painting);
    selectPatch(g, 0);
    addRecipe(g, 0);
    const first = applyMix(g);
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.applied.result.deltaE).toBeLessThan(0.01);
      expect(first.applied.result.score).toBe(100);
      expect(first.applied.result.visibility).toBe('Invisible');
    }
    const saved = JSON.stringify(g.applied[0]);
    // Fast double tap: the second apply is refused and nothing changes.
    clearDabs(g);
    addDab(g, 'black');
    addDab(g, 'black');
    const second = applyMix(g, true);
    expect(second).toEqual({ ok: false, reason: 'already-applied' });
    expect(JSON.stringify(g.applied[0])).toBe(saved);
  });

  it('needs at least 1 dab, and a confirm for a single dab', () => {
    const g = createGame(painting);
    expect(applyMix(g)).toEqual({ ok: false, reason: 'empty' });
    addDab(g, painting.pigments[1]);
    expect(applyMix(g)).toEqual({ ok: false, reason: 'needs-confirm' });
    expect(g.applied[0]).toBeNull();
    expect(applyMix(g, true).ok).toBe(true);
  });

  it('a bad mix scores low but still applies; 5 applies complete the day', () => {
    const g = createGame(painting);
    for (let i = 0; i < 5; i++) {
      expect(isComplete(g)).toBe(false);
      selectPatch(g, i);
      clearDabs(g);
      addDab(g, 'black');
      addDab(g, 'black');
      addDab(g, 'black');
      expect(applyMix(g).ok).toBe(true);
    }
    expect(isComplete(g)).toBe(true);
    const s = dailyScore(g)!;
    expect(s).toBeGreaterThanOrEqual(0);
    expect(s).toBeLessThan(80);
  });

  it('select ignores out-of-range patches', () => {
    const g = createGame(painting);
    expect(selectPatch(g, 4)).toBe(true);
    expect(selectPatch(g, 5)).toBe(false);
    expect(selectPatch(g, -1)).toBe(false);
    expect(g.selected).toBe(4);
  });
});

describe('save / restore', () => {
  it('restores applied patches for the same day', () => {
    const store = new MemStorage();
    const key = saveKey('daily', '2026-12-17');
    const g = createGame(painting);
    addRecipe(g, 0);
    applyMix(g);
    saveGame(g, key, store);
    const g2 = createGame(generateDaily('2026-12-17'));
    expect(restoreGame(g2, key, store)).toBe(true);
    expect(g2.applied[0]).toEqual(g.applied[0]);
    expect(g2.applied[1]).toBeNull();
  });

  it('drops corrupt or mismatched saves', () => {
    const store = new MemStorage();
    const key = saveKey('daily', '2026-12-17');
    store.setItem(key, '{not json');
    const g = createGame(painting);
    expect(restoreGame(g, key, store)).toBe(false);
    expect(store.getItem(key)).toBeNull();
    store.setItem(key, JSON.stringify({ version: 99, key, targets: '', applied: [] }));
    expect(restoreGame(g, key, store)).toBe(false);
    const other = createGame(generateDaily('2026-12-18'));
    const g3 = createGame(painting);
    addRecipe(g3, 1);
    selectPatch(g3, 1);
    applyMix(g3);
    saveGame(g3, key, store);
    // Same key but a different painting's targets: ignored.
    if (other.painting.patches.map((p) => p.target.hex).join() !== painting.patches.map((p) => p.target.hex).join()) {
      expect(restoreGame(other, key, store)).toBe(false);
    }
  });
});
