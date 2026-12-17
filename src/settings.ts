/**
 * Player settings in localStorage (versioned): mute, master volume and the
 * optional numeric Lab delta readout.
 */
import type { StorageLike } from './save';

export const SETTINGS_KEY = 'touch-up:settings';
export const SETTINGS_VERSION = 1;

export interface Settings {
  version: number;
  muted: boolean;
  /** Master volume 0..1. */
  volume: number;
  /** Show ΔL*, Δa*, Δb* and ΔE00 after Apply and on the results. */
  labReadout: boolean;
}

export function defaultSettings(): Settings {
  return { version: SETTINGS_VERSION, muted: false, volume: 0.7, labReadout: false };
}

export function parseSettings(raw: string | null): Settings {
  const s = defaultSettings();
  if (!raw) return s;
  try {
    const d = JSON.parse(raw) as Record<string, unknown>;
    if (!d || typeof d !== 'object' || Array.isArray(d)) return s;
    if (d.version !== undefined && d.version !== SETTINGS_VERSION) return s;
    if (typeof d.muted === 'boolean') s.muted = d.muted;
    if (typeof d.volume === 'number' && Number.isFinite(d.volume)) s.volume = Math.min(1, Math.max(0, d.volume));
    if (typeof d.labReadout === 'boolean') s.labReadout = d.labReadout;
  } catch {
    // corrupt: defaults
  }
  return s;
}

function store(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadSettings(storage?: StorageLike | null): Settings {
  const s = store(storage);
  if (!s) return defaultSettings();
  try {
    return parseSettings(s.getItem(SETTINGS_KEY));
  } catch {
    return defaultSettings();
  }
}

export function saveSettings(settings: Settings, storage?: StorageLike | null): void {
  const s = store(storage);
  if (!s) return;
  try {
    s.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}
