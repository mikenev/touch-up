/**
 * Nudges (design 4.5): a plain-words hint about which way the current mix is
 * off, from the biggest of ΔL*, Δa* and Δb* (target minus mix). It never
 * names a pigment or a number.
 */
import type { Lab } from './color';

export const NUDGES_PER_DAY = 2;

export type NudgeAxis = 'L' | 'a' | 'b' | 'none';

export interface Nudge {
  axis: NudgeAxis;
  /** +1 when the target is higher on that axis than the mix, -1 when lower. */
  sign: 1 | -1 | 0;
  text: string;
}

function amount(d: number): string {
  const m = Math.abs(d);
  if (m < 4) return 'A touch';
  if (m < 10) return 'A bit';
  return 'Much';
}

export function nudgeFor(mix: Lab, target: Lab): Nudge {
  const dL = target.L - mix.L;
  const da = target.a - mix.a;
  const db = target.b - mix.b;
  const m = Math.max(Math.abs(dL), Math.abs(da), Math.abs(db));
  if (m < 1) return { axis: 'none', sign: 0, text: 'Very close already. Any change now is fine-tuning.' };
  if (Math.abs(dL) === m) {
    return dL > 0
      ? { axis: 'L', sign: 1, text: amount(dL) + ' too dark. It needs to be lighter.' }
      : { axis: 'L', sign: -1, text: amount(dL) + ' too light. It needs to be darker.' };
  }
  if (Math.abs(da) === m) {
    return da > 0
      ? { axis: 'a', sign: 1, text: amount(da) + ' too green. It needs to be redder.' }
      : { axis: 'a', sign: -1, text: amount(da) + ' too red. It needs to be greener.' };
  }
  return db > 0
    ? { axis: 'b', sign: 1, text: amount(db) + ' too blue. It needs to be more yellow.' }
    : { axis: 'b', sign: -1, text: amount(db) + ' too yellow. It needs to be bluer.' };
}
