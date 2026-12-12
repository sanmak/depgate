import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { familyForPath } from '../src/lockfiles/detect.js';
import { fixturesDir } from './helpers.js';

const sources = readFileSync(join(fixturesDir, 'SOURCES.md'), 'utf8');
const ROW = /^\| `(real\/[^`]+)` \|.*\| `([0-9a-f]{64})` \|/gm;
const pinned = [...sources.matchAll(ROW)].map((m) => ({ file: m[1] ?? '', sha256: m[2] ?? '' }));

describe('real-world fixtures', () => {
  it('every file in test/fixtures/real is listed in SOURCES.md', () => {
    const onDisk = readdirSync(join(fixturesDir, 'real'))
      .filter((f) => !f.startsWith('.'))
      .map((f) => `real/${f}`)
      .sort();
    expect(pinned.map((p) => p.file).sort()).toEqual(onDisk);
  });

  it.each(pinned)('$file matches its pinned SHA-256', ({ file, sha256 }) => {
    const actual = createHash('sha256')
      .update(readFileSync(join(fixturesDir, file)))
      .digest('hex');
    expect(actual).toBe(sha256);
  });

  it.each(pinned)(
    '$file is not named like a real lockfile (Dependabot/depgate must ignore it)',
    ({ file }) => {
      expect(familyForPath(file)).toBeNull();
    },
  );
});
