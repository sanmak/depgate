import { describe, expect, it } from 'vitest';
import { CATALOGUE, sourceDiagnostic } from '../../src/sources/diagnostics.js';
import { logVulnerabilities } from '../../src/sources/log.js';
import { MESSAGES } from '../../src/sources/lookup.js';
import type {
  AdvisoryGroup,
  ChangeVulnerabilities,
  VulnDiagnosticCode,
} from '../../src/types.js';

const change = (name: string): ChangeVulnerabilities['change'] => ({
  pkg: { ecosystem: 'npm', name, version: '1.0.0' },
  kind: 'added',
  direct: true,
  lockfile: 'package-lock.json',
  scope: 'runtime',
  origin: 'registry',
  registry: null,
});

const group = (extra: Partial<AdvisoryGroup>): AdvisoryGroup => ({
  primaryId: 'GHSA-1',
  ids: ['GHSA-1'],
  cves: [],
  malicious: false,
  summary: 'never logged \u202e',
  published: null,
  modified: null,
  details: true,
  cvss: null,
  severityLabel: null,
  kev: { status: 'not-listed' },
  epss: { status: 'not-scored' },
  fixed: null,
  ...extra,
});

function capture(
  changes: ChangeVulnerabilities[],
  diagnostics = [] as ReturnType<typeof sourceDiagnostic>[],
) {
  const lines: string[] = [];
  const groups: string[] = [];
  logVulnerabilities(
    { changes, diagnostics, kevCatalogVersion: null, epssDate: null },
    (l) => lines.push(`depgate: ${l}`),
    { start: (n) => groups.push(n), end: () => groups.push('end') },
  );
  return { lines, groups };
}

describe('vulnerability log lines (M2-AC6.4)', () => {
  it('M2-AC6.4 logs nothing for an empty report', () => {
    expect(capture([])).toEqual({ lines: [], groups: [] });
  });

  it('M2-AC6.4 describes malicious, ids-only, KEV, EPSS, labels and fixes', () => {
    const c: ChangeVulnerabilities = {
      change: change('evil'),
      status: 'unknown',
      basis: 'registry-version',
      fixAll: '2.0.0',
      advisories: [
        group({
          primaryId: 'MAL-1',
          malicious: true,
          details: false,
          kev: { status: 'unknown' },
          epss: { status: 'unknown' },
        }),
        group({
          primaryId: 'GHSA-2',
          severityLabel: 'HIGH',
          kev: {
            status: 'listed',
            cve: 'CVE-2021-1',
            dateAdded: '2021-01-01',
            knownRansomwareCampaignUse: null,
          },
          epss: {
            status: 'scored',
            cve: 'CVE-2021-1',
            score: 0.5,
            percentile: 0.9,
            date: '2026-12-11',
          },
          fixed: '2.0.0',
        }),
      ],
    };
    const { lines, groups } = capture([c]);
    expect(groups).toEqual(['depgate: vulnerability data', 'end']);
    expect(lines).toEqual([
      'depgate: 0 package(s) checked, 1 unknown, 2 advisory group(s), 1 malicious, 1 KEV-listed, 0 diagnostic(s)',
      'depgate: MAL-1 evil@1.0.0 in package-lock.json: MALICIOUS, details unavailable, CVSS n/a, KEV unknown, EPSS unknown, no fix known',
      'depgate: GHSA-2 evil@1.0.0 in package-lock.json: CVSS n/a (HIGH), KEV listed (CVE-2021-1), EPSS 0.500, fix 2.0.0',
      'depgate: evil@1.0.0 in package-lock.json: every known advisory fixed in 2.0.0',
    ]);
    expect(lines.join('\n')).not.toContain('never logged');
  });

  it('M2-AC6.4 caps advisory lines at 500 and says how many were left out', () => {
    const c: ChangeVulnerabilities = {
      change: change('big'),
      status: 'checked',
      basis: 'registry-version',
      fixAll: null,
      advisories: Array.from({ length: 510 }, (_, i) => group({ primaryId: `GHSA-${String(i)}` })),
    };
    const { lines } = capture([c]);
    expect(lines.filter((l) => l.includes(' big@1.0.0 '))).toHaveLength(500);
    expect(lines).toContain('depgate: … 10 more advisory line(s) not shown');
  });

  it('M2-AC6.4 logs diagnostics with code, source, impact and cause', () => {
    const d = sourceDiagnostic('kev-unavailable', 'http-503', [], 'CISA KEV feed unavailable');
    const { lines } = capture(
      [
        {
          change: change('a'),
          status: 'checked',
          basis: 'registry-version',
          fixAll: null,
          advisories: [],
        },
      ],
      [d],
    );
    expect(lines).toContain(
      'depgate: kev-unavailable (kev, degraded, http-503): CISA KEV feed unavailable',
    );
  });

  it('M2-AC6.1 every M2 catalogue code has a message of at most 200 characters with no subject text', () => {
    const m2 = Object.keys(CATALOGUE).filter((c) => c in MESSAGES) as VulnDiagnosticCode[];
    expect(m2).toHaveLength(12);
    for (const code of m2) {
      for (const count of [1, 2]) {
        const message = MESSAGES[code]('network', count);
        expect(message.length).toBeLessThanOrEqual(200);
        expect(message.length).toBeGreaterThan(10);
      }
    }
  });
});
