import { defineConfig } from 'vitest/config';

// Opt-in live tests against the real data sources (M2-AC7.1): `npm run test:live`.
// Never part of `npm run all` or CI. No no-network setup file here.
export default defineConfig({
  test: {
    include: ['test/live/**/*.live.test.ts'],
    environment: 'node',
    testTimeout: 120_000,
  },
});
