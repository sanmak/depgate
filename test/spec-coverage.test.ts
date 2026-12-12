import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PARSED_FAMILIES as INDEX_FAMILIES } from '../src/lockfiles/index.js';
import { PARSED_FAMILIES as REGISTRY_FAMILIES } from '../src/lockfiles/registry.js';

const root = join(import.meta.dirname, '..');
const requirements = readFileSync(join(root, '.specops/m1-lockfile-diff/requirements.md'), 'utf8');

/** Delivered in M1b (Python parsers). M1b deletes this list. */
const PENDING_M1B = new Set(['AC3.4', 'AC3.5', 'AC3.6', 'AC3.7']);

function testSources(dir: string): string {
  return readdirSync(dir)
    .map((name) => join(dir, name))
    .map((full) =>
      statSync(full).isDirectory()
        ? testSources(full)
        : full.endsWith('.test.ts')
          ? readFileSync(full, 'utf8')
          : '',
    )
    .join('\n');
}

describe('spec coverage (M1)', () => {
  const ids = [
    ...new Set([...requirements.matchAll(/^- (AC\d+\.\d+[a-z]?) /gm)].map((m) => m[1] ?? '')),
  ];
  const tests = testSources(join(root, 'test'));

  it('requirements.md defines acceptance criteria', () => {
    expect(ids.length).toBeGreaterThan(40);
  });

  it('every acceptance criterion appears in a test title (except those pending M1b)', () => {
    const missing = ids.filter(
      (id) =>
        !PENDING_M1B.has(id) &&
        !new RegExp(`(['\x60])[^'\x60\\n]*\\b${id.replace('.', '\\.')}\\b[^'\x60\\n]*\\1`).test(
          tests,
        ),
    );
    expect(missing).toEqual([]);
  });

  it('the pending list only names real criteria', () => {
    expect([...PENDING_M1B].filter((id) => !ids.includes(id))).toEqual([]);
  });

  it('the main thread and the worker agree on which families have parsers', () => {
    expect([...INDEX_FAMILIES].sort()).toEqual([...REGISTRY_FAMILIES].sort());
  });
});
