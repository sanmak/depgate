import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PARSED_FAMILIES as INDEX_FAMILIES } from '../src/lockfiles/index.js';
import { PARSED_FAMILIES as REGISTRY_FAMILIES } from '../src/lockfiles/registry.js';

const root = join(import.meta.dirname, '..');
const requirements = readFileSync(join(root, '.specops/m1-lockfile-diff/requirements.md'), 'utf8');

/** Criteria allowed to lack a test. Empty since M1b. */
const PENDING_M1B = new Set<string>();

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
        !new RegExp(`(['\x60])[^'\x60\\n]*\\b${id.replaceAll('.', '\\.')}\\b[^'\x60\\n]*\\1`).test(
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

describe('spec coverage (M2)', () => {
  const m2 = readFileSync(join(root, '.specops/m2-vuln-data/requirements.md'), 'utf8');
  const ids = [...new Set([...m2.matchAll(/^- (M2-AC\d+\.\d+) /gm)].map((m) => m[1] ?? ''))];
  const tests = testSources(join(root, 'test'));

  it('M2-AC7.7 M2 requirements define more than 50 acceptance criteria', () => {
    expect(ids.length).toBeGreaterThan(50);
  });

  it('M2-AC7.7 every M2 acceptance criterion appears in a test title', () => {
    const missing = ids.filter(
      (id) =>
        !new RegExp(`(['\x60])[^'\x60\\n]*${id.replaceAll('.', '\\.')}\\b[^'\x60\\n]*\\1`).test(
          tests,
        ),
    );
    expect(missing).toEqual([]);
  });
});

describe('spec coverage (M3)', () => {
  const m3 = readFileSync(join(root, '.specops/m3-trust-checks/requirements.md'), 'utf8');
  const ids = [...new Set([...m3.matchAll(/^- (M3-AC\d+\.\d+) /gm)].map((m) => m[1] ?? ''))];
  const tests = testSources(join(root, 'test'));

  it('M3-AC8.3 the 85 % coverage gate covers src/trust/** and src/sources/**', () => {
    const config = readFileSync(join(root, 'vitest.config.ts'), 'utf8');
    expect(config).toContain("'src/trust/**': GATE");
    expect(config).toContain("'src/sources/**': GATE");
  });

  it('M3-AC8.6 M3 requirements define more than 50 acceptance criteria', () => {
    expect(ids.length).toBeGreaterThan(50);
  });

  it('M3-AC8.6 every M3 acceptance criterion appears in a test title', () => {
    const missing = ids.filter(
      (id) =>
        !new RegExp(`(['\x60])[^'\x60\\n]*${id.replaceAll('.', '\\.')}\\b[^'\x60\\n]*\\1`).test(
          tests,
        ),
    );
    expect(missing).toEqual([]);
  });
});

describe('spec coverage (M4)', () => {
  const m4 = readFileSync(join(root, '.specops/m4-policy/requirements.md'), 'utf8');
  const ids = [...new Set([...m4.matchAll(/^- (M4-AC\d+\.\d+) /gm)].map((m) => m[1] ?? ''))];
  const tests = testSources(join(root, 'test'));

  it('M4-AC8.8 the 85 % coverage gate covers src/policy/**', () => {
    expect(readFileSync(join(root, 'vitest.config.ts'), 'utf8')).toContain("'src/policy/**': GATE");
  });

  it('M4-AC8.8 every M4 acceptance criterion appears in a test title', () => {
    expect(ids.length).toBeGreaterThan(60);
    const missing = ids.filter(
      (id) =>
        !new RegExp(`(['\x60])[^'\x60\\n]*${id.replaceAll('.', '\\.')}\\b[^'\x60\\n]*\\1`).test(
          tests,
        ),
    );
    expect(missing).toEqual([]);
  });
});
