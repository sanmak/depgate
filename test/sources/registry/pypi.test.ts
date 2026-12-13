import { afterEach, describe, expect, it } from 'vitest';
import { Cache, MemoryStore } from '../../../src/sources/cache.js';
import { createHttpClient } from '../../../src/sources/http.js';
import {
  fetchPypi,
  MAX_PROVENANCE_FILES,
  provenanceBudget,
  pypiIntegrityUrl,
  pypiProjectUrl,
} from '../../../src/sources/registry/pypi.js';
import {
  assertEgress,
  createFakeFetch,
  json,
  type FakeFetch,
  type Handler,
} from '../../support/fake-fetch.js';

const NOW = Date.parse('2026-12-13T00:00:00.000Z');
const SIG = { key: 'message', value: 'Not Found' };
const SIGS = { pypiProject: SIG, pypiRelease: SIG, pypiIntegrity: SIG };
const notFound = () =>
  new Response(JSON.stringify({ message: 'Not Found' }), {
    status: 404,
    headers: { 'content-type': 'application/json' },
  });

let fake: FakeFetch | null = null;
afterEach(() => {
  if (fake) assertEgress(fake.requests);
  fake = null;
});

function setup(handler: Handler) {
  fake = createFakeFetch(handler);
  const http = createHttpClient({
    fetch: fake.fetch,
    random: () => 0.5,
    sleep: () => Promise.resolve(),
    debug: null,
  });
  const cache = new Cache(
    new MemoryStore(),
    () => NOW,
    () => undefined,
  );
  return { http, cache };
}

const paths = () => fake?.requests.map((r) => r.url.pathname) ?? [];

function router(routes: Record<string, () => Response | Error>): Handler {
  return (req) => {
    const route = routes[req.url.pathname];
    if (route === undefined) throw new Error(`unexpected request ${req.url.pathname}`);
    return route();
  };
}

const file = (filename: string, t: string) => ({
  filename,
  upload_time_iso_8601: t,
  yanked: false,
});

function project(releases?: Record<string, unknown>, name = 'Demo_Pkg') {
  return { info: { name, version: '2.0' }, ...(releases === undefined ? {} : { releases }) };
}

const RELEASES = {
  '1.0': [file('demo_pkg-1.0.tar.gz', '2021-01-01T00:00:00.000000Z')],
  '2.0': [
    file('demo_pkg-2.0.tar.gz', '2026-12-12T10:00:00.000000Z'),
    file('demo_pkg-2.0-py3-none-any.whl', '2026-12-12T09:00:00.000000Z'),
  ],
};

const needs = (versions: string[], provenance: string[] = []) => ({ versions, provenance });

describe('PyPI URLs (M3-AC3.1)', () => {
  it('M3-AC3.1 uses the normalised name and path-encodes every segment', () => {
    expect(pypiProjectUrl('demo-pkg')).toBe('https://pypi.org/pypi/demo-pkg/json');
    expect(pypiProjectUrl('demo-pkg', '1.0+local')).toBe(
      'https://pypi.org/pypi/demo-pkg/1.0%2Blocal/json',
    );
    expect(pypiIntegrityUrl('demo-pkg', '2.0', 'demo_pkg-2.0.tar.gz')).toBe(
      'https://pypi.org/integrity/demo-pkg/2.0/demo_pkg-2.0.tar.gz/provenance',
    );
  });
});

describe('PyPI project (M3-AC3.1 – M3-AC3.4)', () => {
  it('M3-AC3.2 first publish and version publish are the earliest upload times', async () => {
    const { http, cache } = setup(router({ '/pypi/demo-pkg/json': () => json(project(RELEASES)) }));
    const r = await fetchPypi('demo-pkg', needs(['2.0']), http, cache, SIGS);
    expect(r).toEqual({
      status: 'found',
      firstPublished: '2021-01-01T00:00:00.000000Z',
      versions: new Map([
        [
          '2.0',
          {
            status: 'found',
            facts: {
              published: '2026-12-12T09:00:00.000000Z',
              installScripts: null,
              hasProvenance: null,
              deprecated: null,
            },
          },
        ],
      ]),
      weeklyDownloads: null,
    });
  });

  it('M3-AC3.1 info.name must normalise to the requested name', async () => {
    const { http, cache } = setup(
      router({ '/pypi/demo-pkg/json': () => json(project(RELEASES, 'other')) }),
    );
    expect(await fetchPypi('demo-pkg', needs(['2.0']), http, cache, SIGS)).toEqual({
      status: 'unknown',
      cause: 'schema',
    });
  });

  it('M3-AC1.3 a clean 404 on the project is not-found', async () => {
    const { http, cache } = setup(router({ '/pypi/demo-pkg/json': notFound }));
    expect(await fetchPypi('demo-pkg', needs(['2.0']), http, cache, SIGS)).toEqual({
      status: 'not-found',
    });
  });

  it('M3-AC1.4 a 404 without a confirmed signature is unknown (safe default)', async () => {
    const { http, cache } = setup(router({ '/pypi/demo-pkg/json': notFound }));
    expect(await fetchPypi('demo-pkg', needs(['2.0']), http, cache, { pypiProject: null })).toEqual(
      {
        status: 'unknown',
        cause: 'http-404',
      },
    );
  });

  it.each([
    ['a 503', () => new Response('', { status: 503 }), 'http-503'],
    [
      'a redirect off the allowlist',
      () => new Response(null, { status: 301, headers: { location: 'https://evil.example/json' } }),
      'redirect-refused',
    ],
    [
      'invalid JSON',
      () => new Response('{', { headers: { 'content-type': 'application/json' } }),
      'invalid-json',
    ],
  ])('M3-AC1.4 %s is unknown', async (_w, handler, cause) => {
    const { http, cache } = setup(router({ '/pypi/demo-pkg/json': handler }));
    expect(await fetchPypi('demo-pkg', needs(['2.0']), http, cache, SIGS)).toEqual({
      status: 'unknown',
      cause,
    });
  });

  it('M3-AC3.3 without releases, the release JSON gives the version time; first publish unknown', async () => {
    const { http, cache } = setup(
      router({
        '/pypi/demo-pkg/json': () => json(project()),
        '/pypi/demo-pkg/2.0/json': () =>
          json({
            info: { name: 'demo-pkg', version: '2.0' },
            urls: [file('demo_pkg-2.0.tar.gz', '2026-12-12T10:00:00.000000Z')],
          }),
      }),
    );
    const r = await fetchPypi('demo-pkg', needs(['2.0']), http, cache, SIGS);
    expect(r).toMatchObject({
      status: 'found',
      firstPublished: null,
      firstPublishedCause: 'schema',
    });
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('2.0')).toMatchObject({
      status: 'found',
      facts: { published: '2026-12-12T10:00:00.000000Z' },
    });
  });

  it('M3-AC3.4 a version absent from releases confirmed by a clean 404 is not-found', async () => {
    const { http, cache } = setup(
      router({
        '/pypi/demo-pkg/json': () => json(project(RELEASES)),
        '/pypi/demo-pkg/9.9/json': notFound,
      }),
    );
    const r = await fetchPypi('demo-pkg', needs(['9.9']), http, cache, SIGS);
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('9.9')).toEqual({ status: 'not-found' });
  });

  it('M3-AC3.4 a release confirmation that fails is unknown', async () => {
    const { http, cache } = setup(
      router({
        '/pypi/demo-pkg/json': () => json(project(RELEASES)),
        '/pypi/demo-pkg/9.9/json': () => new Response('', { status: 500 }),
      }),
    );
    const r = await fetchPypi('demo-pkg', needs(['9.9']), http, cache, SIGS);
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('9.9')).toEqual({ status: 'unknown', cause: 'http-500' });
  });

  it.each(['..', '.'])('M3-AC3.4 a version %s is never requested', async (version) => {
    const { http, cache } = setup(router({ '/pypi/demo-pkg/json': () => json(project(RELEASES)) }));
    const r = await fetchPypi('demo-pkg', needs([version]), http, cache, SIGS);
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get(version)).toEqual({ status: 'unknown', cause: 'schema' });
    expect(paths()).toEqual(['/pypi/demo-pkg/json']);
  });

  it('M3-AC3.4 a release response for another version is unknown (schema)', async () => {
    const { http, cache } = setup(
      router({
        '/pypi/demo-pkg/json': () => json(project(RELEASES)),
        '/pypi/demo-pkg/9.9/json': () =>
          json({ info: { name: 'demo-pkg', version: '2.0' }, urls: [] }),
      }),
    );
    const r = await fetchPypi('demo-pkg', needs(['9.9']), http, cache, SIGS);
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('9.9')).toEqual({ status: 'unknown', cause: 'schema' });
  });

  it('M3-AC3.4 PEP 440 equal versions match (1.0.0 is 1.0)', async () => {
    const { http, cache } = setup(router({ '/pypi/demo-pkg/json': () => json(project(RELEASES)) }));
    const r = await fetchPypi('demo-pkg', needs(['1.0.0']), http, cache, SIGS);
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('1.0.0')?.status).toBe('found');
    expect(paths()).toEqual(['/pypi/demo-pkg/json']);
  });

  it('M3-AC3.4 a version with no files is found with an unknown publish time', async () => {
    const { http, cache } = setup(
      router({ '/pypi/demo-pkg/json': () => json(project({ ...RELEASES, '3.0': [] })) }),
    );
    const r = await fetchPypi('demo-pkg', needs(['3.0'], ['3.0']), http, cache, SIGS);
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('3.0')).toEqual({
      status: 'found',
      facts: {
        published: null,
        publishedCause: 'schema',
        installScripts: null,
        hasProvenance: null,
        provenanceCause: 'schema',
        deprecated: null,
      },
    });
  });
});

describe('PEP 740 provenance (M3-AC3.5)', () => {
  const base = { '/pypi/demo-pkg/json': () => json(project(RELEASES)) };
  const integ = (v: string, f: string) => `/integrity/demo-pkg/${v}/${f}/provenance`;
  const bundle = () => json({ version: 1, attestation_bundles: [{}] });

  it('M3-AC3.5 a version stops at the first 200 (has provenance)', async () => {
    const { http, cache } = setup(
      router({
        ...base,
        [integ('2.0', 'demo_pkg-2.0.tar.gz')]: bundle,
      }),
    );
    const r = await fetchPypi('demo-pkg', needs(['2.0'], ['2.0']), http, cache, SIGS);
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('2.0')).toMatchObject({ facts: { hasProvenance: true } });
    expect(paths()).toHaveLength(2);
  });

  it('M3-AC3.5 no provenance only if every file returns a clean 404', async () => {
    const { http, cache } = setup(
      router({
        ...base,
        [integ('2.0', 'demo_pkg-2.0.tar.gz')]: notFound,
        [integ('2.0', 'demo_pkg-2.0-py3-none-any.whl')]: notFound,
      }),
    );
    const r = await fetchPypi('demo-pkg', needs(['2.0'], ['2.0']), http, cache, SIGS);
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('2.0')).toMatchObject({ facts: { hasProvenance: false } });
  });

  it.each([
    ['a 403', () => new Response('', { status: 403 }), 'http-403'],
    ['a 503', () => new Response('', { status: 503 }), 'http-503'],
    ['a schema-invalid 200', () => json({ version: 1, attestation_bundles: [] }), 'schema'],
  ])('M3-AC3.5 %s makes provenance unknown, never a regression', async (_w, handler, cause) => {
    const { http, cache } = setup(
      router({
        ...base,
        [integ('2.0', 'demo_pkg-2.0.tar.gz')]: notFound,
        [integ('2.0', 'demo_pkg-2.0-py3-none-any.whl')]: handler,
      }),
    );
    const r = await fetchPypi('demo-pkg', needs(['2.0'], ['2.0']), http, cache, SIGS);
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('2.0')).toMatchObject({
      facts: { hasProvenance: null, provenanceCause: cause },
    });
  });

  it('M3-AC3.5 without a confirmed integrity signature a 404 is unknown', async () => {
    const { http, cache } = setup(
      router({ ...base, [integ('2.0', 'demo_pkg-2.0.tar.gz')]: notFound }),
    );
    const r = await fetchPypi('demo-pkg', needs(['2.0'], ['2.0']), http, cache, {
      pypiProject: SIG,
      pypiIntegrity: null,
    });
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('2.0')).toMatchObject({
      facts: { hasProvenance: null, provenanceCause: 'http-404' },
    });
  });

  it('M3-AC3.5 more than 20 files is unknown (limit) with no integrity request', async () => {
    const many = Array.from({ length: MAX_PROVENANCE_FILES + 1 }, (_, i) =>
      file(`demo_pkg-2.0-${String(i)}.whl`, '2026-12-12T10:00:00.000000Z'),
    );
    const { http, cache } = setup(
      router({ '/pypi/demo-pkg/json': () => json(project({ '2.0': many })) }),
    );
    const r = await fetchPypi('demo-pkg', needs(['2.0'], ['2.0']), http, cache, SIGS);
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('2.0')).toMatchObject({
      facts: { hasProvenance: null, provenanceCause: 'limit' },
    });
    expect(paths()).toHaveLength(1);
  });

  it('M3-AC3.5 a file name outside the allowed pattern is unknown (schema) and never requested', async () => {
    const { http, cache } = setup(
      router({
        '/pypi/demo-pkg/json': () =>
          json(project({ '2.0': [file('../../evil?x=1', '2026-12-12T10:00:00.000000Z')] })),
      }),
    );
    const r = await fetchPypi('demo-pkg', needs(['2.0'], ['2.0']), http, cache, SIGS);
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('2.0')).toMatchObject({
      facts: { hasProvenance: null, provenanceCause: 'schema' },
    });
    expect(paths()).toHaveLength(1);
  });

  it('M3-AC3.5 the run-wide budget of 200 integrity requests yields limit when spent', async () => {
    const budget = provenanceBudget(1);
    const { http, cache } = setup(
      router({
        ...base,
        [integ('2.0', 'demo_pkg-2.0.tar.gz')]: notFound,
      }),
    );
    const r = await fetchPypi('demo-pkg', needs(['2.0'], ['2.0']), http, cache, SIGS, budget);
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('2.0')).toMatchObject({
      facts: { hasProvenance: null, provenanceCause: 'limit' },
    });
    expect(provenanceBudget().remaining).toBe(200);
  });

  it('M3-AC3.5 a confirmed provenance 200 is cached; a 404 is not', async () => {
    const { http, cache } = setup(
      router({ ...base, [integ('2.0', 'demo_pkg-2.0.tar.gz')]: bundle }),
    );
    await fetchPypi('demo-pkg', needs(['2.0'], ['2.0']), http, cache, SIGS);
    await fetchPypi('demo-pkg', needs(['2.0'], ['2.0']), http, cache, SIGS);
    // second run: project and provenance both cached
    expect(paths()).toHaveLength(2);
  });
});
