// Tests over the recorded API responses in test/fixtures/sources/<date>/ (M2-AC7.3,
// M2-AC5.5, M2-AC3.1). The files are data: they are served through an injected fake
// fetch, never through the network.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createHttpClient } from '../../src/sources/http.js';
import { lookupVulnerabilities } from '../../src/sources/lookup.js';
import {
  epssResponseSchema,
  kevFeedSchema,
  osvQueryBatchSchema,
  osvRecordSchema,
  validate,
} from '../../src/sources/schemas.js';
import type { DependencyChange, EcosystemId } from '../../src/types.js';
import { assertEgress, createFakeFetch, json, type FakeFetch } from '../support/fake-fetch.js';

const DATE = '2026-12-12';
const DIR = join(import.meta.dirname, '..', 'fixtures', 'sources', DATE);
const T0 = Date.UTC(2026, 11, 12, 12);

const readText = (rel: string): string => readFileSync(join(DIR, rel), 'utf8');
const readJson = (rel: string): unknown => JSON.parse(readText(rel));
const tryRead = (rel: string): string | null => {
  try {
    return readText(rel);
  } catch {
    return null;
  }
};

describe('M2-AC7.3 recorded responses validate with the live schemas', () => {
  const batches = readdirSync(join(DIR, 'osv')).filter((f) => f.startsWith('querybatch-'));
  const records = readdirSync(join(DIR, 'osv', 'vulns'));

  it.each(batches)('osv/%s is a valid querybatch response', (f) => {
    expect(validate(osvQueryBatchSchema, readJson(`osv/${f}`)).ok).toBe(true);
  });

  it.each(records)('osv/vulns/%s is a valid OSV record with the id of its name', (f) => {
    const r = validate(osvRecordSchema, readJson(`osv/vulns/${f}`));
    expect(r.ok).toBe(true);
    if (r.ok) expect(`${r.value.id}.json`).toBe(f);
  });

  it('kev feed is a valid KEV catalogue', () => {
    expect(validate(kevFeedSchema, readJson('kev/known_exploited_vulnerabilities.json')).ok).toBe(
      true,
    );
  });

  it('epss response is a valid EPSS response', () => {
    expect(validate(epssResponseSchema, readJson('epss/epss-lodash.json')).ok).toBe(true);
  });
});

let fake: FakeFetch | null = null;
afterEach(() => {
  if (fake) assertEgress(fake.requests);
  fake = null;
});

interface EpssFile {
  data: { cve: string }[];
}

/** Routes requests to the recorded files, as scripts/smoke-fetch-stub.mjs does for dist. */
function recordedFetch(): FakeFetch {
  return createFakeFetch((req) => {
    if (req.url.pathname === '/v1/querybatch') {
      const { queries } = JSON.parse(req.body ?? '{}') as {
        queries: { package: { name: string }; version: string }[];
      };
      return json({
        results: queries.map((q) => {
          const name = q.package.name;
          const text =
            tryRead(`osv/querybatch-${name}-${q.version}.json`) ??
            tryRead(`osv/querybatch-mal-${name}-${q.version}.json`);
          return text ? ((JSON.parse(text) as { results: unknown[] }).results[0] ?? {}) : {};
        }),
      });
    }
    if (req.url.pathname.startsWith('/v1/vulns/')) {
      const id = decodeURIComponent(req.url.pathname.slice('/v1/vulns/'.length));
      const text = /^[A-Za-z0-9._:-]+$/.test(id) ? tryRead(`osv/vulns/${id}.json`) : null;
      return text
        ? new Response(text, { headers: { 'content-type': 'application/json' } })
        : json({ code: 5, message: 'Vulnerability not found' }, { status: 404 });
    }
    if (req.url.hostname === 'www.cisa.gov') {
      return new Response(readText('kev/known_exploited_vulnerabilities.json'), {
        headers: { 'content-type': 'application/json' },
      });
    }
    if (req.url.hostname === 'api.first.org') {
      const wanted = new Set((req.url.searchParams.get('cve') ?? '').split(','));
      const recorded = readJson('epss/epss-lodash.json') as EpssFile;
      const data = recorded.data.filter((row) => wanted.has(row.cve));
      return json({ status: 'OK', total: data.length, offset: 0, limit: 100, data });
    }
    return new Response('', { status: 404 });
  });
}

const change = (ecosystem: EcosystemId, name: string, version: string): DependencyChange => ({
  pkg: { ecosystem, name, version },
  kind: 'added',
  direct: true,
  lockfile: ecosystem === 'npm' ? 'package-lock.json' : 'poetry.lock',
  scope: 'runtime',
  origin: 'registry',
  registry: null,
});

async function lookup(changes: DependencyChange[]) {
  fake = recordedFetch();
  const http = createHttpClient({
    fetch: fake.fetch,
    sleep: () => Promise.resolve(),
    debug: null,
    now: () => T0,
  });
  return lookupVulnerabilities(changes, { http, now: () => T0, info: () => undefined });
}

describe('recorded lodash@4.17.15 (SPEC §15)', () => {
  it('M2-AC5.5 reports GHSA-35jh-r3h4-6jhm with fix 4.17.21 and every advisory fixed in 4.18.0', async () => {
    const report = await lookup([change('npm', 'lodash', '4.17.15')]);
    expect(report.diagnostics).toEqual([]);
    const [c] = report.changes;
    expect(c?.status).toBe('checked');
    expect(c?.advisories.map((g) => g.primaryId)).toEqual([
      'GHSA-29mw-wpgm-hmr9',
      'GHSA-35jh-r3h4-6jhm',
      'GHSA-p6mc-m468-83gw',
      'GHSA-r5fr-rjxr-66jc',
      'GHSA-xxjr-mmjv-4gpg',
    ]);
    const template = c?.advisories.find((g) => g.primaryId === 'GHSA-35jh-r3h4-6jhm');
    expect(template).toMatchObject({
      cves: ['CVE-2021-23337'],
      malicious: false,
      details: true,
      cvss: { score: 7.2, version: '3.1' },
      kev: { status: 'not-listed' },
      epss: { status: 'scored', cve: 'CVE-2021-23337', score: 0.13637, date: DATE },
      fixed: '4.17.21',
    });
    expect(Object.fromEntries(c?.advisories.map((g) => [g.primaryId, g.fixed]) ?? [])).toEqual({
      'GHSA-29mw-wpgm-hmr9': '4.17.21',
      'GHSA-35jh-r3h4-6jhm': '4.17.21',
      'GHSA-p6mc-m468-83gw': '4.17.19',
      'GHSA-r5fr-rjxr-66jc': '4.18.0',
      'GHSA-xxjr-mmjv-4gpg': '4.17.23',
    });
    expect(c?.fixAll).toBe('4.18.0');
  });

  it('M2-AC5.5 sends only package names, versions, advisory ids and CVE ids', async () => {
    await lookup([change('npm', 'lodash', '4.17.15')]);
    const sent = fake?.requests ?? [];
    const batch = sent.find((r) => r.url.pathname === '/v1/querybatch');
    expect(JSON.parse(batch?.body ?? '{}')).toEqual({
      queries: [{ package: { ecosystem: 'npm', name: 'lodash' }, version: '4.17.15' }],
    });
    const epss = sent.find((r) => r.url.hostname === 'api.first.org');
    expect(epss?.url.searchParams.get('cve')?.split(',').sort()).toEqual([
      'CVE-2020-28500',
      'CVE-2020-8203',
      'CVE-2021-23337',
      'CVE-2025-13465',
      'CVE-2026-4800',
    ]);
  });
});

describe('recorded requests@2.19.0 (PyPI)', () => {
  it('M2-AC3.1 joins each PYSEC record with its GHSA alias into one group', async () => {
    const report = await lookup([change('PyPI', 'requests', '2.19.0')]);
    expect(report.diagnostics).toEqual([]);
    const [c] = report.changes;
    expect(c?.status).toBe('checked');
    expect(c?.advisories.map((g) => [g.primaryId, g.ids, g.fixed])).toEqual([
      [
        'GHSA-9hjg-9r4m-mvj7',
        ['CVE-2024-47081', 'GHSA-9hjg-9r4m-mvj7', 'PYSEC-2026-1872'],
        '2.32.4',
      ],
      [
        'GHSA-9wx4-h78v-vm56',
        ['CVE-2024-35195', 'GHSA-9wx4-h78v-vm56', 'PYSEC-2026-1873'],
        '2.32.0',
      ],
      [
        'GHSA-gc5v-m9x4-r6x2',
        ['CVE-2026-25645', 'GHSA-gc5v-m9x4-r6x2', 'PYSEC-2026-2275'],
        '2.33.0',
      ],
      ['GHSA-j8r2-6x86-q33q', ['CVE-2023-32681', 'GHSA-j8r2-6x86-q33q', 'PYSEC-2023-74'], '2.31.0'],
      ['GHSA-x84v-xcm2-53pg', ['CVE-2018-18074', 'GHSA-x84v-xcm2-53pg', 'PYSEC-2018-28'], '2.20.0'],
    ]);
    // No EPSS row was recorded for these CVEs: not scored, never unknown.
    expect(c?.advisories.every((g) => g.epss.status === 'not-scored')).toBe(true);
    expect(c?.fixAll).toBe('2.33.0');
  });
});

describe('recorded MAL- sample', () => {
  it('M2-AC2.7 marks flatmap-stream@0.1.1 malicious; unrecorded GHSA ids stay ids-only and typed', async () => {
    const report = await lookup([change('npm', 'flatmap-stream', '0.1.1')]);
    const [c] = report.changes;
    const mal = c?.advisories.find((g) => g.primaryId === 'MAL-2025-20690');
    expect(mal).toMatchObject({ malicious: true, details: true, fixed: null });
    const idsOnly = c?.advisories.filter((g) => !g.details).map((g) => g.primaryId);
    expect(idsOnly).toEqual(['GHSA-9x64-5r7x-2q53', 'GHSA-mh6f-8j2x-4483']);
    expect(report.diagnostics.length).toBeGreaterThan(0);
    expect(c?.fixAll).toBeNull();
  });
});
