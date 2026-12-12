import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  epssResponseSchema,
  epssRowSchema,
  kevFeedSchema,
  osvQueryBatchSchema,
  osvQueryResultSchema,
  osvRecordSchema,
  validate,
} from '../../src/sources/schemas.js';

const hostile = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dirname, '..', 'hostile', 'sources', name), 'utf8'));

// Synthetic samples written from the documented shapes (design.md → Verified endpoints).
const record = {
  id: 'GHSA-35jh-r3h4-6jhm',
  modified: '2026-10-17T02:55:38.085813876Z',
  published: '2021-05-06T16:05:51Z',
  aliases: ['CVE-2021-23337'],
  summary: 'Command Injection in lodash',
  severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:H/UI:N/S:U/C:H/I:H/A:H' }],
  affected: [
    {
      package: { ecosystem: 'npm', name: 'lodash', purl: 'pkg:npm/lodash' },
      ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '4.17.21' }] }],
      database_specific: { source: 'https://example.invalid' },
    },
  ],
  database_specific: { severity: 'HIGH', cwe_ids: ['CWE-77'] },
  schema_version: '1.9.0',
};
const batch = {
  results: [
    { vulns: [{ id: 'GHSA-35jh-r3h4-6jhm', modified: '2026-10-17T02:55:38.085813Z' }] },
    {},
  ],
};
const epss = {
  status: 'OK',
  'status-code': 200,
  version: '1.0',
  access: 'public',
  total: 1,
  offset: 0,
  limit: 100,
  data: [
    { cve: 'CVE-2021-23337', epss: '0.136370000', percentile: '0.966910000', date: '2026-12-11' },
  ],
};
const kev = {
  title: 'CISA Catalog of Known Exploited Vulnerabilities',
  catalogVersion: '2026.12.11',
  dateReleased: '2026-12-11T20:18:40.5654Z',
  count: 1,
  vulnerabilities: [
    {
      cveID: 'CVE-2021-44228',
      vendorProject: 'Apache',
      product: 'Log4j2',
      vulnerabilityName: 'Apache Log4j2 Remote Code Execution Vulnerability',
      dateAdded: '2021-12-10',
      shortDescription: 'x',
      requiredAction: 'x',
      dueDate: '2021-12-24',
      knownRansomwareCampaignUse: 'Known',
      notes: 'x',
      cwes: ['CWE-20'],
    },
  ],
};

describe('schemas (valid shapes)', () => {
  it('M2-AC1.8 an OSV record validates and unknown keys are stripped', () => {
    const r = validate(osvRecordSchema, record);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.id).toBe('GHSA-35jh-r3h4-6jhm');
    expect(r.value.affected?.[0]?.ranges?.[0]?.events).toEqual([
      { introduced: '0' },
      { fixed: '4.17.21' },
    ]);
    expect(r.value).not.toHaveProperty('schema_version');
  });

  it('M2-AC1.8 a querybatch response validates, including an empty result', () => {
    const r = validate(osvQueryBatchSchema, batch);
    expect(r.ok && r.value.results).toHaveLength(2);
  });

  it('M2-AC1.8 querybatch keeps an id that fails the advisory pattern (handled by the caller)', () => {
    const r = validate(osvQueryBatchSchema, {
      results: [{ vulns: [{ id: 'not an id!', modified: '2026-01-01T00:00:00Z' }] }],
    });
    expect(r.ok).toBe(true);
  });

  it('M2-AC1.8 EPSS decimal strings become numbers', () => {
    const r = validate(epssResponseSchema, epss);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.data[0]).toEqual({
      cve: 'CVE-2021-23337',
      epss: 0.13637,
      percentile: 0.96691,
      date: '2026-12-11',
    });
  });

  it('M2-AC1.8 a KEV feed validates', () => {
    const r = validate(kevFeedSchema, kev);
    expect(r.ok && r.value.vulnerabilities[0]?.cveID).toBe('CVE-2021-44228');
  });

  it('M2-AC4.3 per-item schemas are exported for cache validation', () => {
    expect(validate(osvQueryResultSchema, batch.results[0]).ok).toBe(true);
    // The cache stores the raw live item, so the item schema is the live one.
    expect(validate(epssRowSchema, epss.data[0]).ok).toBe(true);
    expect(
      validate(epssRowSchema, {
        cve: 'CVE-2021-23337',
        epss: 0.1,
        percentile: 0.2,
        date: '2026-12-11',
      }).ok,
    ).toBe(false);
  });
});

describe('schemas (hostile shapes)', () => {
  it.each([
    ['osv-record-wrong-type.json', osvRecordSchema],
    ['osv-record-two-key-event.json', osvRecordSchema],
    ['osv-record-missing-id.json', osvRecordSchema],
    ['osv-record-hostile-alias.json', osvRecordSchema],
    ['osv-record-empty-events.json', osvRecordSchema],
    ['osv-querybatch-wrong-type.json', osvQueryBatchSchema],
    ['osv-querybatch-no-results.json', osvQueryBatchSchema],
    ['epss-out-of-range.json', epssResponseSchema],
    ['epss-number-not-string.json', epssResponseSchema],
    ['epss-not-ok.json', epssResponseSchema],
    ['kev-count-mismatch.json', kevFeedSchema],
    ['kev-bad-cve.json', kevFeedSchema],
  ] as const)('M2-AC7.4 %s is rejected with cause "schema"', (file, schema) => {
    const r = validate(schema, hostile(file));
    expect(r).toEqual({ ok: false, cause: 'schema' });
  });

  it('M2-AC7.4 __proto__ keys are data: stripped, and Object.prototype is untouched', () => {
    const r = validate(osvRecordSchema, hostile('osv-record-proto-keys.json'));
    expect(r.ok).toBe(true);
    expect(Object.keys(Object.prototype)).toEqual([]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    if (r.ok) expect(Object.hasOwn(r.value, '__proto__')).toBe(false);
  });

  it('M2-AC7.4 a 100 000-deep array returns "schema" without throwing', () => {
    const deep: unknown = JSON.parse(`${'['.repeat(100_000)}${']'.repeat(100_000)}`);
    for (const schema of [
      osvRecordSchema,
      osvQueryBatchSchema,
      epssResponseSchema,
      kevFeedSchema,
    ]) {
      expect(validate(schema, deep)).toEqual({ ok: false, cause: 'schema' });
    }
  });

  it('M2-AC1.8 oversized strings are rejected', () => {
    const big = { ...record, summary: 'x'.repeat(1024 * 1024 + 1) };
    expect(validate(osvRecordSchema, big)).toEqual({ ok: false, cause: 'schema' });
  });
});
