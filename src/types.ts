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

export interface DependencyChange {
  pkg: PackageRef;
  kind: ChangeKind;
  /** Previous version when kind === 'changed'. */
  previousVersion?: string;
  direct: boolean;
  /** Lockfile path the change came from (monorepos have several). */
  lockfile: string;
  scope: 'runtime' | 'development' | 'unknown';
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

/** Implemented once per package ecosystem (M1+). */
export interface Ecosystem {
  id: EcosystemId;
  /** Returns true if this ecosystem handles the given lockfile path. */
  matches(lockfilePath: string): boolean;
  /** Parses lockfile text (never executes anything) into resolved packages. */
  parse(lockfilePath: string, content: string): PackageRef[];
}

export interface RunResult {
  decision: Decision;
  findings: Finding[];
}
