import { describe, expect, it } from 'vitest';
import { realFetch } from '../support/no-network.js';

describe('no-network guard', () => {
  it('M2-AC7.1 the global fetch throws in unit tests', () => {
    expect(() => fetch('https://api.osv.dev/v1/vulns/GHSA-35jh-r3h4-6jhm')).toThrow(
      /must not use the network/,
    );
  });

  it('M2-AC7.1 the platform fetch is kept for the loopback test only', () => {
    expect(realFetch()).not.toBe(globalThis.fetch);
    expect(typeof realFetch()).toBe('function');
  });
});
