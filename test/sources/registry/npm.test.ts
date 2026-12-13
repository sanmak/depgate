import { afterEach, describe, expect, it } from 'vitest';
import { Cache, MemoryStore, cacheKey } from '../../../src/sources/cache.js';
import { createHttpClient } from '../../../src/sources/http.js';
import { fetchNpm, npmPackumentUrl, npmDownloadsUrl } from '../../../src/sources/registry/npm.js';
import type { SourceDiagnostic } from '../../../src/types.js';
import {
  assertEgress,
  createFakeFetch,
  json,
  streamOf,
  type FakeFetch,
  type Handler,
} from '../../support/fake-fetch.js';

const NOW = Date.parse('2026-12-13T00:00:00.000Z');
const T_OLD = '2020-01-01T00:00:00.000Z';
const T_NEW = '2026-12-12T00:00:00.000Z';
const NPM_404 = () =>
  new Response('{"error":"Not found"}', {
    status: 404,
    headers: { 'content-type': 'application/json' },
  });

let fake: FakeFetch | null = null;
afterEach(() => {
  if (fake) assertEgress(fake.requests);
  fake = null;
});

function setup(handler: Handler, store = new MemoryStore()) {
  fake = createFakeFetch(handler);
  const rejected: SourceDiagnostic[] = [];
  const http = createHttpClient({
    fetch: fake.fetch,
    random: () => 0.5,
    sleep: () => Promise.resolve(),
    debug: null,
  });
  const cache = new Cache(
    store,
    () => NOW,
    (d) => rejected.push(d),
  );
  return { http, cache, rejected, store };
}

const paths = () => fake?.requests.map((r) => `${r.url.hostname}${r.url.pathname}`) ?? [];

function packument(name = 'demo') {
  return {
    name,
    time: { created: T_OLD, '1.0.0': T_OLD, '2.0.0': T_NEW },
    versions: {
      '1.0.0': {
        version: '1.0.0',
        dist: { attestations: { url: 'u', provenance: { predicateType: 'p' } } },
      },
      '2.0.0': {
        version: '2.0.0',
        scripts: { postinstall: 'node evil.js' },
        deprecated: 'old',
        dist: {},
      },
    },
  };
}

const downloads = (name = 'demo', n = 42) => ({
  downloads: n,
  start: '2026-12-05',
  end: '2026-12-11',
  package: name,
});

function router(routes: Record<string, () => Response | Error>): Handler {
  return (req) => {
    const key = `${req.url.hostname}${req.url.pathname}`;
    const route = routes[key];
    if (route === undefined) throw new Error(`unexpected request ${key}`);
    return route();
  };
}

describe('npm URLs (M3-AC2.1, M3-AC2.7, M3-AC1.7)', () => {
  it('M3-AC2.7 scoped names use @scope%2fname on the registry and stay unencoded for downloads', () => {
    expect(npmPackumentUrl('@sigstore/core')).toBe('https://registry.npmjs.org/@sigstore%2fcore');
    expect(npmPackumentUrl('@sigstore/core', '1.0.0+build')).toBe(
      'https://registry.npmjs.org/@sigstore%2fcore/1.0.0%2Bbuild',
    );
    expect(npmDownloadsUrl('@sigstore/core')).toBe(
      'https://api.npmjs.org/downloads/point/last-week/@sigstore/core',
    );
    expect(npmPackumentUrl('left-pad')).toBe('https://registry.npmjs.org/left-pad');
  });

  it('M3-AC1.7 npm names keep their case (JSONStream)', async () => {
    const { http, cache } = setup(
      router({ 'registry.npmjs.org/JSONStream': () => json(packument('JSONStream')) }),
    );
    const r = await fetchNpm('JSONStream', { versions: ['1.0.0'], downloads: false }, http, cache);
    expect(r.status).toBe('found');
    expect(paths()).toEqual(['registry.npmjs.org/JSONStream']);
  });
});

describe('npm packument (M3-AC2.1, M3-AC1.3, M3-AC1.4)', () => {
  it('M3-AC2.1 found: versions, publish times, scripts, provenance, deprecation, downloads', async () => {
    const { http, cache } = setup(
      router({
        'registry.npmjs.org/demo': () => json(packument()),
        'api.npmjs.org/downloads/point/last-week/demo': () => json(downloads()),
      }),
    );
    const r = await fetchNpm(
      'demo',
      { versions: ['2.0.0', '1.0.0'], downloads: true },
      http,
      cache,
    );
    expect(r).toEqual({
      status: 'found',
      firstPublished: T_OLD,
      versions: new Map([
        [
          '2.0.0',
          {
            status: 'found',
            facts: {
              published: T_NEW,
              installScripts: { postinstall: 'node evil.js' },
              hasProvenance: false,
              deprecated: 'old',
            },
          },
        ],
        [
          '1.0.0',
          {
            status: 'found',
            facts: {
              published: T_OLD,
              installScripts: {},
              hasProvenance: true,
              deprecated: undefined,
            },
          },
        ],
      ]),
      weeklyDownloads: 42,
    });
  });

  it('M3-AC1.3 a clean 404 is not-found, and downloads are not requested', async () => {
    const { http, cache } = setup(router({ 'registry.npmjs.org/demo': NPM_404 }));
    expect(await fetchNpm('demo', { versions: ['1.0.0'], downloads: true }, http, cache)).toEqual({
      status: 'not-found',
    });
    expect(paths()).toEqual(['registry.npmjs.org/demo']);
  });

  it.each([
    ['a 503', () => new Response('', { status: 503 }), 'http-503'],
    ['a 429', () => new Response('', { status: 429 }), 'http-429'],
    [
      'a 404 HTML page',
      () => new Response('<h1>404</h1>', { status: 404, headers: { 'content-type': 'text/html' } }),
      'http-404',
    ],
    ['a schema failure', () => json({ name: 7 }), 'schema'],
    ['a network error', () => new TypeError('fetch failed'), 'network'],
  ])('M3-AC1.4 %s is unknown, never not-found', async (_what, handler, cause) => {
    const { http, cache } = setup(router({ 'registry.npmjs.org/demo': handler }));
    expect(await fetchNpm('demo', { versions: ['1.0.0'], downloads: true }, http, cache)).toEqual({
      status: 'unknown',
      cause,
    });
  });

  it('M3-AC2.1 a packument for another name is unknown (schema)', async () => {
    const { http, cache } = setup(
      router({ 'registry.npmjs.org/demo': () => json(packument('other')) }),
    );
    expect(await fetchNpm('demo', { versions: ['1.0.0'], downloads: false }, http, cache)).toEqual({
      status: 'unknown',
      cause: 'schema',
    });
  });

  it('M3-AC2.4 missing or invalid publish times become null with cause schema', async () => {
    const p = packument();
    p.time = { created: 'nope', '1.0.0': T_OLD, '2.0.0': 'later' } as typeof p.time;
    const { http, cache } = setup(router({ 'registry.npmjs.org/demo': () => json(p) }));
    const r = await fetchNpm('demo', { versions: ['2.0.0'], downloads: false }, http, cache);
    expect(r).toMatchObject({
      status: 'found',
      firstPublished: null,
      firstPublishedCause: 'schema',
    });
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('2.0.0')).toMatchObject({
      status: 'found',
      facts: { published: null, publishedCause: 'schema' },
    });
  });

  it('M3-AC2.6 a needed version with wrong-typed scripts is unknown (schema)', async () => {
    const p = packument();
    (p.versions['2.0.0'] as Record<string, unknown>).scripts = 'oops';
    const { http, cache } = setup(router({ 'registry.npmjs.org/demo': () => json(p) }));
    const r = await fetchNpm(
      'demo',
      { versions: ['2.0.0', '1.0.0'], downloads: false },
      http,
      cache,
    );
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('2.0.0')).toEqual({ status: 'unknown', cause: 'schema' });
    expect(r.versions.get('1.0.0')?.status).toBe('found');
  });
});

describe('missing versions (M3-AC2.3)', () => {
  it('M3-AC2.3 a version absent from the packument confirmed by a clean 404 is not-found', async () => {
    const { http, cache } = setup(
      router({
        'registry.npmjs.org/demo': () => json(packument()),
        'registry.npmjs.org/demo/9.9.9': NPM_404,
      }),
    );
    const r = await fetchNpm('demo', { versions: ['9.9.9'], downloads: false }, http, cache, {
      npmVersion: { key: 'error', value: 'Not found' },
    });
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('9.9.9')).toEqual({ status: 'not-found' });
  });

  it("M3-AC2.3 a version 404 that is not npm's exact answer stays unknown", async () => {
    const { http, cache } = setup(
      router({
        'registry.npmjs.org/demo': () => json(packument()),
        'registry.npmjs.org/demo/9.9.9': NPM_404,
      }),
    );
    const r = await fetchNpm('demo', { versions: ['9.9.9'], downloads: false }, http, cache);
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('9.9.9')).toEqual({ status: 'unknown', cause: 'http-404' });
  });

  it('M3-AC2.3 an unpublished package (time.unpublished, no versions) confirms each version', async () => {
    const unpublished = {
      name: 'demo',
      time: { created: T_OLD, modified: T_NEW, unpublished: { time: T_NEW, versions: ['1.0.0'] } },
    };
    const { http, cache } = setup(
      router({
        'registry.npmjs.org/demo': () => json(unpublished),
        'registry.npmjs.org/demo/1.0.0': () => new Response('', { status: 503 }),
      }),
    );
    const r = await fetchNpm('demo', { versions: ['1.0.0'], downloads: false }, http, cache);
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('1.0.0')).toEqual({ status: 'unknown', cause: 'http-503' });
  });

  it('M3-AC2.3 a version the CDN-stale packument lacks but the manifest has is found', async () => {
    const { http, cache } = setup(
      router({
        'registry.npmjs.org/demo': () => json(packument()),
        'registry.npmjs.org/demo/3.0.0': () =>
          json({ name: 'demo', version: '3.0.0', scripts: { install: 'x' } }),
      }),
    );
    const r = await fetchNpm('demo', { versions: ['3.0.0'], downloads: false }, http, cache);
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('3.0.0')).toEqual({
      status: 'found',
      facts: {
        published: null,
        publishedCause: 'schema',
        installScripts: { install: 'x' },
        hasProvenance: false,
        deprecated: undefined,
      },
    });
  });
});

describe('version path safety (M3-AC2.7)', () => {
  it.each(['..', '.'])(
    'M3-AC2.7 a lockfile version %s is never requested (it would resolve to another URL)',
    async (version) => {
      const { http, cache } = setup(router({ 'registry.npmjs.org/demo': () => json(packument()) }));
      const r = await fetchNpm('demo', { versions: [version], downloads: false }, http, cache);
      if (r.status !== 'found') throw new Error('found expected');
      expect(r.versions.get(version)).toEqual({ status: 'unknown', cause: 'schema' });
      expect(paths()).toEqual(['registry.npmjs.org/demo']);
    },
  );

  it("M3-AC2.7 a dist-tag version (latest) gets another version's manifest and is unknown", async () => {
    const { http, cache } = setup(
      router({
        'registry.npmjs.org/demo': () => json(packument()),
        'registry.npmjs.org/demo/latest': () => json({ name: 'demo', version: '2.0.0', dist: {} }),
      }),
    );
    const r = await fetchNpm('demo', { versions: ['latest'], downloads: false }, http, cache);
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('latest')).toEqual({ status: 'unknown', cause: 'schema' });
  });
});

describe('packument over the size cap (M3-AC2.2)', () => {
  const huge = () =>
    new Response(streamOf(1024 * 1024, 21), { headers: { 'content-type': 'application/json' } });

  it('M3-AC2.2 falls back to version manifests; ages unknown (too-large); never not-found', async () => {
    const { http, cache } = setup(
      router({
        'registry.npmjs.org/demo': huge,
        'registry.npmjs.org/demo/2.0.0': () =>
          json({ name: 'demo', version: '2.0.0', deprecated: 'old', dist: {} }),
      }),
    );
    const r = await fetchNpm('demo', { versions: ['2.0.0'], downloads: false }, http, cache);
    expect(r).toEqual({
      status: 'found',
      firstPublished: null,
      firstPublishedCause: 'too-large',
      versions: new Map([
        [
          '2.0.0',
          {
            status: 'found',
            facts: {
              published: null,
              publishedCause: 'too-large',
              installScripts: {},
              hasProvenance: false,
              deprecated: 'old',
            },
          },
        ],
      ]),
      weeklyDownloads: null,
    });
  });

  it('M3-AC2.2 on the too-large path a clean version 404 is a version-level not-found', async () => {
    const { http, cache } = setup(
      router({ 'registry.npmjs.org/demo': huge, 'registry.npmjs.org/demo/2.0.0': NPM_404 }),
    );
    const r = await fetchNpm('demo', { versions: ['2.0.0'], downloads: false }, http, cache, {
      npmVersion: { key: 'error', value: 'Not found' },
    });
    expect(r.status).toBe('found');
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('2.0.0')).toEqual({ status: 'not-found' });
  });
});

describe('downloads (M3-AC2.5)', () => {
  it.each([
    [
      'a 404',
      () => new Response('{"error":"package demo not found"}', { status: 404 }),
      'http-404',
    ],
    ['a 500', () => new Response('', { status: 500 }), 'http-500'],
    ['another package', () => json(downloads('other')), 'schema'],
    ['a negative count', () => json(downloads('demo', -3)), 'schema'],
  ])('M3-AC2.5 %s leaves downloads unknown and the package found', async (_w, handler, cause) => {
    const { http, cache } = setup(
      router({
        'registry.npmjs.org/demo': () => json(packument()),
        'api.npmjs.org/downloads/point/last-week/demo': handler,
      }),
    );
    const r = await fetchNpm('demo', { versions: ['1.0.0'], downloads: true }, http, cache);
    expect(r).toMatchObject({ status: 'found', weeklyDownloads: null, downloadsCause: cause });
  });
});

describe('cache (M3-AC1.5, M3-AC1.6)', () => {
  it('M3-AC1.6 a second lookup in the same run is served from the validated cache', async () => {
    const { http, cache } = setup(
      router({
        'registry.npmjs.org/demo': () => json(packument()),
        'api.npmjs.org/downloads/point/last-week/demo': () => json(downloads()),
      }),
    );
    const needs = { versions: ['1.0.0'], downloads: true };
    const a = await fetchNpm('demo', needs, http, cache);
    const b = await fetchNpm('demo', needs, http, cache);
    expect(b).toEqual(a);
    expect(paths()).toHaveLength(2);
  });

  it('M3-AC1.6 a tampered cache entry is rejected and refetched', async () => {
    const store = new MemoryStore();
    const key = cacheKey('npm', 'demo\u00001.0.0', NOW);
    await store.set(
      key,
      JSON.stringify({ v: 1, key, storedAt: NOW, payload: { name: 'demo', created: 5 } }),
    );
    const { http, cache, rejected } = setup(
      router({ 'registry.npmjs.org/demo': () => json(packument()) }),
      store,
    );
    const r = await fetchNpm('demo', { versions: ['1.0.0'], downloads: false }, http, cache);
    expect(r.status).toBe('found');
    expect(rejected.map((d) => d.cause)).toEqual(['schema']);
    expect(paths()).toEqual(['registry.npmjs.org/demo']);
  });

  it('M3-AC1.5 a well-formed cache entry that omits a version still needs a live clean 404', async () => {
    const store = new MemoryStore();
    const key = cacheKey('npm', 'demo\u00009.9.9', NOW);
    await store.set(
      key,
      JSON.stringify({
        v: 1,
        key,
        storedAt: NOW,
        payload: { name: 'demo', created: T_OLD, versions: [] },
      }),
    );
    const { http, cache } = setup(
      router({ 'registry.npmjs.org/demo/9.9.9': () => new Response('', { status: 502 }) }),
      store,
    );
    const r = await fetchNpm('demo', { versions: ['9.9.9'], downloads: false }, http, cache, {
      npmVersion: { key: 'error', value: 'Not found' },
    });
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('9.9.9')).toEqual({ status: 'unknown', cause: 'http-502' });
  });

  it('M3-AC1.5 a 404 is never cached', async () => {
    const { http, cache, store } = setup(router({ 'registry.npmjs.org/demo': NPM_404 }));
    await fetchNpm('demo', { versions: ['1.0.0'], downloads: false }, http, cache);
    await fetchNpm('demo', { versions: ['1.0.0'], downloads: false }, http, cache);
    expect(paths()).toHaveLength(2);
    expect(await store.get(cacheKey('npm', 'demo\u00001.0.0', NOW))).toBeNull();
  });

  it('M3-AC1.6 a cached projection for another name is ignored', async () => {
    const store = new MemoryStore();
    const key = cacheKey('npm', 'demo\u00001.0.0', NOW);
    await store.set(
      key,
      JSON.stringify({
        v: 1,
        key,
        storedAt: NOW,
        payload: { name: 'evil', created: T_OLD, versions: [] },
      }),
    );
    const { http, cache } = setup(
      router({ 'registry.npmjs.org/demo': () => json(packument()) }),
      store,
    );
    const r = await fetchNpm('demo', { versions: ['1.0.0'], downloads: false }, http, cache);
    expect(r.status).toBe('found');
    expect(paths()).toEqual(['registry.npmjs.org/demo']);
  });
});
