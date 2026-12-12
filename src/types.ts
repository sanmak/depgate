// Core domain types. Extension points for v0.2 (reachability, more ecosystems)
// live here so later milestones don't need to reshape them.

export type EcosystemId = 'npm' | 'PyPI';

export type Decision = 'block' | 'warn' | 'allow';

export type Mode = 'warn' | 'enforce';

export interface PackageRef {
  ecosystem: EcosystemId;
  name: string;
  version: string;
}

export type ChangeKind = 'added' | 'changed';

/** Where a resolved package comes from. First-party packages are never reported. */
export type Origin = 'registry' | 'git' | 'url';

export type DependencyScope = 'runtime' | 'development' | 'unknown';

export interface DependencyChange {
  pkg: PackageRef;
  kind: ChangeKind;
  /** Previous version when kind === 'changed'. */
  previousVersion?: string;
  direct: boolean;
  /** Lockfile path the change came from (monorepos have several). */
  lockfile: string;
  scope: DependencyScope;
  origin: Origin;
  /** null = the ecosystem's public registry; otherwise the custom registry/index URL. */
  registry: string | null;
  /**
   * Set when the same name@version was on base but from a different origin or
   * registry (a source swap, AC4.3); holds the base source. previousVersion equals version.
   */
  previousSource?: { origin: Origin; registry: string | null };
  /** The base lockfile could not be read, so every head package is reported as added (AC4.6). */
  baselineUnavailable?: true;
  /** Reserved for M5 ("transitive via foo"). Not populated in M1. */
  via?: string[];
}

export type FindingSource = 'vulnerability' | 'trust' | 'infra';

export interface Finding {
  change: DependencyChange;
  source: FindingSource;
  /** Stable rule id, e.g. "kev", "not-found", "fresh-version". Shown to users. */
  rule: string;
  severity: Decision;
  /** One-line, plain-text reason. Rendered only after sanitisation. */
  reason: string;
  /** Exact fix suggestion, e.g. "npm i lodash@4.17.21". */
  fix?: string;
  advisoryIds?: string[];
  /** Reserved for v0.2. Not populated in v0.1. */
  reachability?: 'reachable' | 'unreachable' | 'unknown';
}

// ---------------------------------------------------------------------------
// Lockfiles (M1)

export type LockfileFamily =
  'npm-lock' | 'pnpm-lock' | 'yarn-lock' | 'requirements' | 'poetry-lock' | 'uv-lock';

export type LockfileFormat =
  | 'package-lock'
  | 'pnpm-lock'
  | 'yarn-v1'
  | 'yarn-berry'
  | 'requirements'
  | 'poetry-lock'
  | 'uv-lock';

/** Parser output (internal). diff.ts maps it to DependencyChange. */
export interface ResolvedPackage {
  /** Real name (aliases resolved); PEP 503-normalised for PyPI. */
  name: string;
  /** Exact resolved version, peer suffix stripped. */
  version: string;
  direct: boolean;
  scope: DependencyScope;
  origin: Origin;
  registry: string | null;
}

export type DiagnosticCode =
  | 'too-large'
  | 'too-many-lockfiles'
  | 'budget-exhausted'
  | 'too-many-entries'
  | 'parse-timeout'
  | 'malformed'
  | 'unsupported-version'
  | 'invalid-entry'
  | 'unpinned'
  | 'extra-index-url'
  | 'manifest-unavailable'
  | 'baseline-unavailable'
  | 'not-regular-file'
  | 'git-error';

/**
 * A non-fatal problem with one lockfile. `unverified`: packages may be missing,
 * M4 warns "could not verify". `degraded`: all packages present, metadata partial.
 */
export interface Diagnostic {
  /** Raw path; sanitised at render time. '' for run-level diagnostics. */
  lockfile: string;
  side: 'base' | 'head' | 'both';
  code: DiagnosticCode;
  impact: 'unverified' | 'degraded';
  /** Plain text, at most 200 characters; may embed raw names. */
  message: string;
}

export interface ParsedLockfile {
  format: LockfileFormat | null;
  packages: ResolvedPackage[];
  diagnostics: Diagnostic[];
}

export interface ParseInput {
  path: string;
  content: string;
  /** Sibling manifest text (package.json / pyproject.toml) at the same commit, if read. */
  manifest?: string | undefined;
  /** Set when the manifest could not be read; the parser emits manifest-unavailable. */
  manifestProblem?: string | undefined;
}

export interface ParseBudgetLike {
  tick(): void;
  entry(): void;
  check(): void;
}

/** Implemented once per lockfile family. Parses text only; never executes anything. */
export interface LockfileParser {
  family: LockfileFamily;
  ecosystem: EcosystemId;
  /** Whether the parser wants the sibling manifest (yarn, poetry). */
  manifest?: 'package.json' | 'pyproject.toml';
  parse(input: ParseInput, budget: ParseBudgetLike): ParsedLockfile;
}

export interface LockfileSummary {
  path: string;
  format: LockfileFormat | null;
  status: 'added' | 'modified' | 'renamed' | 'deleted';
}

export interface LockfileDiffResult {
  lockfiles: LockfileSummary[];
  changes: DependencyChange[];
  diagnostics: Diagnostic[];
}

// ---------------------------------------------------------------------------
// Vulnerability data (M2)

export type SourceId = 'osv' | 'kev' | 'epss' | 'cache';

export type SourceDiagnosticCode =
  | 'osv-unavailable'
  | 'osv-incomplete'
  | 'osv-record-unavailable'
  | 'osv-record-mismatch'
  | 'too-many-packages'
  | 'too-many-advisories'
  | 'kev-unavailable'
  | 'epss-unavailable'
  | 'epss-incomplete'
  | 'cvss-unparseable'
  | 'version-unorderable'
  | 'cache-rejected';

export type SourceCause =
  | 'network'
  | 'timeout'
  | `http-${number}`
  | 'too-large'
  | 'invalid-json'
  | 'schema'
  | 'content-type'
  | 'redirect-refused'
  | 'not-https'
  | 'host-refused'
  | 'circuit-open'
  | 'deadline'
  | 'limit'
  | 'invalid-id'
  | 'unorderable'
  | 'unparseable'
  | 'stale'
  | 'key-mismatch'
  | 'internal';

/**
 * A non-fatal problem with a data source. `unverified`: vulnerability presence is
 * unknown for the subjects (M4: "could not verify"). `degraded`: advisories known but
 * enrichment incomplete. `info`: nothing missing.
 */
export interface SourceDiagnostic {
  code: SourceDiagnosticCode;
  impact: 'unverified' | 'degraded' | 'info';
  source: SourceId;
  /** Always one of the causes allowed for `code` (requirements.md catalogue). */
  cause: SourceCause;
  /** Change keys, advisory ids or CVE ids; first 50. Raw; sanitised at render time. */
  subjects: string[];
  subjectCount: number;
  /** Plain text, at most 200 characters; never contains response text. */
  message: string;
}

export interface CvssScore {
  version: '2.0' | '3.0' | '3.1' | '4.0';
  score: number;
  vector: string;
}

export type KevStatus =
  | { status: 'listed'; cve: string; dateAdded: string; knownRansomwareCampaignUse: string | null }
  | { status: 'not-listed' }
  | { status: 'unknown' };

export type EpssStatus =
  | { status: 'scored'; cve: string; score: number; percentile: number; date: string }
  | { status: 'not-scored' }
  | { status: 'unknown' };

export type SeverityLabel = 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL';

/** OSV records describing one vulnerability, joined by id ∪ aliases. */
export interface AdvisoryGroup {
  /** Lowest MAL- id, else lowest GHSA- id, else lowest id. */
  primaryId: string;
  /** Sorted ids and aliases. Raw; sanitised at render time. */
  ids: string[];
  cves: string[];
  malicious: boolean;
  /** Primary record's summary: raw, untrusted, at most 1 000 characters. Never logged. */
  summary: string | null;
  published: string | null;
  modified: string | null;
  /** false: ids only (record unavailable, mismatched, invalid id, over cap, deadline). */
  details: boolean;
  cvss: CvssScore | null;
  severityLabel: SeverityLabel | null;
  /** Always 'unknown' when details is false. */
  kev: KevStatus;
  /** Always 'unknown' when details is false. */
  epss: EpssStatus;
  /** Lowest version above the current one fixed for this advisory; null if none or unknown. */
  fixed: string | null;
}

export interface ChangeVulnerabilities {
  change: DependencyChange;
  /** 'checked' only when the change is complete; advisories on 'unknown' are a lower bound. */
  status: 'checked' | 'unknown';
  /** 'claimed-version' for git/url origins: OSV saw the lockfile's version string, not the source. */
  basis: 'registry-version' | 'claimed-version';
  /** Sorted by primaryId. */
  advisories: AdvisoryGroup[];
  /** Lowest version fixing every advisory of this change; null if none or data incomplete. */
  fixAll: string | null;
}

export interface VulnerabilityReport {
  /** One entry per input change, in input order. */
  changes: ChangeVulnerabilities[];
  diagnostics: SourceDiagnostic[];
  kevCatalogVersion: string | null;
  epssDate: string | null;
}

export interface RunResult {
  decision: Decision;
  findings: Finding[];
}
