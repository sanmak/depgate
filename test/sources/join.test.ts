import { describe, expect, it } from 'vitest';
import { groupAdvisories } from '../../src/sources/join.js';
import type { RecordOutcome } from '../../src/sources/osv.js';
import type { OsvRecord } from '../../src/sources/schemas.js';

const T0 = Date.UTC(2026, 11, 12, 10);
const MOD = '2026-10-17T02:55:38Z';
const V3 = 'CVSS:3.1/AV:N/AC:L/PR:H/UI:N/S:U/C:H/I:H/A:H'; // 7.2
const V4 = 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N'; // 9.3

const rec = (
  id: string,
  extra: Partial<OsvRecord> = {},
  eco = 'npm',
  name = 'lodash',
): OsvRecord => ({
  id,
  modified: MOD,
  affected: [
    {
      package: { ecosystem: eco, name },
      ranges: [
        {
          type: eco === 'npm' ? 'SEMVER' : 'ECOSYSTEM',
          events: [{ introduced: '0' }, { fixed: eco === 'npm' ? '4.17.21' : '2.20.0' }],
        },
      ],
    },
  ],
  ...extra,
});
const map = (...rs: RecordOutcome[]): Map<string, RecordOutcome> =>
  new Map(rs.map((r) => ['failed' in r ? 'X' : r.id, r]));

describe('alias join (M2-AC3.1)', () => {
  it('M2-AC3.1 merges PYSEC and GHSA records that alias each other into one group', () => {
    const records = map(
      rec(
        'PYSEC-2018-28',
        { aliases: ['CVE-2018-18074', 'GHSA-x84v-xcm2-53pg'] },
        'PyPI',
        'requests',
      ),
      rec(
        'GHSA-x84v-xcm2-53pg',
        { aliases: ['CVE-2018-18074'], summary: 'GHSA summary' },
        'PyPI',
        'requests',
      ),
    );
    const r = groupAdvisories(
      'PyPI',
      'requests',
      '2.19.0',
      ['PYSEC-2018-28', 'GHSA-x84v-xcm2-53pg'],
      records,
      T0,
    );
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0]).toMatchObject({
      primaryId: 'GHSA-x84v-xcm2-53pg',
      ids: ['CVE-2018-18074', 'GHSA-x84v-xcm2-53pg', 'PYSEC-2018-28'],
      cves: ['CVE-2018-18074'],
      summary: 'GHSA summary',
      details: true,
      fixed: '2.20.0',
    });
  });

  it('M2-AC3.1 keeps unrelated advisories apart and sorts groups by primary id', () => {
    const records = map(
      rec('GHSA-b', { aliases: ['CVE-2020-1'] }),
      rec('GHSA-a', { aliases: ['CVE-2020-2'] }),
    );
    const r = groupAdvisories('npm', 'lodash', '4.17.15', ['GHSA-b', 'GHSA-a'], records, T0);
    expect(r.groups.map((g) => g.primaryId)).toEqual(['GHSA-a', 'GHSA-b']);
  });

  it('M2-AC3.1 primary id prefers MAL-, then GHSA-, then the lowest id', () => {
    const r1 = groupAdvisories(
      'npm',
      'lodash',
      '1.0.0',
      ['MAL-2024-9', 'GHSA-z'],
      map(rec('MAL-2024-9', { aliases: ['GHSA-z'] })),
      T0,
    );
    expect(r1.groups[0]?.primaryId).toBe('MAL-2024-9');
    const r2 = groupAdvisories(
      'npm',
      'lodash',
      '1.0.0',
      ['PYSEC-1', 'OSV-1'],
      map(rec('PYSEC-1', { aliases: ['OSV-1'] })),
      T0,
    );
    expect(r2.groups[0]?.primaryId).toBe('OSV-1');
  });

  it('M2-AC3.1 the summary is kept raw and truncated to 1 000 characters', () => {
    const r = groupAdvisories(
      'npm',
      'lodash',
      '1.0.0',
      ['GHSA-a'],
      map(rec('GHSA-a', { summary: '\u202e'.repeat(5) + 'x'.repeat(2000) })),
      T0,
    );
    expect(Array.from(r.groups[0]?.summary ?? '')).toHaveLength(1000);
    expect(r.groups[0]?.summary?.startsWith('\u202e')).toBe(true);
  });

  it('M2-AC3.1 earliest published and latest modified across the group', () => {
    const records = map(
      rec('GHSA-a', {
        aliases: ['GHSA-b'],
        published: '2021-01-01T00:00:00Z',
        modified: '2025-01-01T00:00:00Z',
      }),
      rec('GHSA-b', { published: '2020-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' }),
    );
    const g = groupAdvisories('npm', 'lodash', '1.0.0', ['GHSA-a', 'GHSA-b'], records, T0)
      .groups[0];
    expect([g?.published, g?.modified]).toEqual(['2020-01-01T00:00:00Z', '2026-01-01T00:00:00Z']);
  });
});

describe('groups with ids only (M2-AC2.5, M2-AC2.8, M2-AC2.10)', () => {
  it('M2-AC2.8 a failed record keeps its id with details false and no fix', () => {
    const records = new Map<string, RecordOutcome>([['GHSA-a', { failed: 'http-503' }]]);
    const r = groupAdvisories('npm', 'lodash', '1.0.0', ['GHSA-a'], records, T0);
    expect(r.groups[0]).toMatchObject({
      ids: ['GHSA-a'],
      details: false,
      fixed: null,
      cvss: null,
      cves: [],
    });
    expect(r.resolvedIds.has('GHSA-a')).toBe(false);
  });

  it('M2-AC2.5 an invalid id is kept verbatim as an ids-only group', () => {
    const records = new Map<string, RecordOutcome>([['../evil', { failed: 'invalid-id' }]]);
    const r = groupAdvisories('npm', 'lodash', '1.0.0', ['../evil'], records, T0);
    expect(r.groups[0]).toMatchObject({ ids: ['../evil'], details: false });
  });

  it('M2-AC2.10 a record with no affected entry for the package is a mismatch, kept as ids only', () => {
    const r = groupAdvisories(
      'npm',
      'lodash',
      '1.0.0',
      ['GHSA-a'],
      map(rec('GHSA-a', {}, 'npm', 'lodash-es')),
      T0,
    );
    expect(r.mismatched).toEqual(['GHSA-a']);
    expect(r.groups[0]?.details).toBe(false);
  });

  it('M2-AC2.7 an ids-only group whose id starts with MAL- is malicious', () => {
    const records = new Map<string, RecordOutcome>([['MAL-2025-1', { failed: 'timeout' }]]);
    expect(
      groupAdvisories('npm', 'x', '1.0.0', ['MAL-2025-1'], records, T0).groups[0]?.malicious,
    ).toBe(true);
  });

  it('M2-AC2.7 an alias starting with MAL- marks the group malicious', () => {
    const r = groupAdvisories(
      'npm',
      'lodash',
      '1.0.0',
      ['GHSA-a'],
      map(rec('GHSA-a', { aliases: ['MAL-2022-7'] })),
      T0,
    );
    expect(r.groups[0]).toMatchObject({ malicious: true, primaryId: 'MAL-2022-7' });
  });

  it('M2-AC2.6 a withdrawn record is dropped and its group removed', () => {
    const r = groupAdvisories(
      'npm',
      'lodash',
      '1.0.0',
      ['GHSA-a'],
      map(rec('GHSA-a', { withdrawn: '2026-01-01T00:00:00Z' })),
      T0,
    );
    expect(r.groups).toEqual([]);
    expect(r.withdrawn).toEqual(['GHSA-a']);
    expect(r.resolvedIds.has('GHSA-a')).toBe(true);
  });
});

describe('group CVSS and labels (M2-AC3.2, M2-AC3.3)', () => {
  it('M2-AC3.2 prefers v3 across the group before v4', () => {
    const records = map(
      rec('GHSA-a', { aliases: ['GHSA-b'], severity: [{ type: 'CVSS_V4', score: V4 }] }),
      rec('GHSA-b', { severity: [{ type: 'CVSS_V3', score: V3 }] }),
    );
    const g = groupAdvisories('npm', 'lodash', '1.0.0', ['GHSA-a', 'GHSA-b'], records, T0)
      .groups[0];
    expect(g?.cvss).toEqual({ version: '3.1', score: 7.2, vector: V3 });
  });

  it('M2-AC3.2 uses an affected-level severity over the record-level one', () => {
    const r = rec('GHSA-a', { severity: [{ type: 'CVSS_V3', score: V3 }] });
    (r.affected ?? [])[0] = {
      ...(r.affected ?? [])[0],
      severity: [{ type: 'CVSS_V4', score: V4 }],
    };
    const g = groupAdvisories('npm', 'lodash', '1.0.0', ['GHSA-a'], map(r), T0).groups[0];
    expect(g?.cvss?.version).toBe('4.0');
  });

  it('M2-AC3.3 reports unparseable vectors and keeps the highest valid GHSA label', () => {
    const records = map(
      rec('GHSA-a', {
        aliases: ['GHSA-b'],
        severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N' }],
        database_specific: { severity: 'MODERATE' },
      }),
      rec('GHSA-b', { database_specific: { severity: 'HIGH' } }),
      rec('GHSA-c', { database_specific: { severity: { evil: true } } }),
    );
    const r = groupAdvisories(
      'npm',
      'lodash',
      '1.0.0',
      ['GHSA-a', 'GHSA-b', 'GHSA-c'],
      records,
      T0,
    );
    expect(r.cvssUnparseable).toEqual(['GHSA-a']);
    expect(r.groups[0]).toMatchObject({ cvss: null, severityLabel: 'HIGH' });
    expect(r.groups[1]?.severityLabel).toBeNull();
  });
});
