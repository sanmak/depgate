// Live checks against api.osv.dev, api.first.org and www.cisa.gov (opt-in:
// `npm run test:live`). Sends only public package names, versions, advisory ids
// and CVE ids. Asserts shapes and stable facts, not exact advisory lists.

import { describe, expect, it } from 'vitest';
import { Cache, MemoryStore } from '../../src/sources/cache.js';
import { loadEpss } from '../../src/sources/epss.js';
import { createHttpClient } from '../../src/sources/http.js';
import { loadKev } from '../../src/sources/kev.js';
import { lookupVulnerabilities } from '../../src/sources/lookup.js';
import type { DependencyChange } from '../../src/types.js';

const lodash: DependencyChange = {
  pkg: { ecosystem: 'npm', name: 'lodash', version: '4.17.15' },
  kind: 'added',
  direct: true,
  lockfile: 'package-lock.json',
  scope: 'runtime',
  origin: 'registry',
  registry: null,
};

describe('live data sources', () => {
  it('M2-AC5.5 lodash@4.17.15: GHSA-35jh-r3h4-6jhm (CVE-2021-23337) is fixed in 4.17.21', async () => {
    const report = await lookupVulnerabilities([lodash], { info: () => undefined });
    const c = report.changes[0];
    expect(c?.status).toBe('checked');
    const g = c?.advisories.find((a) => a.ids.includes('GHSA-35jh-r3h4-6jhm'));
    expect(g).toMatchObject({ cves: ['CVE-2021-23337'], fixed: '4.17.21', details: true });
    expect(g?.cvss?.score).toBe(7.2);
    expect(c?.fixAll).not.toBeNull();
    expect(report.diagnostics.filter((d) => d.impact !== 'info')).toEqual([]);
  });

  it('M2-AC3.4 the KEV feed validates against the schema', async () => {
    const http = createHttpClient();
    const r = await loadKev(http, new Cache(new MemoryStore(), Date.now, () => undefined));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.entries.size).toBeGreaterThan(1000);
  });

  it('M2-AC3.5 EPSS returns decimal scores for a known CVE', async () => {
    const http = createHttpClient();
    const r = await loadEpss(http, new Cache(new MemoryStore(), Date.now, () => undefined), [
      'CVE-2021-23337',
    ]);
    const o = r.results.get('CVE-2021-23337');
    expect(o?.status).toBe('scored');
    if (o?.status === 'scored') expect(o.row.epss).toBeGreaterThan(0);
  });
});
