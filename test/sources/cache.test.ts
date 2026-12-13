import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Cache, cacheKey, MemoryStore, TTL_MS, type CacheStore } from '../../src/sources/cache.js';
import type { SourceDiagnostic } from '../../src/types.js';

const schema = z.object({ ids: z.array(z.string()) });
const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 12, 10, 0, 0);

function setup(now = () => T0, store: CacheStore = new MemoryStore()) {
  const rejected: SourceDiagnostic[] = [];
  const cache = new Cache(store, now, (d) => rejected.push(d));
  return { cache, store, rejected };
}

/** A store an attacker controls: returns whatever text it was given. */
class HostileStore implements CacheStore {
  deleted: string[] = [];
  constructor(private readonly text: (key: string) => string | null) {}
  get(key: string) {
    return Promise.resolve(this.text(key));
  }
  set() {
    return Promise.resolve();
  }
  delete(key: string) {
    this.deleted.push(key);
    return Promise.resolve();
  }
}

describe('cache debug lines', () => {
  it('M2-AC1.10 logs one prefixed line per cache hit or miss, with the source only', async () => {
    const lines: string[] = [];
    const store = new MemoryStore();
    const cache = new Cache(
      store,
      () => T0,
      () => undefined,
      (l) => lines.push(l),
    );
    const identity = 'npm\u0000secret-private-pkg\u00001.0.0';
    expect(await cache.get('osvq', identity, schema)).toBeNull();
    await cache.set('osvq', identity, schema, { ids: ['GHSA-a'] });
    expect(await cache.get('osvq', identity, schema)).toEqual({ ids: ['GHSA-a'] });
    await store.set(cacheKey('kev', 'feed', T0), '{not json');
    expect(await cache.get('kev', 'feed', schema)).toBeNull();
    expect(lines).toEqual([
      'depgate: cache miss osvq',
      'depgate: cache hit osvq',
      'depgate: cache miss kev (rejected: schema)',
    ]);
    expect(lines.join('\n')).not.toContain('secret-private-pkg');
  });
});

describe('cache keys and TTLs', () => {
  it('M2-AC4.1 M3-AC1.6 TTLs: OSV 6 h, KEV 24 h, EPSS 24 h, registry sources 24 h', () => {
    expect(TTL_MS).toEqual({
      osvq: 6 * HOUR,
      osvr: 6 * HOUR,
      kev: 24 * HOUR,
      epss: 24 * HOUR,
      npm: 24 * HOUR,
      npmv: 24 * HOUR,
      npmdl: 24 * HOUR,
      pypi: 24 * HOUR,
      pypiv: 24 * HOUR,
      pypiprov: 24 * HOUR,
    });
  });

  it('M2-AC4.2 keys are source, UTC date and a SHA-256 of the identity; no request text', () => {
    const key = cacheKey('osvq', 'npm\u0000lodash\u00004.17.15', T0);
    expect(key).toMatch(/^osvq-2026-12-12-[0-9a-f]{64}$/);
    expect(key).not.toContain('lodash');
    expect(cacheKey('osvq', 'npm\u0000lodash\u00004.17.15', T0)).toBe(key);
    expect(cacheKey('osvq', 'npm\u0000lodash\u00004.17.16', T0)).not.toBe(key);
    expect(cacheKey('osvr', 'npm\u0000lodash\u00004.17.15', T0)).not.toBe(key);
  });

  it('M2-AC4.2 keys roll over at UTC midnight', () => {
    const before = cacheKey('kev', 'kev', Date.UTC(2026, 11, 12, 23, 59, 59));
    const after = cacheKey('kev', 'kev', Date.UTC(2026, 11, 13, 0, 0, 1));
    expect(before).not.toBe(after);
  });
});

describe('cache reads are validated like live responses', () => {
  it('M2-AC4.6 memory store round-trips a validated payload (in-run de-duplication)', async () => {
    const { cache } = setup();
    await cache.set('osvq', 'a', schema, { ids: ['GHSA-1'] });
    expect(await cache.get('osvq', 'a', schema)).toEqual({ ids: ['GHSA-1'] });
    expect(await cache.get('osvq', 'b', schema)).toBeNull();
  });

  it('M2-AC4.3 a stale entry is dropped and reported', async () => {
    let now = T0;
    const { cache, rejected } = setup(() => now);
    await cache.set('osvq', 'a', schema, { ids: [] });
    now = T0 + 6 * HOUR + 1;
    // Same UTC day, past the 6 h TTL.
    expect(await cache.get('osvq', 'a', schema)).toBeNull();
    expect(rejected.map((d) => [d.code, d.cause, d.impact])).toEqual([
      ['cache-rejected', 'stale', 'info'],
    ]);
  });

  it.each([
    [
      'schema-invalid payload',
      (key: string) => JSON.stringify({ v: 1, key, storedAt: T0, payload: { ids: 'x' } }),
      'schema',
    ],
    [
      'wrong key',
      () =>
        JSON.stringify({
          v: 1,
          key: 'osvq-2026-12-12-' + '0'.repeat(64),
          storedAt: T0,
          payload: { ids: [] },
        }),
      'key-mismatch',
    ],
    [
      'future storedAt',
      (key: string) => JSON.stringify({ v: 1, key, storedAt: T0 + 60_000, payload: { ids: [] } }),
      'stale',
    ],
    [
      'stale storedAt',
      (key: string) => JSON.stringify({ v: 1, key, storedAt: T0 - 7 * HOUR, payload: { ids: [] } }),
      'stale',
    ],
    ['not JSON', () => '{nope', 'schema'],
    [
      'wrong envelope version',
      (key: string) => JSON.stringify({ v: 2, key, storedAt: T0, payload: { ids: [] } }),
      'schema',
    ],
    [
      '__proto__ envelope',
      (key: string) =>
        `{"v":1,"key":"${key}","storedAt":${String(T0)},"payload":{"ids":[]},"__proto__":{"x":1}}`,
      null,
    ],
  ])(
    'M2-AC4.3 a poisoned entry (%s) is dropped, deleted and refetched',
    async (_label, text, cause) => {
      const store = new HostileStore(text);
      const { cache, rejected } = setup(() => T0, store);
      const result = await cache.get('osvq', 'a', schema);
      if (cause === null) {
        expect(result).toEqual({ ids: [] });
        expect(Object.keys(Object.prototype)).toEqual([]);
        return;
      }
      expect(result).toBeNull();
      expect(store.deleted).toEqual([cacheKey('osvq', 'a', T0)]);
      expect(rejected.map((d) => d.cause)).toEqual([cause]);
    },
  );

  it('M2-AC4.5 only validated payloads are written', async () => {
    const { cache, store } = setup();
    await cache.set('osvq', 'a', schema, { ids: 42 });
    expect(await store.get(cacheKey('osvq', 'a', T0))).toBeNull();
  });

  it('M2-AC4.6 M2 never touches the file system for caching (static check)', () => {
    const dir = join(import.meta.dirname, '..', '..', 'src', 'sources');
    const files = (d: string): string[] =>
      readdirSync(d).flatMap((f) =>
        statSync(join(d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)],
      );
    for (const file of files(dir)) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/from ['"](node:)?fs(\/promises)?['"]/);
    }
  });
});
