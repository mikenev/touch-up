#!/usr/bin/env node
// Browser determinism check: loads the dev preview in headless Chrome, twice per
// painting in separate browser processes, and compares the painting-data and
// pixel fingerprints with tests/fixtures/golden-m2.json (made in Node).
//
//   npm run build && npx vite preview --port 4173 &
//   node tools/browser-check.mjs [baseUrl] [chromePath]
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://localhost:4173/';
const chrome = process.argv[3] ?? process.env.CHROME ?? '/usr/bin/google-chrome';
const golden = JSON.parse(readFileSync(new URL('../tests/fixtures/golden-m2.json', import.meta.url), 'utf8'));

function fingerprint(query) {
  const html = execFileSync(chrome, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--virtual-time-budget=5000', '--dump-dom', base + '?dev=1&' + query,
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const json = /data-json-hash="([0-9a-f]+)"/.exec(html);
  const pixels = /data-pixel-hash="([0-9a-f]+)"/.exec(html);
  if (!json || !pixels) throw new Error('No fingerprint in page for ' + query);
  return { json: json[1], pixels: pixels[1] };
}

let failures = 0;
let checks = 0;
for (const g of golden) {
  const m = /^(daily|practice):([^:]+)(?::(\d+))?$/.exec(g.key);
  if (!m) throw new Error('Unrecognized fixture key: ' + g.key);
  const [, kind, a, b] = m;
  const q = kind === 'daily' ? 'date=' + a : 'practice=' + encodeURIComponent(a) + (b ? '&patches=' + b : '');
  for (let run = 1; run <= 2; run++) {
    const f = fingerprint(q);
    const r = fingerprint(q + '&repaired=1');
    const ok = f.json === g.json && f.pixels === g.pixels && r.pixels === g.repaired;
    checks++;
    if (!ok) failures++;
    console.log((ok ? 'OK  ' : 'FAIL') + ' run ' + run + ' ' + g.key + ' data ' + f.json + ' pixels ' + f.pixels + ' repaired ' + r.pixels);
  }
}
console.log(checks - failures + '/' + checks + ' browser runs match the Node fingerprints');
process.exit(failures ? 1 : 0);
