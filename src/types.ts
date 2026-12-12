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

export interface RunResult {
  decision: Decision;
  findings: Finding[];
}
