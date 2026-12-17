/** Share text (design 9). */
import { rankFor } from './scoring';

/** 🟩 ≥ 90, 🟨 ≥ 75, 🟧 ≥ 50, 🟥 < 50. */
export function shareEmoji(score: number): string {
  if (score >= 90) return '🟩';
  if (score >= 75) return '🟨';
  if (score >= 50) return '🟧';
  return '🟥';
}

export interface ShareInput {
  /** Daily date, YYYY-MM-DD. Omitted for practice. */
  date?: string;
  score: number;
  patchScores: readonly number[];
  nudgesUsed?: number;
}

export function shareText(s: ShareInput): string {
  const head = 'Touch-Up' + (s.date ? ' ' + s.date : ' practice');
  const line1 = head + ' — ' + s.score.toFixed(1) + '% ' + rankFor(s.score);
  const line2 = s.patchScores.map(shareEmoji).join('') + ((s.nudgesUsed ?? 0) > 0 ? ' 💡' : '');
  return line1 + '\n' + line2;
}

/** Copies text to the clipboard; falls back to a hidden textarea + execCommand. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the fallback
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '0';
    ta.style.opacity = '0';
    document.body.append(ta);
    try {
      ta.focus({ preventScroll: true });
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      return document.execCommand('copy');
    } finally {
      ta.remove();
    }
  } catch {
    return false;
  }
}
