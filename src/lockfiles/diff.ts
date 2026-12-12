// Base-vs-head diff for one lockfile (AC4.1–AC4.6). Pure: no I/O.

import type { DependencyChange, DependencyScope, EcosystemId, ResolvedPackage } from '../types.js';

const SCOPE_RANK: Record<DependencyScope, number> = { runtime: 2, development: 1, unknown: 0 };

type Source = Pick<ResolvedPackage, 'origin' | 'registry'>;

interface Entry {
  /** Merged view (AC4.4): direct if any, strongest scope, first source. */
  pkg: ResolvedPackage;
  /** Every source this name@version comes from, keyed by origin + registry. */
  sources: Map<string, Source>;
}

type Side = Map<string, Map<string, Entry>>;

const sourceKey = (s: Source) => `${s.origin} ${s.registry ?? ''}`;

/** Merges repeated occurrences of name@version (AC4.4), remembering all sources. */
function index(packages: ResolvedPackage[]): Side {
  const side: Side = new Map();
  for (const p of packages) {
    let versions = side.get(p.name);
    if (!versions) {
      versions = new Map();
      side.set(p.name, versions);
    }
    const seen = versions.get(p.version);
    const source = { origin: p.origin, registry: p.registry };
    if (!seen) {
      versions.set(p.version, { pkg: { ...p }, sources: new Map([[sourceKey(source), source]]) });
      continue;
    }
    seen.pkg.direct ||= p.direct;
    if (SCOPE_RANK[p.scope] > SCOPE_RANK[seen.pkg.scope]) seen.pkg.scope = p.scope;
    if (!seen.sources.has(sourceKey(source))) seen.sources.set(sourceKey(source), source);
  }
  return side;
}

function codeUnitCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const RELEASE = /^v?(\d+(?:\.\d+)*)(.*)$/;
const PEP440_DEV = /^[._-]?dev/i;
const PRE = /^(?:-|[._-]?(?:a|b|c|rc|alpha|beta|pre|preview)\d*)/i;
const POST = /^[._-]?(?:post|rev|r)\d*/i;

function classify(version: string): { release: number[]; rank: number } {
  const m = RELEASE.exec(version);
  if (!m) return { release: [], rank: 0 };
  const release = (m[1] ?? '').split('.').map(Number);
  const rest = m[2] ?? '';
  let rank = 0;
  if (PEP440_DEV.test(rest)) rank = -2;
  else if (PRE.test(rest)) rank = -1;
  else if (POST.test(rest)) rank = 1;
  return { release, rank };
}

/**
 * Display-only ordering (design D10): numeric release segments, then
 * dev < pre-release < final < post, then code units. Used only to choose which
 * base version to show as `previousVersion`.
 */
export function compareVersions(a: string, b: string): number {
  const x = classify(a);
  const y = classify(b);
  const len = Math.max(x.release.length, y.release.length);
  for (let i = 0; i < len; i++) {
    const d = (x.release[i] ?? 0) - (y.release[i] ?? 0);
    if (d !== 0) return d;
  }
  if (x.rank !== y.rank) return x.rank - y.rank;
  return codeUnitCompare(a, b);
}

export function pickPreviousVersion(baseVersions: string[], newVersion: string): string {
  const sorted = [...baseVersions].sort(compareVersions);
  const lower = sorted.filter((v) => compareVersions(v, newVersion) < 0);
  return lower.at(-1) ?? sorted.at(-1) ?? '';
}

export function diffLockfile(
  lockfile: string,
  ecosystem: EcosystemId,
  base: ResolvedPackage[] | 'unavailable',
  head: ResolvedPackage[],
): DependencyChange[] {
  const baseSide: Side | null = base === 'unavailable' ? null : index(base);
  const headSide = index(head);
  const changes: DependencyChange[] = [];

  for (const [name, versions] of headSide) {
    const baseVersions: Map<string, Entry> | undefined = baseSide?.get(name);
    for (const [version, headEntry] of versions) {
      const baseEntry = baseVersions?.get(version);
      // Source swap (AC4.3): the same version from a source the base did not use,
      // including a second source added next to the base one (evaluation F3).
      const newSource = baseEntry
        ? [...headEntry.sources.entries()].find(([key]) => !baseEntry.sources.has(key))?.[1]
        : undefined;
      if (baseEntry && !newSource) continue;
      const p = headEntry.pkg;
      const source = newSource ?? { origin: p.origin, registry: p.registry };
      const change: DependencyChange = {
        pkg: { ecosystem, name, version },
        kind: baseVersions ? 'changed' : 'added',
        direct: p.direct,
        lockfile,
        scope: p.scope,
        origin: source.origin,
        registry: source.registry,
      };
      if (baseEntry) {
        change.previousVersion = version;
        change.previousSource = { origin: baseEntry.pkg.origin, registry: baseEntry.pkg.registry };
      } else if (baseVersions) {
        change.previousVersion = pickPreviousVersion([...baseVersions.keys()], version);
      }
      if (baseSide === null) change.baselineUnavailable = true;
      changes.push(change);
    }
  }

  return changes.sort(
    (a, b) =>
      codeUnitCompare(a.pkg.name, b.pkg.name) || codeUnitCompare(a.pkg.version, b.pkg.version),
  );
}
