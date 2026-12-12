// Vitest setup file (M2-AC7.1): unit tests never reach the network. Every source
// test injects a fake fetch; if something reaches for the global one instead, the
// test fails loudly. The original is kept for the loopback transport test only.

const REAL_FETCH = Symbol.for('depgate.test.realFetch');

type GlobalWithReal = typeof globalThis & { [REAL_FETCH]?: typeof fetch };
const g = globalThis as GlobalWithReal;

if (g[REAL_FETCH] === undefined) {
  g[REAL_FETCH] = globalThis.fetch;
  globalThis.fetch = (input: string | URL | Request): Promise<Response> => {
    const target = input instanceof Request ? input.url : String(input);
    throw new Error(`Unit tests must not use the network (tried ${target}). Inject a fake fetch.`);
  };
}

/** The platform fetch, for test/sources/transport.loopback.test.ts only (127.0.0.1). */
export function realFetch(): typeof fetch {
  const f = g[REAL_FETCH];
  if (f === undefined) throw new Error('no-network setup did not run');
  return f;
}
