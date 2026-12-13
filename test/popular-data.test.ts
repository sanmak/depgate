// M3-AC6.1, M3-AC6.7: the bundled popular lists are valid, and every change to them
// is visible in review because their SHA-256 is pinned in DECISIONS.md.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUNDLED_POPULAR } from '../src/trust/bundled.js';
import { parsePopular } from '../src/trust/popular.js';

const root = join(import.meta.dirname, '..');
const decisions = readFileSync(join(root, 'DECISIONS.md'), 'utf8');
const ROW = /^\s*\| `(data\/popular-(?:npm|pypi)\.json)` +\|.*\| `([0-9a-f]{64})` \|$/gm;
const pinned = [...decisions.matchAll(ROW)].map((m) => ({ file: m[1] ?? '', sha256: m[2] ?? '' }));

describe('bundled popular lists (M3-AC6.1, M3-AC6.7)', () => {
  it('M3-AC6.7 DECISIONS.md pins both data files', () => {
    expect(pinned.map((p) => p.file).sort()).toEqual([
      'data/popular-npm.json',
      'data/popular-pypi.json',
    ]);
  });

  it.each(pinned)('M3-AC6.7 $file matches its pinned SHA-256', ({ file, sha256 }) => {
    const actual = createHash('sha256')
      .update(readFileSync(join(root, file)))
      .digest('hex');
    expect(actual).toBe(sha256);
  });

  it('M3-AC6.1 both bundled lists validate against the loader schema', () => {
    const npm = parsePopular(BUNDLED_POPULAR.npm, 'npm');
    const pypi = parsePopular(BUNDLED_POPULAR.pypi, 'PyPI');
    expect(npm?.packages.length).toBeGreaterThanOrEqual(1000);
    expect(pypi?.packages.length).toBeGreaterThanOrEqual(1000);
    expect(pypi?.packages.map((p) => p.name)).toContain('requests');
    expect(npm?.packages.map((p) => p.name)).toContain('lodash');
  });
});
