// Builders for trust-rule tests: hand-built facts, fixed clock, small popular lists.

import type {
  PackageLookup,
  VersionFacts,
  VersionLookup,
} from '../../src/sources/registry/facts.js';
import { DEFAULT_OPTIONS, type RuleInput } from '../../src/trust/rule.js';
import { indexPopular, type PopularIndex } from '../../src/trust/typosquat.js';
import type {
  AdvisoryGroup,
  ChangeVulnerabilities,
  DependencyChange,
  EcosystemId,
} from '../../src/types.js';

export const NOW = Date.parse('2026-12-13T00:00:00.000Z');
export const DAY = 86_400_000;
export const iso = (msBeforeNow: number): string => new Date(NOW - msBeforeNow).toISOString();

export function change(
  over: Partial<DependencyChange> & {
    name?: string;
    version?: string;
    ecosystem?: EcosystemId;
  } = {},
): DependencyChange {
  const { name = 'demo', version = '2.0.0', ecosystem = 'npm', ...rest } = over;
  return {
    pkg: { ecosystem, name, version },
    kind: 'added',
    direct: true,
    lockfile: 'package-lock.json',
    scope: 'runtime',
    origin: 'registry',
    registry: null,
    ...rest,
  };
}

export function facts(over: Partial<VersionFacts> = {}): VersionFacts {
  return {
    published: iso(400 * DAY),
    installScripts: {},
    hasProvenance: false,
    deprecated: undefined,
    ...over,
  };
}

export function found(
  versions: Record<string, VersionLookup | VersionFacts>,
  over: Partial<Extract<PackageLookup, { status: 'found' }>> = {},
): PackageLookup {
  return {
    status: 'found',
    firstPublished: iso(800 * DAY),
    versions: new Map(
      Object.entries(versions).map(([v, f]) => [
        v,
        'status' in f ? f : ({ status: 'found', facts: f } as VersionLookup),
      ]),
    ),
    weeklyDownloads: 50_000,
    ...over,
  };
}

export function vuln(
  c: DependencyChange,
  over: Partial<ChangeVulnerabilities> = {},
): ChangeVulnerabilities {
  return {
    change: c,
    status: 'checked',
    basis: 'registry-version',
    advisories: [],
    fixAll: null,
    ...over,
  };
}

export function advisory(primaryId: string, malicious: boolean): AdvisoryGroup {
  return {
    primaryId,
    ids: [primaryId],
    cves: [],
    malicious,
    summary: null,
    published: null,
    modified: null,
    details: false,
    cvss: null,
    severityLabel: null,
    kev: { status: 'unknown' },
    epss: { status: 'unknown' },
    fixed: null,
  };
}

export function popular(ecosystem: 'npm' | 'PyPI', names: [string, number][]): PopularIndex {
  return indexPopular({
    schema: 1,
    ecosystem,
    source: 'test',
    retrieved: '2026-12-13',
    period: 'last-week',
    packages: names.map(([name, downloads]) => ({ name, downloads })),
  });
}

export const NPM_POPULAR = popular('npm', [
  ['react', 25_000_000],
  ['lodash', 50_000_000],
  ['express', 30_000_000],
  ['react-dom', 24_000_000],
  ['ms', 200_000_000],
  ['@types/node', 100_000_000],
  ['debug', 150_000_000],
]);
export const PYPI_POPULAR = popular('PyPI', [
  ['requests', 900_000_000],
  ['django', 20_000_000],
  ['six', 500_000_000],
]);

export function input(over: Partial<RuleInput> & { change?: DependencyChange } = {}): RuleInput {
  const c = over.change ?? change();
  return {
    change: c,
    pkg: found({ [c.pkg.version]: facts() }),
    skip: null,
    vuln: vuln(c),
    popular: c.pkg.ecosystem === 'npm' ? NPM_POPULAR : PYPI_POPULAR,
    opts: DEFAULT_OPTIONS,
    now: NOW,
    ...over,
  };
}
