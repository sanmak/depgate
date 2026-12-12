import { afterEach, describe, expect, it } from 'vitest';
import { Cache, MemoryStore } from '../../src/sources/cache.js';
import { batchCves, loadEpss } from '../../src/sources/epss.js';
import { createHttpClient } from '../../src/sources/http.js';
import {
  assertEgress,
  createFakeFetch,
  json,
  type FakeFetch,
  type Handler,
} from '../support/fake-fetch.js';

const T0 = Date.UTC(2026, 11, 12, 10);
let fake: FakeFetch | null = null;
afterEach(() => {
  if (fake) assertEgress(fake.requests);
  fake = null;
});

function deps(handler: Handler) {
  fake = createFakeFetch(handler);
  const now = () => T0;
  return {
    http: createHttpClient({ fetch: fake.fetch, sleep: () => Promise.resolve(), debug: null, now }),
    cache: new Cache(new MemoryStore(), now, () => undefined),
  };
}

const row = (cve: string, epss = '0.136370000') => ({
  cve,
  epss,
  percentile: '0.966910000',
  date: '2026-12-11',
});
const envelope = (data: unknown[], total = data.length) => ({
  status: 'OK',
  'status-code': 200,
  version: '1.0',
  access: 'public',
  total,
  offset: 0,
  limit: 100,
  data,
});
const requested = (url: URL) => (url.searchParams.get('cve') ?? '').split(',');

describe('EPSS batching (M2-AC3.5)', () => {
  it('M2-AC3.5 splits 101 CVEs into batches of at most 100', () => {
    const cves = Array.from({ length: 101 }, (_, i) => `CVE-2021-${String(20000 + i)}`);
    expect(batchCves(cves).map((b) => b.length)).toEqual([100, 1]);
  });

  it('M2-AC3.5 splits by the 2 000-character parameter limit', () => {
    const long = Array.from({ length: 100 }, (_, i) => `CVE-2026-${String(i).padStart(19, '1')}`);
    const batches = batchCves(long);
    expect(batches.length).toBeGreaterThan(1);
    for (const b of batches) expect(b.join(',').length).toBeLessThanOrEqual(2000);
    expect(batches.flat()).toEqual(long);
  });
});

describe('EPSS results (M2-AC3.5)', () => {
  it('M2-AC3.5 parses scores and marks complete batches without a row as none', async () => {
    const d = deps(() => json(envelope([row('CVE-2021-23337')])));
    const r = await loadEpss(d.http, d.cache, ['CVE-2021-23337', 'CVE-2020-8203']);
    expect(r.results.get('CVE-2021-23337')).toEqual({
      status: 'scored',
      row: { cve: 'CVE-2021-23337', epss: 0.13637, percentile: 0.96691, date: '2026-12-11' },
    });
    expect(r.results.get('CVE-2020-8203')).toEqual({ status: 'none' });
    expect(r.date).toBe('2026-12-11');
    expect(requested(fake?.requests[0]?.url ?? new URL('https://x'))).toEqual([
      'CVE-2020-8203',
      'CVE-2021-23337',
    ]);
  });

  it('M2-AC3.5 total above the returned rows makes only the missing CVEs unknown', async () => {
    const d = deps(() => json(envelope([row('CVE-2021-23337')], 2)));
    const r = await loadEpss(d.http, d.cache, ['CVE-2021-23337', 'CVE-2020-8203']);
    expect(r.results.get('CVE-2021-23337')?.status).toBe('scored');
    expect(r.results.get('CVE-2020-8203')).toEqual({
      status: 'unknown',
      code: 'epss-incomplete',
      cause: 'limit',
    });
  });

  it('M2-AC3.5 a failed batch makes all of its CVEs unknown', async () => {
    const d = deps(() => new Response('', { status: 500 }));
    const r = await loadEpss(d.http, d.cache, ['CVE-2021-23337']);
    expect(r.results.get('CVE-2021-23337')).toEqual({
      status: 'unknown',
      code: 'epss-unavailable',
      cause: 'http-500',
    });
  });

  it.each([
    ['an out-of-range score', [row('CVE-2021-23337', '1.5')]],
    ['a row for a CVE that was not requested', [row('CVE-1999-0001')]],
  ])('M2-AC3.5 %s fails the whole batch with schema', async (_label, data) => {
    const d = deps(() => json(envelope(data)));
    const r = await loadEpss(d.http, d.cache, ['CVE-2021-23337']);
    expect(r.results.get('CVE-2021-23337')).toEqual({
      status: 'unknown',
      code: 'epss-unavailable',
      cause: 'schema',
    });
  });

  it('M2-AC3.5 no CVEs means no request; cached CVEs are not re-requested', async () => {
    const d = deps((req) => json(envelope(requested(req.url).map((c) => row(c)))));
    expect((await loadEpss(d.http, d.cache, [])).results.size).toBe(0);
    expect(fake?.requests).toHaveLength(0);
    await loadEpss(d.http, d.cache, ['CVE-2021-23337']);
    await loadEpss(d.http, d.cache, ['CVE-2021-23337', 'CVE-2020-8203']);
    expect(requested(fake?.requests[1]?.url ?? new URL('https://x'))).toEqual(['CVE-2020-8203']);
  });

  it('M2-AC4.5 missing rows of an incomplete batch are not cached as none', async () => {
    let call = 0;
    const d = deps(() => json(call++ === 0 ? envelope([], 1) : envelope([row('CVE-2020-8203')])));
    await loadEpss(d.http, d.cache, ['CVE-2020-8203']);
    const r = await loadEpss(d.http, d.cache, ['CVE-2020-8203']);
    expect(fake?.requests).toHaveLength(2);
    expect(r.results.get('CVE-2020-8203')?.status).toBe('scored');
  });
});
