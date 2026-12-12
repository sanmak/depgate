import { afterEach, describe, expect, it } from 'vitest';
import { Cache, MemoryStore } from '../../src/sources/cache.js';
import { createHttpClient } from '../../src/sources/http.js';
import { loadKev } from '../../src/sources/kev.js';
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

const item = (cveID: string, extra: Record<string, string> = {}) => ({
  cveID,
  vendorProject: 'v',
  product: 'p',
  vulnerabilityName: 'n',
  dateAdded: '2021-12-10',
  shortDescription: 's',
  requiredAction: 'r',
  dueDate: '2021-12-24',
  ...extra,
});
const feed = (items: unknown[]) => ({
  title: 't',
  catalogVersion: '2026.12.11',
  dateReleased: '2026-12-11T20:18:40.5654Z',
  count: items.length,
  vulnerabilities: items,
});

describe('KEV feed (M2-AC3.4)', () => {
  it('M2-AC3.4 loads the feed into a CVE map with the catalog version', async () => {
    const d = deps(() =>
      json(
        feed([
          item('CVE-2021-44228', { knownRansomwareCampaignUse: 'Known' }),
          item('CVE-2020-8203'),
        ]),
      ),
    );
    const r = await loadKev(d.http, d.cache);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.catalogVersion).toBe('2026.12.11');
    expect(r.entries.get('CVE-2021-44228')).toEqual({
      cve: 'CVE-2021-44228',
      dateAdded: '2021-12-10',
      knownRansomwareCampaignUse: 'Known',
    });
    expect(r.entries.get('CVE-2020-8203')?.knownRansomwareCampaignUse).toBeNull();
    expect(fake?.requests[0]?.url.href).toBe(
      'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json',
    );
  });

  it('M2-AC3.4 is fetched at most once per run (cache)', async () => {
    const d = deps(() => json(feed([])));
    await loadKev(d.http, d.cache);
    await loadKev(d.http, d.cache);
    expect(fake?.requests).toHaveLength(1);
  });

  it.each([
    ['a network failure', () => new Response('', { status: 503 }), 'http-503'],
    ['a count mismatch', () => json({ ...feed([item('CVE-2021-44228')]), count: 5 }), 'schema'],
  ])('M2-AC3.4 %s is a typed failure', async (_label, handler, cause) => {
    const d = deps(handler);
    expect(await loadKev(d.http, d.cache)).toEqual({ ok: false, cause });
  });
});
