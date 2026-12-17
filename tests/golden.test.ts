/**
 * Cross-run determinism: the fixture was written by a separate process
 * (UPDATE_GOLDEN=1 npx vitest run tests/golden.test.ts). Every later run, and
 * the browser check (tools/browser-check.mjs), must reproduce the same
 * painting data and pixel hashes.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { generateDaily, generatePractice } from '../src/generator';
import { renderPainting } from '../src/render';
import { hashBytes, hashText } from '../src/rng';

const FIXTURE = new URL('./fixtures/golden-m2.json', import.meta.url);
const DATES = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2027-03-01'];

interface Entry { key: string; theme: string; json: string; pixels: string; repaired: string }

function compute(): Entry[] {
  const out: Entry[] = [];
  for (const d of DATES) {
    const p = generateDaily(d);
    out.push({ key: 'daily:' + d, theme: p.theme, json: hashText(JSON.stringify(p)), pixels: hashBytes(renderPainting(p)), repaired: hashBytes(renderPainting(p, { repaired: true })) });
  }
  const pr = generatePractice('golden', 8);
  out.push({ key: 'practice:golden:8', theme: pr.theme, json: hashText(JSON.stringify(pr)), pixels: hashBytes(renderPainting(pr)), repaired: hashBytes(renderPainting(pr, { repaired: true })) });
  return out;
}

describe('golden fingerprints', () => {
  it('match the fixture from an earlier, separate run', () => {
    const now = compute();
    if (process.env.UPDATE_GOLDEN === '1') {
      writeFileSync(FIXTURE, JSON.stringify(now, null, 2) + '\n');
      return;
    }
    const golden = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Entry[];
    expect(now).toEqual(golden);
  });
});
