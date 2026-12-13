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

const MAX_ATTEMPTS = 8;
let calls = 0;
/** Shared pacing: every request waits for `nextAt`; a 429 widens the gap, a success narrows it. */
let gapMs = 0;
let nextAt = 0;
async function pace(): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, nextAt);
  nextAt = at + gapMs;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

/** GET with retries: honours Retry-After on 429/503, else exponential backoff (max 60 s). */
async function fetchJson(url: string): Promise<unknown> {
  calls += 1;
  if (calls % 200 === 0) process.stdout.write(`  ${String(calls)} requests…\n`);
  for (let attempt = 1; ; attempt++) {
    await pace();
    const res = await fetch(url, { headers: HEADERS, redirect: 'error' });
    if (res.ok) {
      gapMs = Math.max(0, Math.floor(gapMs * 0.95));
      return res.json() as Promise<unknown>;
    }
    if (res.status === 429) gapMs = Math.min(5_000, Math.max(250, gapMs * 2));
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= MAX_ATTEMPTS)
      throw new Error(
        `GET ${url} → HTTP ${String(res.status)} after ${String(attempt)} attempt(s)`,
      );
    const header = Number(res.headers.get('retry-after'));
    const waitMs =
      Number.isFinite(header) && header > 0
        ? Math.min(header, 300) * 1000
        : Math.min(60_000, 1000 * 2 ** attempt);
    process.stdout.write(
      `  HTTP ${String(res.status)}; retrying in ${String(Math.round(waitMs / 1000))} s\n`,
    );
    await new Promise((r) => setTimeout(r, waitMs));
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
