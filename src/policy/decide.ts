// The decision engine (SPEC §6; M4 design → Decision table). Pure: facts from M1–M3
// plus the policy → findings and one decision. Order: rules, downgrades, ignores, then
// (applyOverride) the label. Reasons are raw text; they are sanitised when logged or
// rendered.

import { changeKey } from '../sources/diagnostics.js';
import { describeEvidence } from '../trust/log.js';
import { allowListed } from '../trust/rule.js';
import type {
  AdvisoryGroup,
  ChangeTrust,
  ChangeVulnerabilities,
  Decision,
  DependencyChange,
  Diagnostic,
  DiagnosticCode,
  Finding,
  LockfileDiffResult,
  Policy,
  PolicyResult,
  SourceDiagnostic,
  SourceDiagnosticCode,
  TrustReport,
  VulnerabilityReport,
} from '../types.js';
import type { OverrideResult } from './overrides.js';

/** Below this CVSS score an advisory creates no finding (SPEC §6). */
const CVSS_WARN = 4;
const DAY_MS = 86_400_000;
const VULN_BLOCKS: ReadonlySet<string> = new Set(['kev', 'cvss', 'epss']);

/** gate: warns, blocks under fail-closed. warn: never blocks. none: no finding. */
type Weight = 'gate' | 'warn' | 'none';

/**
 * Weight of a lockfile diagnostic with impact `degraded`; `unverified` ones are always
 * `gate` (M4-AC4.1, AC4.5). Exhaustive by type, so a new code must be judged here.
 */
const DEGRADED_LOCKFILE: Record<DiagnosticCode, Exclude<Weight, 'gate'>> = {
  'too-large': 'none',
  'too-many-lockfiles': 'none',
  'budget-exhausted': 'none',
  'too-many-entries': 'none',
  'parse-timeout': 'none',
  malformed: 'none',
  'unsupported-version': 'none',
  'invalid-entry': 'none',
  unpinned: 'none',
  'extra-index-url': 'warn',
  'manifest-unavailable': 'none',
  'baseline-unavailable': 'warn',
  'not-regular-file': 'none',
  'git-error': 'none',
};

/** `gate` when the gap could hide a block (M4-AC4.1 – AC4.4, design D4). */
const SOURCE: Record<SourceDiagnosticCode, Weight> = {
  'osv-unavailable': 'gate',
  'osv-incomplete': 'gate',
  'osv-record-unavailable': 'gate',
  'osv-record-mismatch': 'gate',
  'too-many-packages': 'gate',
  'too-many-advisories': 'gate',
  'kev-unavailable': 'gate',
  'epss-unavailable': 'gate',
  'epss-incomplete': 'gate',
  'cvss-unparseable': 'gate',
  'version-unorderable': 'gate',
  'cache-rejected': 'none',
  'npm-unavailable': 'gate',
  'npm-version-unavailable': 'warn',
  'npm-downloads-unavailable': 'warn',
  'pypi-unavailable': 'gate',
  'pypi-version-unavailable': 'warn',
  'pypi-provenance-unavailable': 'warn',
  'too-many-registry-lookups': 'gate',
  'not-looked-up': 'none',
  'publish-time-invalid': 'warn',
  'popular-list-invalid': 'warn',
};

export function lockfileWeight(d: Pick<Diagnostic, 'code' | 'impact' | 'side'>): Weight {
  if (d.impact === 'degraded') return DEGRADED_LOCKFILE[d.code];
  return d.side === 'base' ? 'warn' : 'gate';
}

export const sourceWeight = (code: SourceDiagnosticCode): Weight => SOURCE[code];

export interface DecideInput {
  diff: Pick<LockfileDiffResult, 'changes' | 'diagnostics'>;
  vulns: VulnerabilityReport;
  trust: TrustReport;
  policy: Policy;
  /** Why the PR's own config is invalid (M4-AC1.9), or null. */
  prConfigError: string | null;
  /** Why the pull request could not be read at all (M4-AC4.9), or null. */
  unreadable?: string | null;
  now: number;
}

// --- findings -----------------------------------------------------------------

const unverifiedSeverity = (weight: 'gate' | 'warn', policy: Policy): Decision =>
  weight === 'gate' && policy.failClosed ? 'block' : 'warn';

const infra = (reason: string, severity: Decision, change: DependencyChange | null = null) =>
  ({ change, source: 'infra', rule: 'could-not-verify', severity, reason }) satisfies Finding;

function advisoryFinding(
  entry: ChangeVulnerabilities,
  a: AdvisoryGroup,
  policy: Policy,
): Finding | null {
  const t = policy.thresholds;
  const score = a.cvss?.score ?? null;
  const epss = a.epss.status === 'scored' ? a.epss.score : null;
  const fixable = a.fixed !== null;

  const rules: string[] = [];
  if (a.kev.status === 'listed') rules.push('kev');
  if (score !== null && fixable) {
    if (score >= t.cvssBlock) rules.push('cvss');
    if (epss !== null && epss >= t.epssBlock && score >= t.epssCvssFloor) rules.push('epss');
  }
  if (rules.length === 0) {
    if (score !== null ? score < CVSS_WARN : a.severityLabel === 'LOW') return null;
  }

  const parts = [a.cves[0] !== undefined && a.cves[0] !== a.primaryId ? a.cves[0] : a.primaryId];
  if (rules.length > 0) parts.push(`blocked by ${rules.join(', ')}`);
  if (a.kev.status === 'listed') parts.push('known exploited (KEV)');
  parts.push(score === null ? 'severity unknown' : `CVSS ${String(score)}`);
  if (epss !== null) parts.push(`EPSS ${String(epss)}`);
  if (!fixable) parts.push(a.details ? 'no fixed version' : 'fix unknown');
  else if (entry.fixAll !== null && entry.fixAll !== a.fixed)
    parts.push(`${entry.fixAll} fixes every known advisory`);
  if (entry.basis === 'claimed-version') parts.push("version as claimed by the lockfile's source");

  return {
    change: entry.change,
    source: 'vulnerability',
    rule: rules[0] ?? 'vulnerability',
    severity: rules.length > 0 ? 'block' : 'warn',
    reason: parts.join(' · '),
    ...(a.fixed === null ? {} : { fix: a.fixed }),
    advisoryIds: [...new Set([a.primaryId, ...a.ids, ...a.cves])],
  };
}

const isPrivate = (c: DependencyChange) => c.origin !== 'registry' || c.registry !== null;

function trustFindings(
  ct: ChangeTrust | undefined,
  vulns: ChangeVulnerabilities | undefined,
  change: DependencyChange,
  policy: Policy,
): Finding[] {
  const out: Finding[] = [];
  const add = (f: Omit<Finding, 'change' | 'source'>) =>
    out.push({ change, source: 'trust', ...f });

  // From the M2 report itself, so a failure in the trust checks cannot hide malware.
  const malicious = (vulns?.advisories ?? []).filter((a) => a.malicious);
  if (malicious.length > 0) {
    const ids = [...new Set(malicious.flatMap((a) => [a.primaryId, ...a.ids]))];
    add({
      rule: 'malicious',
      severity: 'block',
      reason: `listed as malicious: ${malicious.map((a) => a.primaryId).join(', ')}`,
      fix: 'remove this package',
      advisoryIds: ids,
    });
  }

  for (const check of ct?.checks ?? []) {
    if (check.status !== 'flagged') continue;
    const e = check.evidence;
    if (e.rule === 'malicious') {
      if (malicious.length === 0)
        add({
          rule: 'malicious',
          severity: 'block',
          reason: `listed as malicious: ${e.advisoryIds.join(', ')}`,
          fix: 'remove this package',
          advisoryIds: e.advisoryIds,
        });
    } else if (e.rule === 'not-found') {
      const best = e.suggestions[0]?.name;
      add({
        rule: 'not-found',
        severity: 'block',
        reason:
          e.level === 'package'
            ? 'this package does not exist on the registry'
            : 'this version does not exist on the registry',
        fix:
          best !== undefined
            ? `did you mean ${best}? Otherwise remove it`
            : e.level === 'package'
              ? 'remove this package'
              : 'use a published version',
      });
    } else {
      add({ rule: check.rule, severity: 'warn', reason: describeEvidence(e) });
    }
  }

  if (change.kind === 'changed' && ct?.registry.status === 'not-found')
    add({
      rule: 'not-found',
      severity: 'warn',
      reason: `this ${ct.registry.level} does not exist on the registry`,
      fix: 'use a published version',
    });

  if (
    isPrivate(change) &&
    (change.kind === 'added' || change.previousSource !== undefined) &&
    allowListed(change, policy.trust) === null
  ) {
    const from = change.origin === 'registry' ? 'a custom registry' : `a ${change.origin} source`;
    add({
      rule: 'private-source',
      severity: 'warn',
      reason: `${change.previousSource === undefined ? 'comes from' : 'now comes from'} ${from}, so it was not checked against the public registry`,
      fix: 'if this is expected, add it to trust.allow-scopes or trust.allow-packages',
    });
  }
  return out;
}

/** Whether a diagnostic already explains a problem with this change. */
function covers(d: SourceDiagnostic, keys: readonly string[]): boolean {
  if (SOURCE[d.code] === 'none') return false;
  return (
    d.subjects.length === 0 ||
    d.subjectCount > d.subjects.length ||
    d.subjects.some((s) => keys.includes(s))
  );
}

/** M4-AC4.7: an unknown result that no diagnostic explains still gets a finding. */
function unexplained(
  change: DependencyChange,
  v: ChangeVulnerabilities | undefined,
  ct: ChangeTrust | undefined,
  input: DecideInput,
): Finding | null {
  const key = changeKey(change);
  const what: string[] = [];
  let gate = false;

  if (v === undefined || v.status === 'unknown') {
    const keys = [key, ...(v?.advisories ?? []).flatMap((a) => [a.primaryId, ...a.ids])];
    if (!input.vulns.diagnostics.some((d) => covers(d, keys))) {
      what.push('vulnerabilities');
      gate = true;
    }
  }
  const unknown = (ct?.checks ?? []).filter(
    (c) =>
      c.status === 'unknown' &&
      c.cause !== 'private-source' &&
      // Follows from the vulnerability status, reported above or by a diagnostic.
      c.rule !== 'malicious',
  );
  if (ct === undefined || unknown.length > 0) {
    // A warning-only diagnostic must not stand in for "does it exist?", which can block.
    const canBlock = ct === undefined || unknown.some((c) => c.rule === 'not-found');
    const needsGate = canBlock && input.policy.failClosed;
    if (
      !input.trust.diagnostics.some(
        (d) => covers(d, [key]) && (!needsGate || SOURCE[d.code] === 'gate'),
      )
    ) {
      what.push(ct === undefined ? 'trust checks' : unknown.map((c) => c.rule).join(', '));
      if (canBlock) gate = true;
    }
  }
  if (what.length === 0) return null;
  return infra(
    `could not verify: ${what.join('; ')}`,
    unverifiedSeverity(gate ? 'gate' : 'warn', input.policy),
    change,
  );
}

// --- downgrades and ignores -----------------------------------------------------

function downgrade(f: Finding, policy: Policy): Finding {
  if (f.severity !== 'block' || f.change === null || !VULN_BLOCKS.has(f.rule)) return f;
  if (policy.devDepsWarnOnly && f.change.scope === 'development')
    return { ...f, severity: 'warn', downgraded: 'dev-dependency' };
  if (f.change.baselineUnavailable)
    return { ...f, severity: 'warn', downgraded: 'baseline-unavailable' };
  return f;
}

const expired = (expires: string, now: number) =>
  now >= Date.parse(`${expires}T00:00:00Z`) + DAY_MS;

// --- result ---------------------------------------------------------------------

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Run-level findings first within a severity, then by location, package and rule. */
function order(a: Finding, b: Finding): number {
  const rank = (f: Finding) => (f.severity === 'block' ? 0 : 1);
  return (
    rank(a) - rank(b) ||
    compare(a.change?.lockfile ?? '', b.change?.lockfile ?? '') ||
    compare(a.change?.pkg.name ?? '', b.change?.pkg.name ?? '') ||
    compare(a.change?.pkg.version ?? '', b.change?.pkg.version ?? '') ||
    compare(a.rule, b.rule) ||
    compare(a.reason, b.reason)
  );
}

function result(
  findings: Finding[],
  ignored: PolicyResult['ignored'],
  override: PolicyResult['override'],
): PolicyResult {
  const sorted = [...findings].sort(order);
  const decision = sorted[0]?.severity ?? 'allow';
  return { decision, findings: sorted, ignored, override };
}

export function decide(input: DecideInput): PolicyResult {
  const { diff, vulns, trust, policy, now } = input;
  const all: Finding[] = [];

  if (input.unreadable)
    all.push(
      infra(
        `could not read the pull request: ${input.unreadable}`,
        unverifiedSeverity('gate', policy),
      ),
    );
  if (input.prConfigError !== null)
    all.push({
      change: null,
      source: 'infra',
      rule: 'config',
      severity: 'warn',
      reason: `this PR's policy file would fail every later PR once merged. ${input.prConfigError}`,
    });
  for (const d of diff.diagnostics) {
    const weight = lockfileWeight(d);
    if (weight === 'none') continue;
    const where = d.lockfile === '' ? '' : `${d.lockfile}: `;
    all.push(infra(`${where}${d.message} (${d.code})`, unverifiedSeverity(weight, policy)));
  }
  for (const d of [...vulns.diagnostics, ...trust.diagnostics]) {
    const weight = SOURCE[d.code];
    if (weight !== 'none')
      all.push(infra(`${d.message} (${d.code})`, unverifiedSeverity(weight, policy)));
  }

  const vulnOf = new Map(vulns.changes.map((v) => [v.change, v]));
  const trustOf = new Map(trust.changes.map((t) => [t.change, t]));
  for (const change of diff.changes) {
    const v = vulnOf.get(change);
    const ct = trustOf.get(change);
    for (const a of v?.advisories ?? []) {
      if (a.malicious || v === undefined) continue;
      const f = advisoryFinding(v, a, policy);
      if (f !== null) all.push(f);
    }
    all.push(...trustFindings(ct, v, change, policy));
    const gap = unexplained(change, v, ct, input);
    if (gap !== null) all.push(gap);
  }

  const active = policy.ignore.filter((i) => !expired(i.expires, now));
  const findings: Finding[] = [];
  const ignored: PolicyResult['ignored'] = [];
  for (const raw of all) {
    const f = downgrade(raw, policy);
    // Only vulnerabilities can be ignored; malicious findings have source `trust`.
    const ids = f.source === 'vulnerability' ? (f.advisoryIds ?? []) : [];
    const hit = active.find((i) => ids.some((id) => id.toLowerCase() === i.id.toLowerCase()));
    if (hit) ignored.push({ finding: f, reason: hit.reason, expires: hit.expires });
    else findings.push(f);
  }
  for (const i of policy.ignore) {
    if (expired(i.expires, now))
      findings.push({
        change: null,
        source: 'infra',
        rule: 'ignore-expired',
        severity: 'warn',
        reason: `the ignore for ${i.id} expired on ${i.expires} and no longer applies`,
        fix: 'remove it from .github/depgate.yml or renew it',
      });
  }
  ignored.sort((a, b) => order(a.finding, b.finding));
  return result(findings, ignored, null);
}

/** M4-AC6.2 – AC6.4: the label turns blocks into warnings, or the blocks stay. */
export function applyOverride(before: PolicyResult, label: OverrideResult): PolicyResult {
  if (label.status === 'absent') return before;
  if (label.status === 'unverified')
    return result(
      [
        ...before.findings,
        {
          change: null,
          source: 'infra',
          rule: 'override-unverified',
          severity: 'warn',
          reason: `could not check the depgate:accept-risk label (${label.cause}); blocks stay in place`,
        },
      ],
      before.ignored,
      null,
    );
  return result(
    before.findings.map((f) =>
      f.severity === 'block' ? { ...f, severity: 'warn', downgraded: 'accept-risk' } : f,
    ),
    before.ignored,
    { actor: label.actor, at: label.at },
  );
}
