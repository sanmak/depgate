// M3 orchestration (design → Architecture). `fetchRegistryFacts` does the I/O
// (runs alongside the M2 lookup); `evaluateTrust` is pure: facts + M2 report +
// popular lists → TrustReport. Both catch internally and never reject (AC7.5), and
// neither error path can produce `not-found`.

import * as core from '@actions/core';
import { Cache, MemoryStore, type CacheStore } from '../sources/cache.js';
import { changeKey, sourceDiagnostic } from '../sources/diagnostics.js';
import { createHttpClient, type HttpClient } from '../sources/http.js';
import { lookupKey, type PackageLookup, type RegistryFacts } from '../sources/registry/facts.js';
import { fetchNpm } from '../sources/registry/npm.js';
import { fetchPypi, provenanceBudget } from '../sources/registry/pypi.js';
import type { SignatureOverrides } from '../sources/registry/schemas.js';
import {
  TRUST_RULES,
  type ChangeTrust,
  type ChangeVulnerabilities,
  type DependencyChange,
  type RegistryStatus,
  type SourceCause,
  type SourceDiagnostic,
  type TrustCheck,
  type TrustDiagnosticCode,
  type TrustOptions,
  type TrustReport,
  type TrustRule,
  type VulnerabilityReport,
} from '../types.js';
import { lowAdoption } from './adoption.js';
import { newPackage } from './age.js';
import { deprecated } from './deprecated.js';
import { freshVersion } from './freshVersion.js';
import { installScripts } from './installScripts.js';
import { malicious } from './malicious.js';
import { notFound } from './notFound.js';
import { parsePopular, type PopularEcosystem } from './popular.js';
import { provenanceRegression } from './provenance.js';
import { allowListed, DEFAULT_OPTIONS, type RuleInput } from './rule.js';
import { indexPopular, typosquat, type PopularIndex } from './typosquat.js';

export const MAX_LOOKUPS = 2000;
export const DEADLINE_MS = 120_000;

// --- options -----------------------------------------------------------------

export class TrustOptionsError extends Error {}

export const NPM_SCOPE = /^@[a-z0-9][a-z0-9._~-]*$/i;

/** SPEC §5/§7 defaults; M4 passes config here (M3-AC5.13). Invalid scopes throw (AC5.14). */
export function resolveOptions(partial: Partial<TrustOptions> = {}): TrustOptions {
  const opts: TrustOptions = { ...DEFAULT_OPTIONS, ...partial };
  for (const scope of opts.allowScopes) {
    if (!NPM_SCOPE.test(scope))
      throw new TrustOptionsError(`invalid npm scope in allowScopes: ${scope}`);
  }
  for (const key of ['newPackageDays', 'freshVersionDays', 'lowAdoptionWeekly'] as const) {
    if (!Number.isFinite(opts[key]) || opts[key] < 0)
      throw new TrustOptionsError(`invalid ${key}: ${String(opts[key])}`);
  }
  return opts;
}

// --- applicability (Overview table; AC7.2) ------------------------------------

const ADDED_ONLY: ReadonlySet<TrustRule> = new Set([
  'not-found',
  'typosquat',
  'new-package',
  'low-adoption',
]);
const NPM_ONLY: ReadonlySet<TrustRule> = new Set(['install-scripts', 'low-adoption', 'deprecated']);
const REGISTRY_BASED: ReadonlySet<TrustRule> = new Set([
  'not-found',
  'new-package',
  'fresh-version',
  'provenance-regression',
  'install-scripts',
  'low-adoption',
  'deprecated',
]);

export function applies(rule: TrustRule, change: DependencyChange): boolean {
  if (ADDED_ONLY.has(rule) && change.kind !== 'added') return false;
  if (NPM_ONLY.has(rule) && change.pkg.ecosystem !== 'npm') return false;
  if (rule === 'provenance-regression')
    return (
      change.kind === 'changed' &&
      change.previousVersion !== undefined &&
      change.previousVersion !== change.pkg.version
    );
  return true;
}

const isPublic = (c: DependencyChange): boolean => c.origin === 'registry' && c.registry === null;
const keyOf = (c: DependencyChange): string => lookupKey(c.pkg.ecosystem, c.pkg.name);

// --- I/O ---------------------------------------------------------------------

export interface FetchDeps {
  http?: HttpClient;
  /** A ready cache (its own rejection callback). Default: a memory cache whose rejections become `cache-rejected` diagnostics. */
  cache?: Cache;
  /** Store for the default cache (tests seed poisoned entries here). */
  store?: CacheStore;
  now?: () => number;
  /** Test override of the not-found signatures (design D5). */
  signatures?: SignatureOverrides;
}

interface Needs {
  ecosystem: 'npm' | 'PyPI';
  name: string;
  versions: Set<string>;
  downloads: boolean;
  provenance: Set<string>;
}

export async function fetchRegistryFacts(
  changes: readonly DependencyChange[],
  options: TrustOptions = DEFAULT_OPTIONS,
  deps: FetchDeps = {},
): Promise<RegistryFacts> {
  const lookups = new Map<string, PackageLookup>();
  const skipped = new Map<DependencyChange, 'private-source' | 'limit'>();
  const needs = new Map<string, Needs>();

  // Partition (D7) and collect the union of needs per lookup name (AC1.7).
  for (const c of changes) {
    if (!isPublic(c)) {
      skipped.set(c, 'private-source');
      continue;
    }
    const key = keyOf(c);
    let n = needs.get(key);
    if (n === undefined) {
      if (needs.size >= MAX_LOOKUPS) {
        skipped.set(c, 'limit');
        continue;
      }
      n = {
        ecosystem: c.pkg.ecosystem,
        name: c.pkg.name,
        versions: new Set(),
        downloads: false,
        provenance: new Set(),
      };
      needs.set(key, n);
    }
    n.versions.add(c.pkg.version);
    const prev = c.kind === 'changed' ? c.previousVersion : undefined;
    if (prev !== undefined && prev !== c.pkg.version) {
      n.versions.add(prev);
      n.provenance.add(prev).add(c.pkg.version);
    }
    if (c.pkg.ecosystem === 'npm' && c.kind === 'added' && allowListed(c, options) === null)
      n.downloads = true;
  }
  if (needs.size === 0) return { lookups, skipped, diagnostics: [] };

  const now = deps.now ?? Date.now;
  const http = deps.http ?? createHttpClient({ now });
  // M3-AC1.6: a rejected cache hit is dropped, refetched and reported.
  const rejected = new Map<SourceCause, number>();
  const cache =
    deps.cache ??
    new Cache(
      deps.store ?? new MemoryStore(),
      now,
      (d) => rejected.set(d.cause, (rejected.get(d.cause) ?? 0) + 1),
      core.isDebug() ? (l) => core.debug(l) : null,
    );
  const diagnostics = (): SourceDiagnostic[] =>
    [...rejected].map(([cause, count]) =>
      sourceDiagnostic(
        'cache-rejected',
        cause,
        [],
        `${String(count)} cached registry entr${count === 1 ? 'y' : 'ies'} rejected (${cause}) and refetched`,
      ),
    );
  const deadline = setTimeout(() => http.abortAll(), DEADLINE_MS);
  const budget = provenanceBudget();
  try {
    // One failing lookup must not hide the others (evaluation finding CQ-2).
    const entries = [...needs];
    const settled = await Promise.allSettled(
      entries.map(([, n]) => {
        const versions = [...n.versions];
        return n.ecosystem === 'npm'
          ? fetchNpm(n.name, { versions, downloads: n.downloads }, http, cache, deps.signatures)
          : fetchPypi(
              n.name,
              { versions, provenance: [...n.provenance] },
              http,
              cache,
              deps.signatures,
              budget,
            );
      }),
    );
    for (const [i, result] of settled.entries()) {
      const key = entries[i]?.[0] ?? '';
      if (result.status === 'fulfilled') {
        lookups.set(key, result.value);
      } else {
        core.debug(
          `depgate: internal error in registry lookup: ${result.reason instanceof Error ? (result.reason.stack ?? result.reason.message) : String(result.reason)}`,
        );
        lookups.set(key, { status: 'unknown', cause: 'internal' });
      }
    }
    return { lookups, skipped, diagnostics: diagnostics() };
  } catch (error) {
    core.debug(
      `depgate: internal error in registry lookup: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
    );
    for (const key of needs.keys())
      if (!lookups.has(key)) lookups.set(key, { status: 'unknown', cause: 'internal' });
    return { lookups, skipped, diagnostics: diagnostics() };
  } finally {
    clearTimeout(deadline);
  }
}

// --- evaluation ----------------------------------------------------------------

const n = (count: number, what: string) => `${String(count)} ${what}${count === 1 ? '' : 's'}`;
export const TRUST_MESSAGES: Record<
  TrustDiagnosticCode,
  (cause: SourceCause, count: number) => string
> = {
  'npm-unavailable': (c, k) =>
    `npm registry lookup failed for ${n(k, 'package')} (${c}); trust checks could not be verified`,
  'npm-version-unavailable': (c, k) => `npm version data unavailable for ${n(k, 'package')} (${c})`,
  'npm-downloads-unavailable': (c, k) =>
    `npm download counts unavailable for ${n(k, 'package')} (${c})`,
  'pypi-unavailable': (c, k) =>
    `PyPI lookup failed for ${n(k, 'package')} (${c}); trust checks could not be verified`,
  'pypi-version-unavailable': (c, k) =>
    `PyPI release data unavailable for ${n(k, 'package')} (${c})`,
  'pypi-provenance-unavailable': (c, k) =>
    `PyPI provenance (PEP 740) unavailable for ${n(k, 'package')} (${c})`,
  'too-many-registry-lookups': (_c, k) =>
    `${n(k, 'package')} not looked up: over the ${String(MAX_LOOKUPS)}-name registry limit`,
  'not-looked-up': (_c, k) =>
    `${n(k, 'package')} from a custom registry, git or URL not looked up on public registries`,
  'publish-time-invalid': (c, k) => `invalid publish time for ${n(k, 'package')} (${c})`,
  'popular-list-invalid': () =>
    'bundled popular-package list invalid; typosquat checks unavailable',
};

class Sink {
  private readonly buckets = new Map<
    string,
    { code: TrustDiagnosticCode; cause: SourceCause; subjects: string[] }
  >();
  add(code: TrustDiagnosticCode, cause: SourceCause, subject: string | null): void {
    const k = `${code}\u0000${cause}`;
    const b = this.buckets.get(k) ?? { code, cause, subjects: [] };
    if (subject !== null && !b.subjects.includes(subject)) b.subjects.push(subject);
    this.buckets.set(k, b);
  }
  all(): SourceDiagnostic[] {
    return [...this.buckets.values()].map((b) =>
      sourceDiagnostic(
        b.code,
        b.cause,
        b.subjects,
        TRUST_MESSAGES[b.code](b.cause, b.subjects.length),
      ),
    );
  }
}

const RULES: Record<TrustRule, (i: RuleInput) => TrustCheck> = {
  'not-found': notFound,
  malicious,
  typosquat,
  'new-package': newPackage,
  'fresh-version': freshVersion,
  'provenance-regression': provenanceRegression,
  'install-scripts': installScripts,
  'low-adoption': lowAdoption,
  deprecated,
};

function registryStatus(
  c: DependencyChange,
  pkg: PackageLookup | null,
  skip: 'private-source' | 'limit' | null,
): RegistryStatus {
  if (skip === 'private-source') return { status: 'not-looked-up', cause: 'private-source' };
  if (skip === 'limit') return { status: 'unknown', cause: 'limit' };
  if (pkg === null) return { status: 'unknown', cause: 'internal' };
  if (pkg.status === 'unknown') return { status: 'unknown', cause: pkg.cause };
  if (pkg.status === 'not-found') return { status: 'not-found', level: 'package' };
  const v = pkg.versions.get(c.pkg.version);
  if (v?.status === 'not-found') return { status: 'not-found', level: 'version' };
  return { status: 'found' };
}

function diagnose(
  sink: Sink,
  c: DependencyChange,
  pkg: PackageLookup | null,
  skip: string | null,
  checks: TrustCheck[],
): void {
  const key = changeKey(c);
  const eco = c.pkg.ecosystem === 'npm' ? 'npm' : 'pypi';
  if (skip === 'private-source') sink.add('not-looked-up', 'private-source', key);
  if (skip === 'limit') sink.add('too-many-registry-lookups', 'limit', key);
  if (pkg?.status === 'unknown') sink.add(`${eco}-unavailable`, pkg.cause, key);
  if (pkg?.status === 'found') {
    const versions = [c.pkg.version];
    if (c.kind === 'changed' && c.previousVersion !== undefined) versions.push(c.previousVersion);
    for (const v of versions) {
      const l = pkg.versions.get(v);
      if (l?.status === 'unknown') sink.add(`${eco}-version-unavailable`, l.cause, key);
      if (l?.status === 'found') {
        if (l.facts.publishedCause === 'schema') sink.add('publish-time-invalid', 'schema', key);
        const pc = l.facts.provenanceCause;
        if (pc !== undefined && eco === 'pypi') sink.add('pypi-provenance-unavailable', pc, key);
      }
    }
    if (pkg.firstPublishedCause === 'schema' && c.kind === 'added')
      sink.add('publish-time-invalid', 'schema', key);
    if (pkg.downloadsCause !== undefined && eco === 'npm')
      sink.add('npm-downloads-unavailable', pkg.downloadsCause, key);
  }
  if (checks.some((ch) => ch.status === 'unknown' && ch.cause === 'clock-skew'))
    sink.add('publish-time-invalid', 'clock-skew', key);
}

export interface EvaluateDeps {
  now?: () => number;
  /** Raw bundled lists (validated here, AC6.1/6.2). */
  popular: { npm: unknown; pypi: unknown };
}

const allUnknown = (c: DependencyChange): TrustCheck[] =>
  TRUST_RULES.map((rule) =>
    applies(rule, c)
      ? { rule, status: 'unknown', cause: 'internal' }
      : { rule, status: 'not-applicable' },
  );

export function evaluateTrust(
  changes: readonly DependencyChange[],
  vulns: VulnerabilityReport,
  facts: RegistryFacts,
  deps: EvaluateDeps,
  options: TrustOptions = DEFAULT_OPTIONS,
): TrustReport {
  const now = (deps.now ?? Date.now)();
  const sink = new Sink();
  const index = (eco: PopularEcosystem, raw: unknown): PopularIndex | null => {
    const list = parsePopular(raw, eco);
    return list === null ? null : indexPopular(list);
  };
  const popular = { npm: index('npm', deps.popular.npm), PyPI: index('PyPI', deps.popular.pypi) };
  try {
    const byIdentity = new Map<DependencyChange, ChangeVulnerabilities>();
    const byKey = new Map<string, ChangeVulnerabilities>();
    for (const v of vulns.changes) {
      byIdentity.set(v.change, v);
      byKey.set(changeKey(v.change), v);
    }
    const out: ChangeTrust[] = changes.map((c) => {
      const skip = facts.skipped.get(c) ?? null;
      const pkg = skip === null ? (facts.lookups.get(keyOf(c)) ?? null) : null;
      const input: RuleInput = {
        change: c,
        pkg,
        skip,
        vuln: byIdentity.get(c) ?? byKey.get(changeKey(c)),
        popular: popular[c.pkg.ecosystem],
        opts: options,
        now,
      };
      const checks = TRUST_RULES.map((rule) =>
        applies(rule, c) ? RULES[rule](input) : ({ rule, status: 'not-applicable' } as TrustCheck),
      );
      // AC4.2: never `passed` for a registry check without registry data.
      if (skip !== null) {
        for (const [i, ch] of checks.entries()) {
          if (REGISTRY_BASED.has(ch.rule) && ch.status === 'passed')
            checks[i] = { rule: ch.rule, status: 'unknown', cause: skip };
        }
      }
      diagnose(sink, c, pkg, skip, checks);
      return { change: c, registry: registryStatus(c, pkg, skip), checks };
    });
    for (const eco of ['npm', 'PyPI'] as const) {
      if (popular[eco] === null && changes.some((c) => c.pkg.ecosystem === eco))
        sink.add('popular-list-invalid', 'schema', null);
    }
    return {
      changes: out,
      diagnostics: [...facts.diagnostics, ...sink.all()],
      popular: { npm: popular.npm?.retrieved ?? null, pypi: popular.PyPI?.retrieved ?? null },
    };
  } catch (error) {
    core.debug(
      `depgate: internal error in trust evaluation: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
    );
    const ecos = new Set(changes.map((c) => c.pkg.ecosystem));
    const diags = [...ecos].map((e) =>
      sourceDiagnostic(
        e === 'npm' ? 'npm-unavailable' : 'pypi-unavailable',
        'internal',
        changes.filter((c) => c.pkg.ecosystem === e).map(changeKey),
        'internal error',
      ),
    );
    return {
      changes: changes.map((c) => ({
        change: c,
        registry: { status: 'unknown', cause: 'internal' },
        checks: allUnknown(c),
      })),
      diagnostics: diags,
      popular: { npm: popular.npm?.retrieved ?? null, pypi: popular.PyPI?.retrieved ?? null },
    };
  }
}
