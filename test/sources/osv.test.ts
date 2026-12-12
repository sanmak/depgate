import { afterEach, describe, expect, it } from 'vitest';
import { Cache, MemoryStore } from '../../src/sources/cache.js';
import { createHttpClient } from '../../src/sources/http.js';
import {
  fetchRecords,
  isWithdrawn,
  matchAffected,
  queryAll,
  tripleKey,
  type Triple,
} from '../../src/sources/osv.js';
import type { OsvRecord } from '../../src/sources/schemas.js';
import {
  assertEgress,
  createFakeFetch,
  json,
  type FakeFetch,
  type Handler,
} from '../support/fake-fetch.js';

const T0 = Date.UTC(2026, 11, 12, 10);
const MOD = '2026-10-17T02:55:38.085813Z';
let fake: FakeFetch | null = null;
afterEach(() => {
  if (fake) assertEgress(fake.requests);
  fake = null;
});

function deps(handler: Handler, now = () => T0) {
  fake = createFakeFetch(handler);
  const http = createHttpClient({
    fetch: fake.fetch,
    sleep: () => Promise.resolve(),
    debug: null,
    now,
  });
  const cache = new Cache(new MemoryStore(), now, () => undefined);
  return { http, cache };
}

const npm = (name: string, version: string): Triple => ({ ecosystem: 'npm', name, version });
const record = (id: string, extra: Partial<OsvRecord> = {}): OsvRecord => ({
  id,
  modified: MOD,
  affected: [
    {
      package: { ecosystem: 'npm', name: 'lodash' },
      ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '4.17.21' }] }],
    },
  ],
  ...extra,
});

type Query = { package: { ecosystem: string; name: string }; version: string; page_token?: string };
const queriesOf = (body: string | null): Query[] =>
  (JSON.parse(body ?? '{}') as { queries: Query[] }).queries;

describe('querybatch (M2-AC2.1 – M2-AC2.4)', () => {
  it('M2-AC2.1 sends one query per distinct triple, npm and PyPI, as reported', async () => {
    const d = deps((req) => json({ results: queriesOf(req.body).map(() => ({})) }));
    const triples: Triple[] = [
      npm('lodash', '4.17.15'),
      { ecosystem: 'PyPI', name: 'requests', version: '2.19.0' },
      npm('lodash', '4.17.15'),
    ];
    const out = await queryAll(d.http, d.cache, triples);
    expect(fake?.requests).toHaveLength(1);
    expect(queriesOf(fake?.requests[0]?.body ?? null)).toEqual([
      { package: { ecosystem: 'npm', name: 'lodash' }, version: '4.17.15' },
      { package: { ecosystem: 'PyPI', name: 'requests' }, version: '2.19.0' },
    ]);
    expect(out.get(tripleKey(triples[0] as Triple))).toEqual({ ids: [], complete: true });
  });

  it('M2-AC2.2 sends at most 1 000 queries per request', async () => {
    const d = deps((req) => json({ results: queriesOf(req.body).map(() => ({})) }));
    const triples = Array.from({ length: 1001 }, (_, i) => npm('pkg', `1.0.${String(i)}`));
    const out = await queryAll(d.http, d.cache, triples);
    expect(fake?.requests.map((r) => queriesOf(r.body).length)).toEqual([1000, 1]);
    expect([...out.values()].every((o) => o.complete)).toBe(true);
  });

  it('M2-AC2.2 a results length mismatch marks the whole chunk osv-incomplete (schema)', async () => {
    const d = deps(() => json({ results: [{}] }));
    const out = await queryAll(d.http, d.cache, [npm('a', '1.0.0'), npm('b', '1.0.0')]);
    for (const o of out.values())
      expect(o).toEqual({
        ids: [],
        complete: false,
        failure: { code: 'osv-incomplete', cause: 'schema' },
      });
  });

  it('M2-AC2.8 a failed chunk marks its triples osv-unavailable, others continue', async () => {
    const d = deps((req, i) =>
      i === 0
        ? new Response('', { status: 400 })
        : json({ results: queriesOf(req.body).map(() => ({})) }),
    );
    const triples = Array.from({ length: 1001 }, (_, i) => npm('pkg', `1.0.${String(i)}`));
    const out = await queryAll(d.http, d.cache, triples);
    expect(out.get(tripleKey(npm('pkg', '1.0.0')))?.failure).toEqual({
      code: 'osv-unavailable',
      cause: 'http-400',
    });
    expect(out.get(tripleKey(npm('pkg', '1.0.1000')))).toEqual({ ids: [], complete: true });
  });

  it('M2-AC2.3 follows next_page_token for only the paged queries and de-duplicates', async () => {
    const d = deps((req) => {
      const qs = queriesOf(req.body);
      return json({
        results: qs.map((q) =>
          q.package.name === 'big'
            ? q.page_token === undefined
              ? { vulns: [{ id: 'GHSA-1', modified: MOD }], next_page_token: 'p2' }
              : {
                  vulns: [
                    { id: 'GHSA-1', modified: MOD },
                    { id: 'GHSA-2', modified: MOD },
                  ],
                }
            : {},
        ),
      });
    });
    const out = await queryAll(d.http, d.cache, [npm('big', '1.0.0'), npm('small', '1.0.0')]);
    expect(queriesOf(fake?.requests[1]?.body ?? null)).toEqual([
      { package: { ecosystem: 'npm', name: 'big' }, version: '1.0.0', page_token: 'p2' },
    ]);
    expect(out.get(tripleKey(npm('big', '1.0.0')))).toEqual({
      ids: [
        { id: 'GHSA-1', modified: MOD },
        { id: 'GHSA-2', modified: MOD },
      ],
      complete: true,
    });
  });

  it('M2-AC2.3 stops after 10 pages: partial ids kept, incomplete, not cached', async () => {
    let n = 0;
    const d = deps(() =>
      json({
        results: [
          { vulns: [{ id: `GHSA-${String(n++)}`, modified: MOD }], next_page_token: 'more' },
        ],
      }),
    );
    const out = await queryAll(d.http, d.cache, [npm('big', '1.0.0')]);
    const o = out.get(tripleKey(npm('big', '1.0.0')));
    expect(fake?.requests).toHaveLength(10);
    expect(o?.ids).toHaveLength(10);
    expect(o?.complete).toBe(false);
    expect(o?.failure).toEqual({ code: 'osv-incomplete', cause: 'limit' });
    // Not cached: a second run queries again.
    await queryAll(d.http, d.cache, [npm('big', '1.0.0')]);
    expect(fake?.requests.length).toBeGreaterThan(10);
  });

  it('M2-AC2.3 a failed page keeps the ids found so far and is osv-unavailable', async () => {
    const d = deps((_req, i) =>
      i === 0
        ? json({ results: [{ vulns: [{ id: 'GHSA-1', modified: MOD }], next_page_token: 'p2' }] })
        : new Response('', { status: 404 }),
    );
    const out = await queryAll(d.http, d.cache, [npm('big', '1.0.0')]);
    expect(out.get(tripleKey(npm('big', '1.0.0')))).toEqual({
      ids: [{ id: 'GHSA-1', modified: MOD }],
      complete: false,
      failure: { code: 'osv-unavailable', cause: 'http-404' },
    });
  });

  it('M2-AC2.4 no triples means no request', async () => {
    const d = deps(() => json({ results: [] }));
    expect((await queryAll(d.http, d.cache, [])).size).toBe(0);
    expect(fake?.requests).toHaveLength(0);
  });

  it('M2-AC4.1 complete query results are cached per triple', async () => {
    const d = deps((req) =>
      json({
        results: queriesOf(req.body).map(() => ({ vulns: [{ id: 'GHSA-1', modified: MOD }] })),
      }),
    );
    await queryAll(d.http, d.cache, [npm('a', '1.0.0')]);
    const again = await queryAll(d.http, d.cache, [npm('a', '1.0.0'), npm('b', '1.0.0')]);
    expect(queriesOf(fake?.requests[1]?.body ?? null).map((q) => q.package.name)).toEqual(['b']);
    expect(again.get(tripleKey(npm('a', '1.0.0')))?.ids).toEqual([{ id: 'GHSA-1', modified: MOD }]);
  });
});

describe('record fetches (M2-AC2.5, M2-AC2.9, M2-AC4.4)', () => {
  it('M2-AC2.5 fetches each distinct id once, path-encoded', async () => {
    const d = deps((req) =>
      json(record(decodeURIComponent(req.url.pathname.split('/').pop() ?? ''))),
    );
    const out = await fetchRecords(d.http, d.cache, [
      { id: 'GHSA-1', modified: MOD },
      { id: 'PYSEC-2018:28', modified: MOD },
      { id: 'GHSA-1', modified: MOD },
    ]);
    expect(fake?.requests.map((r) => r.url.pathname).sort()).toEqual([
      '/v1/vulns/GHSA-1',
      '/v1/vulns/PYSEC-2018%3A28',
    ]);
    expect((out.get('GHSA-1') as OsvRecord).id).toBe('GHSA-1');
  });

  it('M2-AC2.5 an id failing the pattern is never fetched and is reported invalid-id', async () => {
    const d = deps(() => json(record('x')));
    const out = await fetchRecords(d.http, d.cache, [
      { id: '../../evil?x', modified: MOD },
      { id: '\u202eGHSA', modified: MOD },
    ]);
    expect(fake?.requests).toHaveLength(0);
    expect(out.get('../../evil?x')).toEqual({ failed: 'invalid-id' });
    expect(out.get('\u202eGHSA')).toEqual({ failed: 'invalid-id' });
  });

  it('M2-AC2.5 a record whose id differs from the requested id is a mismatch', async () => {
    const d = deps(() => json(record('GHSA-other')));
    const out = await fetchRecords(d.http, d.cache, [{ id: 'GHSA-1', modified: MOD }]);
    expect(out.get('GHSA-1')).toEqual({ failed: 'mismatch' });
  });

  it('M2-AC2.8 a failed fetch is kept as a failure with its cause', async () => {
    const d = deps(() => new Response('', { status: 404 }));
    const out = await fetchRecords(d.http, d.cache, [{ id: 'GHSA-1', modified: MOD }]);
    expect(out.get('GHSA-1')).toEqual({ failed: 'http-404' });
  });

  it('M2-AC2.9 fetches at most 2 000 ids in code-unit order; the rest are over the limit', async () => {
    const d = deps((req) =>
      json(record(decodeURIComponent(req.url.pathname.split('/').pop() ?? ''))),
    );
    const ids = Array.from({ length: 2005 }, (_, i) => ({
      id: `GHSA-${String(i).padStart(5, '0')}`,
      modified: MOD,
    }));
    const out = await fetchRecords(d.http, d.cache, ids.reverse());
    expect(fake?.requests).toHaveLength(2000);
    expect(out.get('GHSA-01999')).toMatchObject({ id: 'GHSA-01999' });
    expect(out.get('GHSA-02000')).toEqual({ failed: 'limit' });
  });

  it('M2-AC4.4 a cached record is reused only when its modified matches this run', async () => {
    const d = deps((req, i) =>
      json(
        record(decodeURIComponent(req.url.pathname.split('/').pop() ?? ''), {
          summary: `v${String(i)}`,
        }),
      ),
    );
    await fetchRecords(d.http, d.cache, [{ id: 'GHSA-1', modified: MOD }]);
    const same = await fetchRecords(d.http, d.cache, [{ id: 'GHSA-1', modified: MOD }]);
    expect(fake?.requests).toHaveLength(1);
    expect((same.get('GHSA-1') as OsvRecord).summary).toBe('v0');
    const newer = await fetchRecords(d.http, d.cache, [
      { id: 'GHSA-1', modified: '2026-12-01T00:00:00Z' },
    ]);
    expect(fake?.requests).toHaveLength(2);
    expect((newer.get('GHSA-1') as OsvRecord).summary).toBe('v1');
  });
});

describe('record helpers (M2-AC2.6, M2-AC2.10)', () => {
  it('M2-AC2.6 a record is withdrawn only when withdrawn is not after now', () => {
    expect(isWithdrawn(record('GHSA-1', { withdrawn: '2026-01-01T00:00:00Z' }), T0)).toBe(true);
    expect(isWithdrawn(record('GHSA-1', { withdrawn: '2027-01-01T00:00:00Z' }), T0)).toBe(false);
    expect(isWithdrawn(record('GHSA-1'), T0)).toBe(false);
  });

  it('M2-AC2.10 matches affected entries by exact npm name and PEP 503 PyPI name', () => {
    const r: OsvRecord = {
      id: 'GHSA-1',
      modified: MOD,
      affected: [
        { package: { ecosystem: 'npm', name: 'lodash' } },
        { package: { ecosystem: 'npm', name: 'lodash-es' } },
        { package: { ecosystem: 'npm', name: 'Lodash' } },
        { package: { ecosystem: 'PyPI', name: 'Zope.Interface' } },
        { package: { ecosystem: 'RubyGems', name: 'lodash' } },
        {},
      ],
    };
    expect(matchAffected(r, 'npm', 'lodash')).toHaveLength(1);
    expect(matchAffected(r, 'PyPI', 'zope-interface')).toHaveLength(1);
    expect(matchAffected(r, 'PyPI', 'lodash')).toHaveLength(0);
  });
});
