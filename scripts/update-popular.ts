// Refreshes data/popular-npm.json and data/popular-pypi.json (M3-AC6.6). Run by a
// maintainer only, never by the action or CI:
//   npm run update-popular
// Contacts hugovk.dev (PyPI list), packages.ecosyste.ms (npm list) and
// api.npmjs.org (weekly downloads). Sends only public package names. Validates
// with the loader's schema before writing; on any error nothing is written. Prints
// each file's SHA-256 for DECISIONS.md. Response content is data, never executed.

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { buildNpm, buildPypi, serialisePopular } from '../src/trust/popular.ts';

const HEADERS = { Accept: 'application/json', 'User-Agent': 'depgate-maintainer' };

async function fetchJson(url: string): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: HEADERS, redirect: 'error' });
    if (res.ok) return res.json() as Promise<unknown>;
    if (attempt >= 3 || (res.status !== 429 && res.status < 500))
      throw new Error(`GET ${url} → HTTP ${String(res.status)}`);
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
}

const retrieved = new Date().toISOString().slice(0, 10);
const root = join(import.meta.dirname, '..');
mkdirSync(join(root, 'data'), { recursive: true });
process.stdout.write('fetching the PyPI and npm lists (a few minutes)…\n');
const [pypi, npm] = await Promise.all([
  buildPypi(fetchJson, retrieved),
  buildNpm(fetchJson, retrieved),
]);

for (const [file, list] of [
  ['data/popular-pypi.json', pypi],
  ['data/popular-npm.json', npm],
] as const) {
  const text = serialisePopular(list);
  writeFileSync(join(root, file), text);
  const sha = createHash('sha256').update(text).digest('hex');
  process.stdout.write(
    `${file}: ${String(list.packages.length)} packages, source ${list.source}, period ${list.period}, retrieved ${list.retrieved}, SHA-256 ${sha}\n`,
  );
}
