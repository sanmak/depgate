// Shared input and gates for the nine trust rules (M3 design → Data flow). Each rule
// is a pure function of RuleInput; the gates turn missing registry data into the
// right status so no rule ever reports `passed` on data it did not see.

import { normalisePypiName } from '../lockfiles/names.js';
import type { PackageLookup, VersionFacts } from '../sources/registry/facts.js';
import type {
  ChangeVulnerabilities,
  DependencyChange,
  SourceCause,
  TrustCheck,
  TrustOptions,
  TrustRule,
} from '../types.js';
import type { PopularIndex } from './typosquat.js';

export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;
/** A publish time later than now + 5 minutes is clock skew (M3-AC5.6). */
export const SKEW_MS = 5 * 60_000;

export const DEFAULT_OPTIONS: Readonly<TrustOptions> = Object.freeze({
  newPackageDays: 30,
  freshVersionDays: 3,
  lowAdoptionWeekly: 100,
  allowScopes: Object.freeze([]) as readonly string[],
  allowPackages: Object.freeze([]) as readonly string[],
});

export interface RuleInput {
  change: DependencyChange;
  /** Registry lookup for this change's name; null when not looked up. */
  pkg: PackageLookup | null;
  /** Why there is no lookup (D7 private source, or over the lookup cap). */
  skip: 'private-source' | 'limit' | null;
  /** The change's M2 entry, matched by identity. */
  vuln: ChangeVulnerabilities | undefined;
  /** Popular-list index for the ecosystem; null when the bundled list is invalid. */
  popular: PopularIndex | null;
  opts: TrustOptions;
  now: number;
}

export const notApplicable = (rule: TrustRule): TrustCheck => ({ rule, status: 'not-applicable' });
export const unknown = (rule: TrustRule, cause: SourceCause): TrustCheck => ({
  rule,
  status: 'unknown',
  cause,
});
export const passed = (rule: TrustRule): TrustCheck => ({ rule, status: 'passed' });

/** The change's npm scope is allow-listed (M3-AC5.14). */
function allowScoped(change: DependencyChange, opts: TrustOptions): boolean {
  const { name, ecosystem } = change.pkg;
  if (ecosystem !== 'npm' || !name.startsWith('@')) return false;
  const scope = name.slice(0, name.indexOf('/')).toLowerCase();
  return opts.allowScopes.some((s) => s.toLowerCase() === scope);
}

/** The change's name is in `allow-packages`: exact for npm, PEP 503 for PyPI (M4-AC3.8). */
function allowNamed(change: DependencyChange, opts: TrustOptions): boolean {
  const { name, ecosystem } = change.pkg;
  if (ecosystem === 'npm') return opts.allowPackages.includes(name);
  const wanted = normalisePypiName(name);
  return opts.allowPackages.some((p) => normalisePypiName(p) === wanted);
}

/** Why `typosquat`, `low-adoption` and the private-source warning do not apply, or null. */
export function allowListed(
  change: DependencyChange,
  opts: TrustOptions,
): 'allow-scope' | 'allow-package' | null {
  if (allowScoped(change, opts)) return 'allow-scope';
  return allowNamed(change, opts) ? 'allow-package' : null;
}

/**
 * Package-level gate for registry-based rules: a TrustCheck when the registry
 * data is missing or the package does not exist, else the found lookup.
 */
export function packageGate(
  input: RuleInput,
  rule: TrustRule,
): TrustCheck | Extract<PackageLookup, { status: 'found' }> {
  if (input.skip !== null) return unknown(rule, input.skip);
  const pkg = input.pkg;
  if (pkg === null) return unknown(rule, 'internal');
  if (pkg.status === 'unknown') return unknown(rule, pkg.cause);
  if (pkg.status === 'not-found') return { rule, status: 'skipped', reason: 'not-found' };
  return pkg;
}

/** Version-level gate on top of packageGate (M3-AC5.12 for a version-level not-found). */
export function versionGate(
  input: RuleInput,
  rule: TrustRule,
  version: string,
): TrustCheck | VersionFacts {
  const pkg = packageGate(input, rule);
  if ('rule' in pkg) return pkg;
  const v = pkg.versions.get(version);
  if (v === undefined) return unknown(rule, 'internal');
  if (v.status === 'unknown') return unknown(rule, v.cause);
  if (v.status === 'not-found') return { rule, status: 'skipped', reason: 'not-found' };
  return v.facts;
}

/** Age check shared by new-package and fresh-version (M3-AC5.4 – AC5.6). */
export function ageOf(
  published: string,
  now: number,
): { ok: true; ageMs: number } | { ok: false; cause: 'clock-skew' | 'schema' } {
  const at = Date.parse(published);
  if (Number.isNaN(at)) return { ok: false, cause: 'schema' };
  if (at > now + SKEW_MS) return { ok: false, cause: 'clock-skew' };
  return { ok: true, ageMs: Math.max(0, now - at) };
}
