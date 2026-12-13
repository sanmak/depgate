import { afterEach, describe, expect, it, vi } from 'vitest';
import { Cache, cacheKey, MemoryStore } from '../../src/sources/cache.js';
import { createHttpClient, type HttpClient } from '../../src/sources/http.js';
import type { RegistryFacts } from '../../src/sources/registry/facts.js';
import {
  applies,
  DEADLINE_MS,
  evaluateTrust,
  fetchRegistryFacts,
  MAX_LOOKUPS,
  resolveOptions,
  TrustOptionsError,
} from '../../src/trust/index.js';
import { DEFAULT_OPTIONS } from '../../src/trust/rule.js';
import { TRUST_RULES, type DependencyChange, type VulnerabilityReport } from '../../src/types.js';
import {
  assertEgress,
  createFakeFetch,
  json,
  type FakeFetch,
  type Handler,
} from '../support/fake-fetch.js';
import { advisory, change, iso, NOW, DAY, vuln } from './helpers.js';

const SIGS = { npmPackument: { key: 'error', value: 'Not found' } };
const NPM_404 = () =>
  new Response('{"error":"Not found"}', {
    status: 404,
    headers: { 'content-type': 'application/json' },
  });

let fake: FakeFetch | null = null;
afterEach(() => {
  if (fake) assertEgress(fake.requests);
  fake = null;
  vi.useRealTimers();
});

function deps(handler: Handler) {
  fake = createFakeFetch(handler);
  const http = createHttpClient({
    fetch: fake.fetch,
    random: () => 0.5,
    sleep: () => Promise.resolve(),
    debug: null,
  });
  return {
    http,
    cache: new Cache(
      new MemoryStore(),
      () => NOW,
      () => undefined,
    ),
    now: () => NOW,
    signatures: SIGS,
  };
}

const requested = () => fake?.requests.map((r) => `${r.url.hostname}${r.url.pathname}`) ?? [];

function packument(name: string, versions: Record<string, string> = { '1.0.0': iso(400 * DAY) }) {
  return {
    name,
    time: { created: iso(800 * DAY), ...versions },
    versions: Object.fromEntries(Object.keys(versions).map((v) => [v, { version: v }])),
  };
}

const okRouter: Handler = (req) => {
  if (req.url.hostname === 'api.npmjs.org') {
    const name = decodeURIComponent(req.url.pathname.split('/last-week/')[1] ?? '');
    return json({ downloads: 5000, start: 'a', end: 'b', package: name });
  }
  // decodeURIComponent also turns the scoped `%2f` back into `/`.
  const name = decodeURIComponent(req.url.pathname.slice(1));
  if (name === 'missing') return NPM_404();
  return json(packument(name, { '1.0.0': iso(400 * DAY), '2.0.0': iso(400 * DAY) }));
};

/** Raw popular list (≥ 1 000 entries) containing `names`. */
function rawList(ecosystem: 'npm' | 'PyPI', names: string[]) {
  const packages = [
    ...names.map((name, i) => ({ name, downloads: 1e9 - i })),
    ...Array.from({ length: 1000 }, (_, i) => ({
      name: `zz-filler-${String(i).padStart(4, '0')}`,
      downloads: 10,
    })),
  ];
  return { schema: 1, ecosystem, source: 't', retrieved: '2026-12-01', period: 'p', packages };
}
const POPULAR = { npm: rawList('npm', ['lodash', 'express']), pypi: rawList('PyPI', ['requests']) };

const report = (
  changes: DependencyChange[],
  over: Parameters<typeof vuln>[1] = {},
): VulnerabilityReport => ({
  changes: changes.map((c) => vuln(c, over)),
  diagnostics: [],
  kevCatalogVersion: null,
  epssDate: null,
});

describe('options (M3-AC5.13, M3-AC5.14)', () => {
  it('M3-AC5.13 defaults are 30 days, 3 days, 100 weekly, no scopes', () => {
    expect(resolveOptions()).toEqual({
      newPackageDays: 30,
      freshVersionDays: 3,
      lowAdoptionWeekly: 100,
      allowScopes: [],
      allowPackages: [],
    });
    expect(resolveOptions({ newPackageDays: 7 }).newPackageDays).toBe(7);
  });

  it.each([['acme'], ['@'], ['@a/b'], ['@ acme']])('M3-AC5.14 invalid scope %s throws', (scope) => {
    expect(() => resolveOptions({ allowScopes: [scope] })).toThrow(TrustOptionsError);
  });

  it('M3-AC5.13 negative or non-finite thresholds throw', () => {
    expect(() => resolveOptions({ freshVersionDays: -1 })).toThrow(TrustOptionsError);
    expect(() => resolveOptions({ lowAdoptionWeekly: Number.NaN })).toThrow(TrustOptionsError);
  });
});

describe('private sources (M3-AC4.1, M3-AC4.2, M3-AC4.4)', () => {
  const priv = change({
    name: 'internal-tool',
    version: '1.0.0',
    registry: 'https://npm.corp.example',
  });
  const git = change({ name: 'gitdep', version: '1.0.0', origin: 'git' });
  const url = change({ name: 'urldep', version: '1.0.0', origin: 'url', ecosystem: 'PyPI' });

  it('M3-AC4.1 no request carries a private-source name', async () => {
    const d = deps(okRouter);
    await fetchRegistryFacts([priv, git, url], DEFAULT_OPTIONS, d);
    expect(requested()).toEqual([]);
  });

  it('M3-AC1.10 no request when nothing needs a lookup', async () => {
    const d = deps(okRouter);
    expect(await fetchRegistryFacts([], DEFAULT_OPTIONS, d)).toEqual({
      lookups: new Map(),
      skipped: new Map(),
      diagnostics: [],
    });
    expect(requested()).toEqual([]);
  });

  it('M3-AC4.2 registry checks are unknown (private-source), never passed; one not-looked-up diagnostic', async () => {
    const d = deps(okRouter);
    const facts = await fetchRegistryFacts([priv, git], DEFAULT_OPTIONS, d);
    const r = evaluateTrust([priv, git], report([priv, git]), facts, {
      now: d.now,
      popular: POPULAR,
    });
    for (const ct of r.changes) {
      expect(ct.registry).toEqual({ status: 'not-looked-up', cause: 'private-source' });
      for (const ch of ct.checks) {
        if (
          [
            'not-found',
            'new-package',
            'fresh-version',
            'low-adoption',
            'deprecated',
            'install-scripts',
          ].includes(ch.rule)
        )
          expect(ch, ch.rule).toEqual({
            rule: ch.rule,
            status: 'unknown',
            cause: 'private-source',
          });
      }
      expect(ct.checks.find((c) => c.rule === 'malicious')?.status).toBe('passed');
    }
    const diag = r.diagnostics.filter((x) => x.code === 'not-looked-up');
    expect(diag).toHaveLength(1);
    expect(diag[0]).toMatchObject({ impact: 'unverified', subjectCount: 2 });
  });

  it('M3-AC4.4 a public change with the same name is looked up; the private one is not', async () => {
    const pub = change({ name: 'internal-tool', version: '2.0.0' });
    const d = deps(okRouter);
    const facts = await fetchRegistryFacts([priv, pub], DEFAULT_OPTIONS, d);
    expect(requested()).toEqual([
      'registry.npmjs.org/internal-tool',
      'api.npmjs.org/downloads/point/last-week/internal-tool',
    ]);
    const r = evaluateTrust([priv, pub], report([priv, pub]), facts, {
      now: d.now,
      popular: POPULAR,
    });
    expect(r.changes[0]?.registry.status).toBe('not-looked-up');
    expect(r.changes[1]?.registry.status).toBe('found');
  });
});

describe('what is sent (M3-AC1.2)', () => {
  it('M3-AC1.2 requests carry only names, versions and registry file names, with no query', async () => {
    const changes = [
      change({ name: '@scope/pkg', version: '1.0.0' }),
      change({ name: 'lodash', version: '2.0.0', kind: 'changed', previousVersion: '1.0.0' }),
      change({ name: 'missing', version: '1.0.0' }),
    ];
    const d = deps(okRouter);
    await fetchRegistryFacts(changes, DEFAULT_OPTIONS, d);
    for (const r of fake?.requests ?? []) {
      expect(r.url.search).toBe('');
      expect(r.url.username + r.url.password).toBe('');
      expect(r.body).toBeNull();
    }
    expect(requested().sort()).toEqual(
      [
        'api.npmjs.org/downloads/point/last-week/@scope/pkg',
        'registry.npmjs.org/@scope%2fpkg',
        'registry.npmjs.org/lodash',
        'registry.npmjs.org/missing',
      ].sort(),
    );
  });
});

describe('lookups (M3-AC1.7, M3-AC1.8, M3-AC1.9)', () => {
  it('M3-AC1.7 one lookup per name across lockfiles, with the union of versions', async () => {
    const a = change({ name: 'lodash', version: '1.0.0', lockfile: 'a/package-lock.json' });
    const b = change({
      name: 'lodash',
      version: '2.0.0',
      lockfile: 'b/package-lock.json',
      kind: 'changed',
      previousVersion: '1.0.0',
    });
    const d = deps(okRouter);
    const facts = await fetchRegistryFacts([a, b], DEFAULT_OPTIONS, d);
    expect(requested().filter((p) => p.startsWith('registry'))).toEqual([
      'registry.npmjs.org/lodash',
    ]);
    const l = facts.lookups.get('npm\u0000lodash');
    expect(l?.status === 'found' && [...l.versions.keys()].sort()).toEqual(['1.0.0', '2.0.0']);
  });

  it('M3-AC1.8 more than 2 000 names: the rest are unknown (limit) with one diagnostic', async () => {
    const changes = Array.from({ length: MAX_LOOKUPS + 3 }, (_, i) =>
      change({ name: `p${String(i)}`, version: '1.0.0' }),
    );
    const d = deps(() => NPM_404());
    const facts = await fetchRegistryFacts(changes, DEFAULT_OPTIONS, d);
    expect(requested()).toHaveLength(MAX_LOOKUPS);
    const r = evaluateTrust(changes, report(changes), facts, { now: d.now, popular: POPULAR });
    expect(r.changes.at(-1)?.registry).toEqual({ status: 'unknown', cause: 'limit' });
    expect(r.changes.at(-1)?.checks[0]).toEqual({
      rule: 'not-found',
      status: 'unknown',
      cause: 'limit',
    });
    expect(r.diagnostics.find((x) => x.code === 'too-many-registry-lookups')?.subjectCount).toBe(3);
  });

  it('M3-AC1.9 the 120 s deadline aborts the client; pending lookups are unknown (deadline)', async () => {
    vi.useFakeTimers();
    let abort: () => void = () => undefined;
    const aborted = new Promise<void>((resolve) => {
      abort = resolve;
    });
    const http: HttpClient = {
      getJson: () => aborted.then(() => ({ ok: false, cause: 'deadline' }) as const),
      postJson: () => aborted.then(() => ({ ok: false, cause: 'deadline' }) as const),
      getJsonOrNotFound: () => aborted.then(() => ({ ok: false, cause: 'deadline' }) as const),
      getGitHubJson: () => Promise.resolve({ ok: false as const, cause: 'internal' as const }),
      abortAll: () => abort(),
    };
    const pending = fetchRegistryFacts(
      [change({ name: 'slow', version: '1.0.0' })],
      DEFAULT_OPTIONS,
      {
        http,
        now: () => NOW,
      },
    );
    await vi.advanceTimersByTimeAsync(DEADLINE_MS - 1);
    let settled = false;
    void pending.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const facts = await pending;
    expect(facts.lookups.get('npm\u0000slow')).toEqual({ status: 'unknown', cause: 'deadline' });
  });
});

describe('cache, isolation and the real deadline (M3-AC1.5, M3-AC1.6, M3-AC1.9, M3-AC7.5)', () => {
  it('M3-AC1.5 M3-AC1.6 a poisoned cache entry claiming not-found is rejected, reported and refetched', async () => {
    const store = new MemoryStore();
    for (const payload of [{ notFound: true }, { status: 'not-found' }]) {
      const key = cacheKey('npm', 'poisoned\u00001.0.0', NOW);
      await store.set(key, JSON.stringify({ v: 1, key, storedAt: NOW, payload }));
      fake = createFakeFetch(okRouter);
      const http = createHttpClient({
        fetch: fake.fetch,
        random: () => 0.5,
        sleep: () => Promise.resolve(),
        debug: null,
      });
      const c = change({
        name: 'poisoned',
        version: '1.0.0',
        kind: 'changed',
        previousVersion: '1.0.0',
      });
      const facts = await fetchRegistryFacts([c], DEFAULT_OPTIONS, {
        http,
        store,
        now: () => NOW,
        signatures: SIGS,
      });
      expect(facts.lookups.get('npm\u0000poisoned')?.status).toBe('found');
      expect(facts.diagnostics).toEqual([
        expect.objectContaining({ code: 'cache-rejected', cause: 'schema', impact: 'info' }),
      ]);
      const r = evaluateTrust([c], report([c]), facts, { now: () => NOW, popular: POPULAR });
      expect(r.diagnostics.some((d) => d.code === 'cache-rejected')).toBe(true);
      assertEgress(fake.requests);
    }
  });

  it('M3-AC7.5 one lookup that throws does not hide the others', async () => {
    const http: HttpClient = {
      getJson: (url, schema) =>
        Promise.resolve({
          ok: true,
          value: schema.parse({ downloads: 5000, start: 'a', end: 'b', package: 'good' }),
        }),
      postJson: () => Promise.reject(new Error('unused')),
      getJsonOrNotFound: (url, schema) =>
        url.endsWith('/bad')
          ? Promise.reject(new Error('boom'))
          : Promise.resolve({ ok: true, value: schema.parse(packument('good')) }),
      getGitHubJson: () => Promise.resolve({ ok: false as const, cause: 'internal' as const }),
      abortAll: () => undefined,
    };
    const facts = await fetchRegistryFacts(
      [change({ name: 'bad', version: '1.0.0' }), change({ name: 'good', version: '1.0.0' })],
      DEFAULT_OPTIONS,
      { http, now: () => NOW },
    );
    expect(facts.lookups.get('npm\u0000bad')).toEqual({ status: 'unknown', cause: 'internal' });
    expect(facts.lookups.get('npm\u0000good')?.status).toBe('found');
  });

  it('M3-AC1.9 with the real client, lookups still queued at 120 s fail with deadline (never not-found)', async () => {
    vi.useFakeTimers();
    // Each packument answers after 9 s (under the 10 s attempt timeout, so no retries or breaker);
    // 8 at a time, 200 names need about 225 s, so the tail meets the 120 s deadline.
    const d = deps(
      (req) =>
        new Promise<Response>((resolve) => {
          const name = decodeURIComponent(req.url.pathname.slice(1));
          setTimeout(() => resolve(json(packument(name))), 9_000);
        }),
    );
    const changes = Array.from({ length: 200 }, (_, i) =>
      change({
        name: `p${String(i)}`,
        version: '1.0.0',
        kind: 'changed',
        previousVersion: '1.0.0',
      }),
    );
    const pending = fetchRegistryFacts(changes, DEFAULT_OPTIONS, d);
    for (let t = 0; t < 130; t++) await vi.advanceTimersByTimeAsync(1_000);
    const facts = await pending;
    const statuses = [...facts.lookups.values()].map((l) =>
      l.status === 'unknown' ? l.cause : l.status,
    );
    expect(statuses).toContain('found');
    expect(statuses).toContain('deadline');
    expect(statuses).not.toContain('not-found');
  });
});

describe('report (M3-AC7.1, M3-AC7.2, M3-AC7.6)', () => {
  it('M3-AC7.1 one entry per change in input order, nine checks in §5 order', async () => {
    const changes = [
      change({ name: 'express', version: '1.0.0' }),
      change({ name: 'missing', version: '1.0.0' }),
      change({ name: 'lodash', version: '2.0.0', kind: 'changed', previousVersion: '1.0.0' }),
    ];
    const d = deps(okRouter);
    const facts = await fetchRegistryFacts(changes, DEFAULT_OPTIONS, d);
    const r = evaluateTrust(changes, report(changes), facts, { now: d.now, popular: POPULAR });
    expect(r.changes.map((c) => c.change)).toEqual(changes);
    for (const ct of r.changes) expect(ct.checks.map((c) => c.rule)).toEqual([...TRUST_RULES]);
    expect(r.changes[1]?.registry).toEqual({ status: 'not-found', level: 'package' });
    expect(r.changes[1]?.checks[0]).toMatchObject({
      status: 'flagged',
      evidence: { level: 'package' },
    });
    expect(r.popular).toEqual({ npm: '2026-12-01', pypi: '2026-12-01' });
  });

  it('M3-AC7.2 applicability follows the overview table', () => {
    const added = change();
    const changed = change({ kind: 'changed', previousVersion: '1.0.0' });
    const py = change({ ecosystem: 'PyPI', kind: 'changed', previousVersion: '1.0' });
    expect(TRUST_RULES.filter((r) => applies(r, added))).toEqual([
      'not-found',
      'malicious',
      'typosquat',
      'new-package',
      'fresh-version',
      'install-scripts',
      'low-adoption',
      'deprecated',
    ]);
    expect(TRUST_RULES.filter((r) => applies(r, changed))).toEqual([
      'malicious',
      'fresh-version',
      'provenance-regression',
      'install-scripts',
      'deprecated',
    ]);
    expect(TRUST_RULES.filter((r) => applies(r, py))).toEqual([
      'malicious',
      'fresh-version',
      'provenance-regression',
    ]);
  });

  it('M3-AC7.6 each ChangeTrust.change is the identical M1 object (with previousSource)', async () => {
    const swapped = change({
      name: 'x',
      version: '1.0.0',
      kind: 'changed',
      previousVersion: '1.0.0',
      registry: 'https://npm.corp.example',
      previousSource: { origin: 'registry', registry: null },
    });
    const facts = await fetchRegistryFacts([swapped], DEFAULT_OPTIONS, deps(okRouter));
    const r = evaluateTrust([swapped], report([swapped]), facts, {
      now: () => NOW,
      popular: POPULAR,
    });
    expect(r.changes[0]?.change).toBe(swapped);
  });

  it('M3-AC5.2 M2 entries match by identity or change key, never by name alone', () => {
    const a = change({ name: 'evil', version: '1.0.0', lockfile: 'a.json' });
    const b = change({ name: 'evil', version: '1.0.0', lockfile: 'b.json' });
    const copyOfA = { ...a };
    const vulns: VulnerabilityReport = {
      changes: [vuln(copyOfA, { advisories: [advisory('MAL-1', true)] })],
      diagnostics: [],
      kevCatalogVersion: null,
      epssDate: null,
    };
    const facts: RegistryFacts = {
      lookups: new Map(),
      skipped: new Map([
        [a, 'private-source'],
        [b, 'private-source'],
      ]),
      diagnostics: [],
    };
    const r = evaluateTrust([a, b], vulns, facts, { now: () => NOW, popular: POPULAR });
    expect(r.changes[0]?.checks[1]?.status).toBe('flagged'); // same change key
    expect(r.changes[1]?.checks[1]).toEqual({
      rule: 'malicious',
      status: 'unknown',
      cause: 'internal',
    });
  });
});

describe('diagnostics and failures (M3-AC1.4, M3-AC6.2, M3-AC7.5)', () => {
  it('M3-AC1.4 an unavailable packument emits npm-unavailable with the change key', async () => {
    const c = change({ name: 'down', version: '1.0.0' });
    const d = deps(() => new Response('', { status: 503 }));
    const facts = await fetchRegistryFacts([c], DEFAULT_OPTIONS, d);
    const r = evaluateTrust([c], report([c]), facts, { now: d.now, popular: POPULAR });
    expect(r.diagnostics.find((x) => x.code === 'npm-unavailable')).toMatchObject({
      cause: 'http-503',
      impact: 'unverified',
      subjects: ['package-lock.json\u0000down\u00001.0.0'],
    });
    expect(r.changes[0]?.checks[0]).toEqual({
      rule: 'not-found',
      status: 'unknown',
      cause: 'http-503',
    });
  });

  it('M3-AC2.5 a downloads failure emits npm-downloads-unavailable and never affects not-found', async () => {
    const c = change({ name: 'nodl', version: '1.0.0' });
    const d = deps((req) =>
      req.url.hostname === 'api.npmjs.org'
        ? new Response('', { status: 404 })
        : json(packument('nodl')),
    );
    const facts = await fetchRegistryFacts([c], DEFAULT_OPTIONS, d);
    const r = evaluateTrust([c], report([c]), facts, { now: d.now, popular: POPULAR });
    expect(r.changes[0]?.checks[0]?.status).toBe('passed');
    expect(r.diagnostics.find((x) => x.code === 'npm-downloads-unavailable')?.cause).toBe(
      'http-404',
    );
  });

  it('M3-AC5.6 a clock-skewed publish time emits publish-time-invalid (clock-skew)', async () => {
    const c = change({ name: 'future', version: '1.0.0' });
    const d = deps((req) =>
      req.url.hostname === 'api.npmjs.org'
        ? json({ downloads: 5000, start: 'a', end: 'b', package: 'future' })
        : json({
            name: 'future',
            time: { created: iso(-DAY), '1.0.0': iso(-DAY) },
            versions: { '1.0.0': {} },
          }),
    );
    const facts = await fetchRegistryFacts([c], DEFAULT_OPTIONS, d);
    const r = evaluateTrust([c], report([c]), facts, { now: d.now, popular: POPULAR });
    expect(r.diagnostics.find((x) => x.code === 'publish-time-invalid')?.cause).toBe('clock-skew');
  });

  it('M3-AC6.2 an invalid bundled list emits popular-list-invalid; typosquat unknown; others unaffected', async () => {
    const c = change({ name: 'lodahs', version: '1.0.0' });
    const facts = await fetchRegistryFacts([c], DEFAULT_OPTIONS, deps(okRouter));
    const r = evaluateTrust([c], report([c]), facts, {
      now: () => NOW,
      popular: { npm: { bad: true }, pypi: POPULAR.pypi },
    });
    expect(r.changes[0]?.checks[2]).toEqual({
      rule: 'typosquat',
      status: 'unknown',
      cause: 'schema',
    });
    expect(r.changes[0]?.checks[0]?.status).toBe('passed');
    expect(r.diagnostics.find((x) => x.code === 'popular-list-invalid')).toMatchObject({
      impact: 'degraded',
    });
    expect(r.popular.npm).toBeNull();
  });

  it('M3-AC7.5 a throw during lookups makes every lookup unknown (internal), never not-found', async () => {
    const http: HttpClient = {
      getJson: () => Promise.reject(new Error('boom')),
      postJson: () => Promise.reject(new Error('boom')),
      getJsonOrNotFound: () => Promise.reject(new Error('boom')),
      getGitHubJson: () => Promise.resolve({ ok: false as const, cause: 'internal' as const }),
      abortAll: () => undefined,
    };
    const c = change({ name: 'x', version: '1.0.0' });
    const facts = await fetchRegistryFacts([c], DEFAULT_OPTIONS, { http, now: () => NOW });
    expect(facts.lookups.get('npm\u0000x')).toEqual({ status: 'unknown', cause: 'internal' });
    const r = evaluateTrust([c], report([c]), facts, { now: () => NOW, popular: POPULAR });
    expect(r.changes[0]?.checks[0]).toEqual({
      rule: 'not-found',
      status: 'unknown',
      cause: 'internal',
    });
  });

  it('M3-AC7.5 a throw during evaluation makes applicable checks unknown (internal)', () => {
    const c = change({ name: 'x', version: '1.0.0' });
    const lookups = new Map();
    lookups.get = () => {
      throw new Error('boom');
    };
    const r = evaluateTrust(
      [c],
      report([c]),
      { lookups, skipped: new Map(), diagnostics: [] },
      { now: () => NOW, popular: POPULAR },
    );
    expect(r.changes[0]?.registry).toEqual({ status: 'unknown', cause: 'internal' });
    expect(
      r.changes[0]?.checks.every((ch) => ch.status === 'unknown' || ch.status === 'not-applicable'),
    ).toBe(true);
    expect(r.changes[0]?.checks.find((ch) => ch.rule === 'provenance-regression')?.status).toBe(
      'not-applicable',
    );
    expect(r.diagnostics[0]).toMatchObject({ code: 'npm-unavailable', cause: 'internal' });
  });
});
