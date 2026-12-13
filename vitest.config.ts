import { defineConfig } from 'vitest/config';

// SPEC §11: coverage ≥ 85 % on lockfiles/, sources/ (incl. registry/), trust/ and policy/ (plus the M1
// security boundaries).
const GATE = { lines: 85, branches: 85, functions: 85, statements: 85 };

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/live/**', 'node_modules/**'],
    // M2-AC7.1: the global fetch throws in unit tests; live tests have their own config.
    setupFiles: ['test/support/no-network.ts'],
    environment: 'node',
    clearMocks: true,
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // index.ts: one-line entry. parse-worker.ts: worker-thread glue that runs only
      // inside the bundled worker; covered by scripts/smoke-dist.mjs.
      exclude: ['src/index.ts', 'src/lockfiles/parse-worker.ts'],
      reporter: ['text', 'json-summary'],
      thresholds: {
        'src/lockfiles/**': GATE,
        'src/report/sanitize.ts': GATE,
        'src/git.ts': GATE,
        'src/context.ts': GATE,
        'src/sources/**': GATE,
        'src/trust/**': GATE,
        'src/policy/**': GATE,
      },
    },
  },
});
