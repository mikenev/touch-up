/**
 * Synthesized sound effects (design 8), Web Audio only, no samples.
 * The AudioContext is created on the first user gesture, so nothing plays
 * (and no autoplay warning appears) before it. At most MAX_VOICES sounds play
 * at once; muted means no nodes are created at all.
 */
import { loadSettings, saveSettings, type Settings } from './settings';

export const MAX_VOICES = 8;

export type SfxName = 'dab' | 'knife' | 'whoosh' | 'chime' | 'bell' | 'pad';

export interface SfxEvent {
  name: SfxName;
  /** 'played', 'muted' (silent), 'capped' (voice limit) or 'locked' (before the first gesture). */
  status: 'played' | 'muted' | 'capped' | 'locked';
  /** Base frequency in Hz, where it applies. */
  freq?: number;
  at: number;
}

/** Debug log for tests and QA (last 200 events). */
export interface AudioDebug {
  contextCreated: boolean;
  active: number;
  maxActive: number;
  events: SfxEvent[];
}

const debug: AudioDebug = { contextCreated: false, active: 0, maxActive: 0, events: [] };
(globalThis as unknown as { __touchUpAudio?: AudioDebug }).__touchUpAudio = debug;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noise: AudioBuffer | null = null;
let settings: Settings = loadSettings();

function log(name: SfxName, status: SfxEvent['status'], freq?: number): void {
  debug.events.push({ name, status, freq, at: Math.round(performance.now()) });
  if (debug.events.length > 200) debug.events.shift();
}

/** Call from a user gesture handler. Safe to call many times. */
export function unlockAudio(): void {
  if (ctx) {
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    return;
  }
  const AC = (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  if (!AC) return;
  try {
    ctx = new AC();
  } catch {
    ctx = null;
    return;
  }
  debug.contextCreated = true;
  master = ctx.createGain();
  master.gain.value = settings.muted ? 0 : settings.volume;
  // A gentle limiter so stacked sounds never clip.
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -10;
  comp.ratio.value = 8;
  master.connect(comp).connect(ctx.destination);
  const len = Math.floor(ctx.sampleRate * 0.5);
  noise = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = noise.getChannelData(0);
  let seed = 12345;
  for (let i = 0; i < len; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    data[i] = (seed / 0x7fffffff) * 2 - 1;
  }
}

export function getSettings(): Settings {
  return { ...settings };
}

export function setMuted(muted: boolean): void {
  settings = { ...settings, muted };
  saveSettings(settings);
  applyGain();
}

export function toggleMute(): boolean {
  setMuted(!settings.muted);
  return settings.muted;
}

export function setVolume(volume: number): void {
  settings = { ...settings, volume: Math.min(1, Math.max(0, volume)) };
  saveSettings(settings);
  applyGain();
}

export function setLabReadout(on: boolean): void {
  settings = { ...settings, labReadout: on };
  saveSettings(settings);
}

function applyGain(): void {
  if (master && ctx) master.gain.setTargetAtTime(settings.muted ? 0 : settings.volume, ctx.currentTime, 0.01);
}

/** A sounding voice: its last-ending source node, so it can be cut short. */
interface Voice {
  name: SfxName;
  node: AudioScheduledSourceNode | null;
  stops: AudioScheduledSourceNode[];
}
const voices: Voice[] = [];
let pending: Voice | null = null;

function drop(v: Voice): void {
  const i = voices.indexOf(v);
  if (i < 0) return;
  voices.splice(i, 1);
  debug.active = voices.length;
}

/**
 * Reserves a voice; returns false when muted, locked or at the cap. At most
 * MAX_VOICES sound at once. Dabs and knife swishes are dropped at the cap; the
 * Apply and results sounds (whoosh, chime, bell, pad) instead steal the oldest
 * dab or knife voice, so rapid dabbing can never silence them.
 */
function voice(name: SfxName, freq?: number): boolean {
  if (settings.muted || settings.volume <= 0) {
    log(name, 'muted', freq);
    return false;
  }
  if (!ctx || !master) {
    log(name, 'locked', freq);
    return false;
  }
  if (voices.length >= MAX_VOICES) {
    const minor = name === 'dab' || name === 'knife';
    const victim = minor ? undefined : voices.find((v) => v.name === 'dab' || v.name === 'knife') ?? voices[0];
    if (!victim) {
      log(name, 'capped', freq);
      return false;
    }
    for (const n of victim.stops) {
      try {
        n.onended = null;
        n.stop();
      } catch {
        /* already stopped */
      }
    }
    drop(victim);
  }
  pending = { name, node: null, stops: [] };
  voices.push(pending);
  debug.active = voices.length;
  debug.maxActive = Math.max(debug.maxActive, debug.active);
  log(name, 'played', freq);
  return true;
}

/** Registers a source node with the voice being built. */
function track(node: AudioScheduledSourceNode): void {
  pending?.stops.push(node);
}

/** The voice ends when its last-ending node does. */
function release(node: AudioScheduledSourceNode): void {
  const v = pending;
  pending = null;
  if (!v) return;
  v.node = node;
  node.onended = () => drop(v);
}

function noiseBurst(name: SfxName, dur: number, filterType: BiquadFilterType, from: number, to: number, gain: number, q = 1): void {
  if (!voice(name, from)) return;
  const c = ctx!;
  const t = c.currentTime;
  const src = c.createBufferSource();
  src.buffer = noise;
  const f = c.createBiquadFilter();
  f.type = filterType;
  f.Q.value = q;
  f.frequency.setValueAtTime(from, t);
  f.frequency.exponentialRampToValueAtTime(Math.max(40, to), t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.015, dur / 4));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(master!);
  src.loop = true;
  src.start(t, Math.random() * 0.3);
  track(src);
  release(src);
  src.stop(t + dur + 0.02);
}

/** Soft wet plip: filtered noise burst, 80 ms, pitch varies ±10%. */
export function sfxDab(): void {
  const p = 1 + (Math.random() * 0.2 - 0.1);
  noiseBurst('dab', 0.08, 'bandpass', 1400 * p, 500 * p, 0.5, 6);
}

/** Palette-knife stir: short filtered-noise swish. */
export function sfxKnife(): void {
  noiseBurst('knife', 0.22, 'bandpass', 900, 3200, 0.18, 2);
}

/** Brush stroke on Apply. */
export function sfxWhoosh(): void {
  noiseBurst('whoosh', 0.45, 'lowpass', 400, 2400, 0.35, 0.7);
}

/** Base pitch of the Apply chime: rises with the patch score (one octave from 0 to 100). */
export function chimeBase(score: number): number {
  return 330 * Math.pow(2, Math.min(100, Math.max(0, score)) / 100);
}

/** Several partials as one voice. */
function notes(name: SfxName, parts: [freq: number, start: number, dur: number, gain: number][], type: OscillatorType): void {
  if (!voice(name, parts[0][0])) return;
  const c = ctx!;
  let last: OscillatorNode | null = null;
  let lastEnd = -1;
  for (const [freq, start, dur, gain] of parts) {
    const t = c.currentTime + start;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master!);
    o.start(t);
    track(o);
    o.stop(t + dur + 0.02);
    if (start + dur > lastEnd) {
      lastEnd = start + dur;
      last = o;
    }
  }
  if (last) release(last);
}

/** Rising 3-note chime after Apply (one voice); higher scores ring higher. */
export function sfxChime(score: number): void {
  const base = chimeBase(score);
  notes('chime', [1, 1.25, 1.5].map((m, i) => [base * m, 0.35 + i * 0.11, 0.5, 0.22] as [number, number, number, number]), 'triangle');
}

/** Gentle bell sparkle for an Invisible patch (one voice). */
export function sfxBell(): void {
  notes('bell', [[1568, 0.75, 1.2, 0.12], [2349, 0.8, 0.9, 0.06]], 'sine');
}

/** Warm 2-chord pad sting on the results. */
export function sfxPad(): void {
  if (!voice('pad', 220)) return;
  const c = ctx!;
  const t = c.currentTime;
  const out = c.createGain();
  out.gain.setValueAtTime(0.0001, t);
  out.gain.exponentialRampToValueAtTime(0.16, t + 0.25);
  out.gain.setValueAtTime(0.16, t + 1.3);
  out.gain.exponentialRampToValueAtTime(0.0001, t + 2.6);
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1400;
  lp.connect(out).connect(master!);
  // Chord 1 (F major) then chord 2 (C major), one voice as a whole.
  const chords = [[174.6, 220, 261.6], [196, 246.9, 329.6]];
  let last: OscillatorNode | null = null;
  chords.forEach((ch, ci) => {
    for (const f of ch) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = (Math.random() - 0.5) * 8;
      const g = c.createGain();
      g.gain.value = 0.08;
      o.connect(g).connect(lp);
      o.start(t + ci * 1.1);
      track(o);
      o.stop(t + (ci === 0 ? 1.25 : 2.7));
      last = o;
    }
  });
  if (last) release(last);
}
