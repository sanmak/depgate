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
