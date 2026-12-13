import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');
const read = (f: string) => readFileSync(join(root, f), 'utf8');

describe('M2 tooling configuration', () => {
  it('M2-AC7.1 live tests are opt-in: own config and script, excluded from npm test and npm run all', () => {
    const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    expect(pkg.scripts['test:live']).toBe('vitest run --config vitest.live.config.ts');
    expect(pkg.scripts.all).not.toContain('test:live');
    expect(read('vitest.config.ts')).toContain("exclude: ['test/live/**'");
    expect(read('vitest.live.config.ts')).toContain("include: ['test/live/**/*.live.test.ts']");
    expect(read('vitest.config.ts')).toContain("setupFiles: ['test/support/no-network.ts']");
  });

  it('M2-AC7.5 the dist smoke test preloads the fetch stub and runs inside npm run all', () => {
    expect(read('scripts/smoke-dist.mjs')).toContain("'--import', stub, dist('index.js')");
    expect(read('scripts/smoke-dist.mjs')).toContain("'smoke-fetch-stub.mjs'");
    const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    expect(pkg.scripts.all).toContain('smoke:dist');
  });

  it('M2-AC7.6 the coverage gate includes src/sources/** at 85 %', () => {
    expect(read('vitest.config.ts')).toContain("'src/sources/**': GATE");
    expect(read('vitest.config.ts')).toContain(
      'const GATE = { lines: 85, branches: 85, functions: 85, statements: 85 }',
    );
  });
});

describe('M3 tooling configuration', () => {
  it('M3-AC8.4 the dist smoke test runs an M3 scenario and its stub allows exactly ALLOWED_HOSTS', async () => {
    const smoke = read('scripts/smoke-dist.mjs');
    expect(smoke).toContain('M3: the recorded npm 404 is a package-level not-found');
    expect(smoke).toContain("'this-package-does-not-exist-zz9q': '1.0.0'");
    expect(smoke).toContain("'sigstore==4.6.0\\n'");
    const { ALLOWED_HOSTS } = await import('../src/sources/http.js');
    const listed = (text: string) =>
      [...text.matchAll(/^\s+'([a-z0-9.-]+\.(?:dev|org|gov|com))',$/gm)].map((m) => m[1]).sort();
    expect(listed(read('scripts/smoke-fetch-stub.mjs'))).toEqual([...ALLOWED_HOSTS].sort());
    expect(listed(smoke)).toEqual([...ALLOWED_HOSTS].sort());
  });

  it('M4-AC8.9 the dist smoke test runs an enforce scenario that blocks', () => {
    const smoke = read('scripts/smoke-dist.mjs');
    expect(smoke).toContain('M4: enforce mode exits 1 on a block');
    expect(smoke).toContain('M4: decision output is block');
  });

  it('M4-AC8.11 the M4 implementation journal has a Documentation Review', () => {
    const journal = read('.specops/m4-policy/implementation.md');
    const review = journal.slice(journal.indexOf('## Documentation Review'));
    expect(journal).toContain('## Documentation Review');
    for (const f of ['README.md', 'CLAUDE.md', 'SPEC.md', 'DECISIONS.md', 'docs/'])
      expect(review).toContain(f);
  });

  it('M3-AC8.8 the M3 implementation journal has a Documentation Review covering README, CLAUDE, SPEC, DECISIONS and docs', () => {
    const journal = read('.specops/m3-trust-checks/implementation.md');
    const start = journal.indexOf('## Documentation Review');
    expect(start).toBeGreaterThan(-1);
    const next = journal.indexOf('\n## ', start + 1);
    const review = journal.slice(start, next === -1 ? undefined : next);
    for (const file of ['`README.md`', '`CLAUDE.md`', '`SPEC.md`', '`DECISIONS.md`', '`docs/`'])
      expect(review).toContain(file);
  });
});
