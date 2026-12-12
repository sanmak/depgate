import { afterEach, describe, expect, it, vi } from 'vitest';
import { Cache } from '../../src/sources/cache.js';
import { createHttpClient } from '../../src/sources/http.js';
import { DEADLINE_MS, lookupVulnerabilities } from '../../src/sources/lookup.js';
import type { OsvRecord } from '../../src/sources/schemas.js';
import type { DependencyChange } from '../../src/types.js';
import {
  assertEgress,
  createFakeFetch,
  json,
  type FakeFetch,
  type Handler,
  type RecordedRequest,
} from '../support/fake-fetch.js';

const T0 = Date.UTC(2026, 11, 12, 10);
const MOD = '2026-10-17T02:55:38Z';
let fake: FakeFetch | null = null;
afterEach(() => {
  if (fake) assertEgress(fake.requests);
  fake = null;
  vi.useRealTimers();
});

const change = (
  name: string,
  version: string,
  extra: Partial<DependencyChange> = {},
): DependencyChange => ({
  pkg: { ecosystem: 'npm', name, version },
  kind: 'added',
  direct: true,
  lockfile: 'package-lock.json',
  scope: 'runtime',
  origin: 'registry',
  registry: null,
  ...extra,
});

const record = (
  id: string,
  fixed: string,
  aliases: string[] = [],
  extra: Partial<OsvRecord> = {},
): OsvRecord => ({
  id,
  modified: MOD,
  aliases,
  summary: `${id} summary`,
  severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:H/UI:N/S:U/C:H/I:H/A:H' }],
  affected: [
    {
      package: { ecosystem: 'npm', name: 'lodash' },
      ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed }] }],
    },
  ],
  ...extra,
});

interface World {
  vulns: Record<string, string[]>; // "name@version" → ids
  records: Record<string, OsvRecord>;
  kev: string[];
  epss: Record<string, string>;
}

function router(world: World, override?: (req: RecordedRequest) => Response | null): Handler {
  return (req) => {
    const o = override?.(req);
    if (o) return o;
    if (req.url.pathname === '/v1/querybatch') {
      const { queries } = JSON.parse(req.body ?? '{}') as {
        queries: { package: { name: string }; version: string }[];
      };
      return json({
        results: queries.map((q) => {
          const ids = world.vulns[`${q.package.name}@${q.version}`] ?? [];
          return ids.length ? { vulns: ids.map((id) => ({ id, modified: MOD })) } : {};
        }),
      });
    }
    if (req.url.pathname.startsWith('/v1/vulns/')) {
      const id = decodeURIComponent(req.url.pathname.slice('/v1/vulns/'.length));
      const r = world.records[id];
      return r ? json(r) : json({ code: 5, message: 'Vulnerability not found' }, { status: 404 });
    }
    if (req.url.hostname === 'www.cisa.gov') {
      return json({
        catalogVersion: '2026.12.11',
        dateReleased: '2026-12-11T20:18:40Z',
        count: world.kev.length,
        vulnerabilities: world.kev.map((cveID) => ({
          cveID,
          vendorProject: 'v',
          product: 'p',
          vulnerabilityName: 'n',
          dateAdded: '2024-01-01',
          shortDescription: 's',
          requiredAction: 'r',
          dueDate: '2024-01-22',
        })),
      });
    }
    if (req.url.hostname === 'api.first.org') {
      const cves = (req.url.searchParams.get('cve') ?? '').split(',');
      const data = cves
        .filter((c) => world.epss[c])
        .map((cve) => ({ cve, epss: world.epss[cve], percentile: '0.9', date: '2026-12-11' }));
      return json({ status: 'OK', total: data.length, offset: 0, limit: 100, data });
    }
    return new Response('', { status: 404 });
  };
}

function run(changes: DependencyChange[], handler: Handler) {
  fake = createFakeFetch(handler);
  const now = () => T0;
  const http = createHttpClient({
    fetch: fake.fetch,
    sleep: () => Promise.resolve(),
    debug: null,
    now,
  });
  const info: string[] = [];
  return {
    info,
    report: lookupVulnerabilities(changes, { http, now, info: (l) => info.push(l) }),
  };
}

const LODASH: World = {
  vulns: { 'lodash@4.17.15': ['GHSA-a', 'GHSA-b'] },
  records: {
    'GHSA-a': record('GHSA-a', '4.17.21', ['CVE-2021-23337']),
    'GHSA-b': record('GHSA-b', '4.18.0', ['CVE-2026-4800']),
  },
  kev: ['CVE-2021-23337'],
  epss: { 'CVE-2021-23337': '0.136370000' },
};

describe('lookupVulnerabilities', () => {
  it('M2-AC6.1 returns one entry per change, in order, with groups, enrichment and fixes', async () => {
    const changes = [change('lodash', '4.17.15'), change('left-pad', '1.3.0')];
    const r = await run(changes, router(LODASH)).report;
    expect(r.changes.map((c) => [c.change.pkg.name, c.status, c.basis])).toEqual([
      ['lodash', 'checked', 'registry-version'],
      ['left-pad', 'checked', 'registry-version'],
    ]);
    const [a, b] = r.changes[0]?.advisories ?? [];
    expect(a).toMatchObject({
      primaryId: 'GHSA-a',
      cves: ['CVE-2021-23337'],
      cvss: { score: 7.2, version: '3.1' },
      kev: { status: 'listed', cve: 'CVE-2021-23337' },
      epss: { status: 'scored', score: 0.13637 },
      fixed: '4.17.21',
    });
    expect(b).toMatchObject({
      primaryId: 'GHSA-b',
      kev: { status: 'not-listed' },
      epss: { status: 'not-scored' },
      fixed: '4.18.0',
    });
    expect(r.changes[0]?.fixAll).toBe('4.18.0');
    expect(r.changes[1]?.advisories).toEqual([]);
    expect(r.kevCatalogVersion).toBe('2026.12.11');
    expect(r.epssDate).toBe('2026-12-11');
    expect(r.diagnostics).toEqual([]);
  });

  it('M2-AC2.1 queries git, url and custom-registry packages too, marked claimed-version', async () => {
    const changes = [
      change('a', '1.0.0', { origin: 'git' }),
      change('b', '1.0.0', { origin: 'url' }),
      change('c', '1.0.0', { registry: 'https://npm.internal.example' }),
    ];
    const r = await run(changes, router(LODASH)).report;
    const sent = JSON.parse(fake?.requests[0]?.body ?? '{}') as {
      queries: { package: { name: string } }[];
    };
    expect(sent.queries.map((q) => q.package.name)).toEqual(['a', 'b', 'c']);
    expect(r.changes.map((c) => c.basis)).toEqual([
      'claimed-version',
      'claimed-version',
      'registry-version',
    ]);
  });

  it('M2-AC2.4 no changes means no request', async () => {
    const r = await run([], router(LODASH)).report;
    expect(r).toEqual({ changes: [], diagnostics: [], kevCatalogVersion: null, epssDate: null });
    expect(fake?.requests).toHaveLength(0);
  });

  it('M2-AC3.4 KEV is not fetched when no advisory has a CVE', async () => {
    const world: World = {
      ...LODASH,
      records: { 'GHSA-a': record('GHSA-a', '4.17.21'), 'GHSA-b': record('GHSA-b', '4.18.0') },
    };
    const r = await run([change('lodash', '4.17.15')], router(world)).report;
    expect(fake?.requests.some((q) => q.url.hostname === 'www.cisa.gov')).toBe(false);
    expect(fake?.requests.some((q) => q.url.hostname === 'api.first.org')).toBe(false);
    // KEV lists only CVEs: a detailed group without one is not listed, whether or not
    // another group in the run made the feed load.
    expect(r.changes[0]?.advisories.map((a) => a.kev.status)).toEqual(['not-listed', 'not-listed']);
  });

  it('M2-AC3.4 a CVE-less group is not-listed even when the feed loads for another group', async () => {
    const world: World = {
      ...LODASH,
      records: {
        'GHSA-a': record('GHSA-a', '4.17.21', ['CVE-2021-23337']),
        'GHSA-b': record('GHSA-b', '4.18.0'),
      },
      kev: [],
    };
    const r = await run([change('lodash', '4.17.15')], router(world)).report;
    expect(fake?.requests.some((q) => q.url.hostname === 'www.cisa.gov')).toBe(true);
    expect(r.changes[0]?.advisories.map((a) => a.kev.status)).toEqual(['not-listed', 'not-listed']);
  });

  it('M2-AC2.11 a failed record makes the change unknown, its group ids-only with KEV/EPSS unknown and no fixAll', async () => {
    const world: World = {
      ...LODASH,
      records: { 'GHSA-a': LODASH.records['GHSA-a'] as OsvRecord },
    };
    const r = await run([change('lodash', '4.17.15')], router(world)).report;
    const c = r.changes[0];
    expect(c?.status).toBe('unknown');
    expect(c?.fixAll).toBeNull();
    expect(c?.advisories[1]).toMatchObject({
      primaryId: 'GHSA-b',
      details: false,
      kev: { status: 'unknown' },
      epss: { status: 'unknown' },
      fixed: null,
    });
    expect(r.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'osv-record-unavailable',
        cause: 'http-404',
        subjects: ['GHSA-b'],
      }),
    );
  });

  it('M2-AC3.4 a failed KEV feed leaves KEV unknown with kev-unavailable', async () => {
    const r = await run(
      [change('lodash', '4.17.15')],
      router(LODASH, (req) =>
        req.url.hostname === 'www.cisa.gov' ? new Response('', { status: 404 }) : null,
      ),
    ).report;
    expect(r.changes[0]?.advisories[0]?.kev).toEqual({ status: 'unknown' });
    expect(r.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'kev-unavailable', impact: 'degraded', cause: 'http-404' }),
    );
    expect(r.kevCatalogVersion).toBeNull();
  });

  it('M2-AC3.5 a failed EPSS batch leaves EPSS unknown with epss-unavailable', async () => {
    const r = await run(
      [change('lodash', '4.17.15')],
      router(LODASH, (req) =>
        req.url.hostname === 'api.first.org' ? new Response('', { status: 404 }) : null,
      ),
    ).report;
    expect(r.changes[0]?.advisories.map((a) => a.epss.status)).toEqual(['unknown', 'unknown']);
    expect(r.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'epss-unavailable', subjectCount: 2 }),
    );
  });

  it('M2-AC6.2 OSV unreachable: every change unknown, osv-unavailable, breaker bounds attempts', async () => {
    const changes = [change('lodash', '4.17.15'), change('x', '1.0.0')];
    const r = await run(changes, () => new TypeError('fetch failed')).report;
    expect(r.changes.map((c) => c.status)).toEqual(['unknown', 'unknown']);
    expect(r.diagnostics).toEqual([
      expect.objectContaining({
        code: 'osv-unavailable',
        impact: 'unverified',
        cause: 'network',
        subjectCount: 2,
      }),
    ]);
    expect(fake?.requests.length).toBeLessThanOrEqual(12);
  });

  it('M2-AC6.3 stops at the 120 s deadline: unfinished work is unknown with cause deadline', async () => {
    vi.useFakeTimers();
    const pending = run(
      [change('lodash', '4.17.15')],
      () => new Promise<Response>(() => undefined),
    ).report;
    for (let t = 0; t < DEADLINE_MS + 60_000; t += 5_000) await vi.advanceTimersByTimeAsync(5_000);
    const r = await pending;
    expect(r.changes[0]?.status).toBe('unknown');
    expect(r.diagnostics.map((d) => [d.code, d.cause])).toContainEqual([
      'osv-unavailable',
      expect.stringMatching(/^(deadline|timeout)$/),
    ]);
  });

  it('M2-AC6.3 the deadline aborts in-flight requests', async () => {
    vi.useFakeTimers();
    const pending = run(
      [change('lodash', '4.17.15')],
      () => new Promise<Response>(() => undefined),
    ).report;
    await vi.advanceTimersByTimeAsync(DEADLINE_MS + 1);
    for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(1_000);
    const r = await pending;
    expect(r.changes[0]?.status).toBe('unknown');
  });

  it('M2-AC6.6 an internal error marks every change unknown with cause internal and no stack', async () => {
    const throwing = new Cache(
      {
        get: () => Promise.reject(new Error('boom\n    at secret (/x.js:1:1)')),
        set: () => Promise.resolve(),
        delete: () => Promise.resolve(),
      },
      () => T0,
      () => undefined,
    );
    fake = createFakeFetch(router(LODASH));
    const r = await lookupVulnerabilities([change('lodash', '4.17.15')], {
      http: createHttpClient({ fetch: fake.fetch, debug: null }),
      cache: throwing,
    });
    expect(r.changes[0]?.status).toBe('unknown');
    expect(r.diagnostics).toEqual([
      expect.objectContaining({
        code: 'osv-unavailable',
        cause: 'internal',
        message: 'internal error',
      }),
    ]);
  });

  it('M2-AC2.9 more than 10 000 changes: the rest are unknown with too-many-packages', async () => {
    const changes = Array.from({ length: 10_002 }, (_, i) => change('p', `1.0.${String(i)}`));
    const r = await run(changes, router(LODASH)).report;
    expect(r.changes.slice(-2).map((c) => c.status)).toEqual(['unknown', 'unknown']);
    expect(r.changes[0]?.status).toBe('checked');
    expect(r.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'too-many-packages', subjectCount: 2 }),
    );
  });

  it('M2-AC2.6 a withdrawn advisory is dropped and logged as info', async () => {
    const world: World = {
      ...LODASH,
      records: {
        ...LODASH.records,
        'GHSA-b': record('GHSA-b', '4.18.0', [], { withdrawn: '2026-01-01T00:00:00Z' }),
      },
    };
    const { report, info } = run([change('lodash', '4.17.15')], router(world));
    const r = await report;
    expect(r.changes[0]?.advisories.map((a) => a.primaryId)).toEqual(['GHSA-a']);
    expect(r.changes[0]?.status).toBe('checked');
    expect(info).toEqual(['depgate: withdrawn advisory GHSA-b ignored']);
  });

  it('M2-AC2.7 a MAL- record marks the group malicious', async () => {
    const world: World = {
      vulns: { 'evil@1.0.0': ['MAL-2025-1'] },
      records: {
        'MAL-2025-1': {
          ...record('MAL-2025-1', '9.9.9'),
          affected: [
            {
              package: { ecosystem: 'npm', name: 'evil' },
              ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }] }],
            },
          ],
        },
      },
      kev: [],
      epss: {},
    };
    const r = await run([change('evil', '1.0.0')], router(world)).report;
    expect(r.changes[0]?.advisories[0]).toMatchObject({
      primaryId: 'MAL-2025-1',
      malicious: true,
      fixed: null,
    });
    expect(r.changes[0]?.fixAll).toBeNull();
  });
});

describe('data sent to third parties (M2-AC3.6, M2-AC1.9)', () => {
  it('M2-AC3.6 only triples, advisory ids and CVE ids leave the runner', async () => {
    const secretPath = 'secret-org/secret-repo/packages/app/package-lock.json';
    const secretRegistry = 'https://npm.secret-org.internal/';
    await run(
      [
        change('lodash', '4.17.15', {
          lockfile: secretPath,
          registry: secretRegistry,
          direct: false,
          scope: 'development',
        }),
      ],
      router(LODASH),
    ).report;
    const everything = (fake?.requests ?? [])
      .map((r) => `${r.url.href} ${r.body ?? ''} ${JSON.stringify(r.headers)}`)
      .join('\n');
    for (const secret of ['secret-org', 'secret-repo', 'package-lock', 'internal', 'development']) {
      expect(everything).not.toContain(secret);
    }
    expect(new Set(fake?.requests.map((r) => r.url.hostname))).toEqual(
      new Set(['api.osv.dev', 'www.cisa.gov', 'api.first.org']),
    );
  });
});
