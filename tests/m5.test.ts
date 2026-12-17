import { describe, expect, it } from 'vitest';
import { nudgeFor, NUDGES_PER_DAY } from '../src/nudge';
import { parseSettings, defaultSettings, loadSettings, saveSettings, SETTINGS_KEY } from '../src/settings';
import { chimeBase, MAX_VOICES } from '../src/audio';
import { createGame, addDab, useNudge, nudgesLeft, canNudge, applyMix, selectPatch } from '../src/game';
import { generateDaily, generatePractice } from '../src/generator';
import { saveGame, restoreGame, type StorageLike } from '../src/save';
import { shareText } from '../src/share';

class Mem implements StorageLike {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

describe('nudge direction text (4.5)', () => {
  const t = { L: 50, a: 0, b: 0 };
  it('picks the biggest of ΔL, Δa, Δb and says it in words', () => {
    expect(nudgeFor({ L: 40, a: 0, b: 0 }, t)).toMatchObject({ axis: 'L', sign: 1 });
    expect(nudgeFor({ L: 42, a: 0, b: 0 }, t).text).toBe('A bit too dark. It needs to be lighter.');
    expect(nudgeFor({ L: 70, a: 2, b: 3 }, t).text).toBe('Much too light. It needs to be darker.');
    expect(nudgeFor({ L: 50, a: -12, b: 3 }, t).text).toBe('Much too green. It needs to be redder.');
    expect(nudgeFor({ L: 52, a: 6, b: 1 }, t).text).toBe('A bit too red. It needs to be greener.');
    expect(nudgeFor({ L: 50, a: 1, b: -3 }, t).text).toBe('A touch too blue. It needs to be more yellow.');
    expect(nudgeFor({ L: 50, a: 1, b: 20 }, t).text).toBe('Much too yellow. It needs to be bluer.');
  });
  it('says very close under 1 unit on every axis', () => {
    expect(nudgeFor({ L: 50.5, a: -0.4, b: 0.9 }, t).axis).toBe('none');
  });
  it('never names a number or pigment', () => {
    for (const m of [{ L: 30, a: 5, b: 5 }, { L: 50, a: 30, b: 0 }, { L: 50, a: 0, b: -30 }]) {
      expect(nudgeFor(m, t).text).not.toMatch(/\d/);
    }
  });
});

describe('nudges in the game', () => {
  it('allows 2 per day, only with a mix and before Apply', () => {
    const g = createGame(generateDaily('2026-12-17'));
    expect(NUDGES_PER_DAY).toBe(2);
    expect(canNudge(g)).toBe(false); // empty palette
    expect(useNudge(g)).toBeNull();
    addDab(g, g.painting.pigments[0]);
    addDab(g, g.painting.pigments[1]);
    expect(useNudge(g)?.text).toBeTruthy();
    expect(nudgesLeft(g)).toBe(1);
    expect(applyMix(g).ok).toBe(true);
    expect(canNudge(g)).toBe(false); // applied patch
    selectPatch(g, 1);
    addDab(g, 'white');
    expect(useNudge(g)).not.toBeNull();
    expect(nudgesLeft(g)).toBe(0);
    expect(useNudge(g)).toBeNull();
    expect(g.nudgesUsed).toBe(2);
  });
  it('nudge count survives a reload and marks the share card', () => {
    const s = new Mem();
    const g = createGame(generateDaily('2026-12-17'));
    addDab(g, 'white');
    useNudge(g);
    saveGame(g, 'k', s);
    const h = createGame(generateDaily('2026-12-17'));
    expect(restoreGame(h, 'k', s)).toBe(true);
    expect(h.nudgesUsed).toBe(1);
    expect(shareText({ date: '2026-12-17', score: 80, patchScores: [80, 80, 80, 80, 80], nudgesUsed: h.nudgesUsed })).toMatch(/ 💡$/);
  });
});

describe('settings (versioned, migration)', () => {
  it('defaults for empty and corrupt values', () => {
    expect(parseSettings(null)).toEqual(defaultSettings());
    for (const bad of ['{', '[]', 'null', '"x"', '{"version":7,"muted":true}']) expect(parseSettings(bad)).toEqual(defaultSettings());
  });
  it('clamps volume and keeps valid fields', () => {
    expect(parseSettings('{"muted":true,"volume":3,"labReadout":true}')).toEqual({ version: 1, muted: true, volume: 1, labReadout: true });
    expect(parseSettings('{"volume":"loud","muted":1}')).toEqual(defaultSettings());
  });
  it('mute and volume persist', () => {
    const s = new Mem();
    saveSettings({ ...defaultSettings(), muted: true, volume: 0.35 }, s);
    expect(JSON.parse(s.getItem(SETTINGS_KEY)!).volume).toBe(0.35);
    expect(loadSettings(s)).toMatchObject({ muted: true, volume: 0.35 });
  });
});

describe('audio rules', () => {
  it('chime pitch rises with score', () => {
    const scores = [0, 25, 50, 75, 90, 100];
    const f = scores.map(chimeBase);
    for (let i = 1; i < f.length; i++) expect(f[i]).toBeGreaterThan(f[i - 1]);
    expect(f[5] / f[0]).toBeCloseTo(2, 6);
  });
  it('caps concurrent voices at 8', () => {
    expect(MAX_VOICES).toBe(8);
  });
});

describe('generator v2 art', () => {
  it('crowded practice paintings (8 patches) always lay out', () => {
    for (let i = 0; i < 60; i++) expect(generatePractice('crowd' + i, 8).patches.length).toBe(8);
  });
  it('city night sky is dark', async () => {
    const { hexToSrgb, srgbToLab } = await import('../src/color');
    for (const d of ['2026-12-17', '2026-12-24', '2026-12-31', '2027-01-07']) {
      const p = generateDaily(d);
      expect(p.theme).toBe('city-night');
      expect(srgbToLab(hexToSrgb(p.bands[0].fill.hex)).L).toBeLessThan(30);
    }
  });
});
