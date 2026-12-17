// Reads the daily painting for the E2E script by running the TypeScript generator through Vitest.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const cache = new Map();

export function generateDaily(date) {
  if (cache.has(date)) return cache.get(date);
  const dir = mkdtempSync(join(tmpdir(), 'touch-up-e2e-'));
  const out = join(dir, 'painting.json');
  const test = join(dir, 'dump.test.ts');
  writeFileSync(test, `import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { generateDaily } from ${JSON.stringify(join(root, 'src/generator'))};
it('dump', () => { writeFileSync(${JSON.stringify(out)}, JSON.stringify(generateDaily(${JSON.stringify(date)}))); });
`);
  execFileSync(join(root, 'node_modules/.bin/vitest'), ['run', '--root', dir, 'dump.test.ts'], { cwd: root, stdio: 'ignore' });
  const p = JSON.parse(readFileSync(out, 'utf8'));
  cache.set(date, p);
  return p;
}
