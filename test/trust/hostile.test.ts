// M3-AC8.1: hostile registry responses end to end through fetchRegistryFacts +
// evaluateTrust + logTrust. Failures must stay typed `unknown` (never `not-found`),
// prototype keys stay data, and registry text never reaches the log unsanitised.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Cache, cacheKey, MemoryStore } from '../../src/sources/cache.js';
import { createHttpClient } from '../../src/sources/http.js';
import { evaluateTrust, fetchRegistryFacts } from '../../src/trust/index.js';
import { logTrust } from '../../src/trust/log.js';
import { DEFAULT_OPTIONS } from '../../src/trust/rule.js';
import type { DependencyChange, TrustReport, VulnerabilityReport } from '../../src/types.js';
import {
  assertEgress,
  createFakeFetch,
  streamOf,
  type FakeFetch,
  type Handler,
} from '../support/fake-fetch.js';
import { change, NOW } from './helpers.js';

const dir = join(import.meta.dirname, '..', 'hostile', 'registry');
const body = (file: string) => readFileSync(join(dir, file));
const jsonFile = (file: string, status = 200) =>
  new Response(body(file), { status, headers: { 'content-type': 'application/json' } });
const SIGS = {
  npmPackument: { key: 'error', value: 'Not found' },
  npmVersion: { key: 'error', value: 'Not found' },
  pypiProject: { key: 'message', value: 'Not Found' },
  pypiRelease: { key: 'message', value: 'Not Found' },
  pypiIntegrity: { key: 'message', value: 'Not Found' },
};
const filler = Array.from({ length: 1000 }, (_, i) => ({
  name: `zz-${String(i).padStart(4, '0')}`,
  downloads: 1,
}));
const POPULAR = {
  npm: {
    schema: 1,
    ecosystem: 'npm',
    source: 't',
    retrieved: '2026-12-01',
    period: 'p',
    packages: [{ name: 'hostiles', downloads: 1e9 }, ...filler],
  },
  pypi: {
    schema: 1,
    ecosystem: 'PyPI',
    source: 't',
    retrieved: '2026-12-01',
    period: 'p',
    packages: filler,
  },
};

let fake: FakeFetch | null = null;
afterEach(() => {
  if (fake) assertEgress(fake.requests);
  fake = null;
});

async function run(changes: DependencyChange[], handler: Handler, store = new MemoryStore()) {
  fake = createFakeFetch(handler);
  const http = createHttpClient({
    fetch: fake.fetch,
    random: () => 0.5,
    sleep: () => Promise.resolve(),
    debug: null,
  });
  const cache = new Cache(
    store,
    () => NOW,
    () => undefined,
  );
  const facts = await fetchRegistryFacts(changes, DEFAULT_OPTIONS, {
    http,
    cache,
    now: () => NOW,
    signatures: SIGS,
  });
  const vulns: VulnerabilityReport = {
    changes: changes.map((c) => ({
      change: c,
      status: 'checked',
      basis: 'registry-version',
      advisories: [],
      fixAll: null,
    })),
    diagnostics: [],
    kevCatalogVersion: null,
    epssDate: null,
  };
  const report = evaluateTrust(changes, vulns, facts, { now: () => NOW, popular: POPULAR });
  const lines: string[] = [];
  logTrust(report, (t) => lines.push(`depgate: ${t}`), {
    start: () => undefined,
    end: () => undefined,
  });
  return { report, lines };
}

const checkOf = (r: TrustReport, rule: string, i = 0) =>
  r.changes[i]?.checks.find((c) => c.rule === rule);
const npm = (name = 'hostile') => change({ name, version: '1.0.0' });

describe('hostile registry responses (M3-AC8.1)', () => {
  it('M3-AC8.1 hostile strings: kept bounded for M5, never logged; prototype keys are data', async () => {
    const { report, lines } = await run([npm()], (req) =>
      req.url.hostname === 'api.npmjs.org'
        ? new Response(JSON.stringify({ downloads: 5, start: 'a', end: 'b', package: 'hostile' }), {
            headers: { 'content-type': 'application/json' },
          })
        : jsonFile('npm-hostile-strings.json'),
    );
    const scripts = checkOf(report, 'install-scripts');
    expect(scripts).toMatchObject({
      status: 'flagged',
      evidence: { scripts: { postinstall: expect.stringContaining('curl') } },
    });
    expect(
      scripts?.status === 'flagged' &&
        Object.keys(scripts.evidence.rule === 'install-scripts' ? scripts.evidence.scripts : {}),
    ).toEqual(['postinstall']);
    expect(checkOf(report, 'deprecated')).toMatchObject({ status: 'flagged' });
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).install).toBeUndefined();
    const text = lines.join('\n');
    expect(text).not.toContain('curl');
    expect(text).not.toContain('onerror');
    expect(text).not.toContain('\u202e');
    expect(text).not.toContain('\u0000');
    expect(text).not.toMatch(/\n::error::/);
    for (const line of lines) expect(line.startsWith('depgate: ')).toBe(true);
  });

  it.each([
    ['a packument for another name', 'npm-name-mismatch.json', 'schema'],
    ['a schema-invalid packument', 'npm-schema-invalid.json', 'schema'],
  ])('M3-AC8.1 %s is unknown, never not-found', async (_w, file, cause) => {
    const { report } = await run([npm()], () => jsonFile(file));
    expect(report.changes[0]?.registry).toEqual({ status: 'unknown', cause });
    expect(checkOf(report, 'not-found')).toEqual({ rule: 'not-found', status: 'unknown', cause });
  });

  it('M3-AC8.1 wrong-typed version fields make version checks unknown (schema)', async () => {
    const { report } = await run([npm()], (req) =>
      req.url.hostname === 'api.npmjs.org'
        ? jsonFile('npmdl-schema-invalid.json')
        : jsonFile('npm-version-wrong-types.json'),
    );
    expect(checkOf(report, 'install-scripts')).toEqual({
      rule: 'install-scripts',
      status: 'unknown',
      cause: 'schema',
    });
    expect(checkOf(report, 'deprecated')).toMatchObject({ status: 'unknown', cause: 'schema' });
    expect(checkOf(report, 'low-adoption')).toMatchObject({ status: 'unknown', cause: 'schema' });
    expect(checkOf(report, 'not-found')).toMatchObject({ status: 'unknown', cause: 'schema' });
    expect(report.diagnostics.map((d) => d.code).sort()).toEqual([
      'npm-downloads-unavailable',
      'npm-version-unavailable',
    ]);
  });

  it('M3-AC8.1 a packument over 20 MiB (generated, not committed) falls back and is never not-found', async () => {
    const { report } = await run([npm()], (req) =>
      req.url.pathname === '/hostile'
        ? new Response(streamOf(1024 * 1024, 21), {
            headers: { 'content-type': 'application/json' },
          })
        : req.url.hostname === 'api.npmjs.org'
          ? new Response(
              JSON.stringify({ downloads: 5000, start: 'a', end: 'b', package: 'hostile' }),
              {
                headers: { 'content-type': 'application/json' },
              },
            )
          : new Response(JSON.stringify({ name: 'hostile', version: '1.0.0' }), {
              headers: { 'content-type': 'application/json' },
            }),
    );
    expect(report.changes[0]?.registry.status).toBe('found');
    expect(checkOf(report, 'not-found')?.status).toBe('passed');
    expect(checkOf(report, 'new-package')).toEqual({
      rule: 'new-package',
      status: 'unknown',
      cause: 'too-large',
    });
    expect(checkOf(report, 'fresh-version')).toMatchObject({
      status: 'unknown',
      cause: 'too-large',
    });
  });

  it.each([
    ['403', 403],
    ['500', 500],
    ['429', 429],
  ])('M3-AC8.1 a %s with the not-found body is never not-found', async (_w, status) => {
    const { report } = await run(
      [npm()],
      () =>
        new Response('{"error":"Not found"}', {
          status,
          headers: { 'content-type': 'application/json' },
        }),
    );
    expect(report.changes[0]?.registry).toEqual({
      status: 'unknown',
      cause: `http-${String(status)}`,
    });
  });

  it('M3-AC8.1 a redirect off the allowlist and a redirect that ends in 404 are unknown', async () => {
    const off = await run(
      [npm()],
      () => new Response(null, { status: 302, headers: { location: 'https://evil.example/x' } }),
    );
    expect(off.report.changes[0]?.registry).toEqual({
      status: 'unknown',
      cause: 'redirect-refused',
    });
    const hop = await run([npm()], (req) =>
      req.url.pathname === '/hostile'
        ? new Response(null, { status: 301, headers: { location: '/elsewhere' } })
        : new Response('{"error":"Not found"}', {
            status: 404,
            headers: { 'content-type': 'application/json' },
          }),
    );
    expect(hop.report.changes[0]?.registry).toEqual({ status: 'unknown', cause: 'http-404' });
  });

  it('M3-AC8.1 PyPI: hostile file names are never requested; proto release keys stay data', async () => {
    const c = change({
      name: 'hostile-pkg',
      version: '2.0',
      ecosystem: 'PyPI',
      kind: 'changed',
      previousVersion: '1.0',
    });
    const { report } = await run([c], (req) => {
      if (req.url.pathname === '/pypi/hostile-pkg/json') return jsonFile('pypi-hostile.json');
      return jsonFile('integrity-schema-invalid.json');
    });
    expect(fake?.requests.map((r) => r.url.pathname)).toEqual([
      '/pypi/hostile-pkg/json',
      '/integrity/hostile-pkg/1.0/hostile_pkg-1.0.tar.gz/provenance',
    ]);
    expect(checkOf(report, 'provenance-regression')).toMatchObject({
      status: 'unknown',
      cause: 'schema',
    });
    expect(report.diagnostics.some((d) => d.code === 'pypi-provenance-unavailable')).toBe(true);
  });

  it('M3-AC8.1 a schema-invalid PyPI project is unknown', async () => {
    const c = change({ name: 'hostile-pkg', version: '2.0', ecosystem: 'PyPI' });
    const { report } = await run([c], () => jsonFile('pypi-schema-invalid.json'));
    expect(report.changes[0]?.registry).toEqual({ status: 'unknown', cause: 'schema' });
  });

  it('M3-AC8.1 hostile package names in the change are sanitised in the log', async () => {
    const c = change({
      name: 'hostile',
      version: '1.0.0\u202e\n::warning::x',
      lockfile: 'a\u202eb.json',
    });
    const { lines } = await run([c], () => new Response('', { status: 503 }));
    const text = lines.join('\n');
    expect(text).not.toContain('\u202e');
    expect(text).not.toMatch(/\n::warning::/);
  });

  it('M3-AC8.1 a poisoned cache cannot produce not-found or a pass', async () => {
    const store = new MemoryStore();
    const put = async (source: 'npm' | 'npmdl', identity: string, payload: unknown) => {
      const key = cacheKey(source, identity, NOW);
      await store.set(key, JSON.stringify({ v: 1, key, storedAt: NOW, payload }));
    };
    // A well-formed lie for another name, a malformed entry, and a "not found" marker.
    await put('npm', 'hostile\u00001.0.0', { name: 'evil', created: null, versions: [] });
    await put('npmdl', 'hostile', { notFound: true });
    const { report } = await run([npm()], () => new Response('', { status: 503 }), store);
    expect(report.changes[0]?.registry).toEqual({ status: 'unknown', cause: 'http-503' });
    expect(checkOf(report, 'not-found')).toMatchObject({ status: 'unknown' });
  });
});
