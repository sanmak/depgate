import * as core from '@actions/core';
import { readPullRequest } from './context.js';
import { createGit, type Git } from './git.js';
import { InputError, readInputs } from './inputs.js';
import { collectChanges, type ParseFn } from './lockfiles/index.js';
import { createWorkerParser, type WorkerParser } from './lockfiles/worker-host.js';
import { sanitizeForLog } from './report/sanitize.js';
import { ConfigError, loadPolicy, resolvePolicy } from './policy/config.js';
import { applyOverride, decide } from './policy/decide.js';
import { count, logDecision } from './policy/log.js';
import { readOverride, type OverrideResult, type OverrideTarget } from './policy/overrides.js';
import { logVulnerabilities } from './sources/log.js';
import { lookupVulnerabilities } from './sources/lookup.js';
import type { RegistryFacts } from './sources/registry/facts.js';
import { BUNDLED_POPULAR } from './trust/bundled.js';
import { evaluateTrust, fetchRegistryFacts } from './trust/index.js';
import { logTrust } from './trust/log.js';
import type {
  DependencyChange,
  Diagnostic,
  LockfileDiffResult,
  Policy,
  PolicyResult,
  TrustOptions,
  TrustReport,
  VulnerabilityReport,
} from './types.js';

/** Every log line starts with fixed, non-PR text (AC6.3). */
function logLine(text: string): void {
  core.info(`depgate: ${text}`);
}

const s = sanitizeForLog;

/** Keeps the job log readable; the full list goes to the summary/comment in M5. */
const MAX_LOGGED_CHANGES = 500;

function describeChange(c: DependencyChange): string {
  const was = c.previousVersion === undefined ? '' : ` (was ${s(c.previousVersion)})`;
  const flags = [c.direct ? 'direct' : 'transitive', c.scope, c.origin];
  if (c.registry) flags.push(`registry ${s(c.registry)}`);
  if (c.baselineUnavailable) flags.push('base unreadable');
  if (c.previousSource) {
    const prev = c.previousSource;
    flags.push(`source changed from ${prev.origin}${prev.registry ? ` ${s(prev.registry)}` : ''}`);
  }
  return `${c.kind} ${s(c.pkg.name)}@${s(c.pkg.version)}${was} [${flags.join(', ')}] in ${s(c.lockfile)}`;
}

function describeDiagnostic(d: Diagnostic): string {
  const where = d.lockfile === '' ? '' : ` ${s(d.lockfile)}:`;
  return `${d.code} (${d.side}, ${d.impact})${where} ${s(d.message)}`;
}

function logDiff(diff: LockfileDiffResult): void {
  if (diff.lockfiles.length === 0 && diff.diagnostics.length === 0) {
    logLine('no supported lockfile changed.');
    return;
  }
  const added = diff.changes.filter((c) => c.kind === 'added').length;
  core.startGroup('depgate: lockfile changes');
  logLine(
    `${diff.lockfiles.length} lockfile(s), ${added} added, ${diff.changes.length - added} changed, ${diff.diagnostics.length} diagnostic(s)`,
  );
  for (const change of diff.changes.slice(0, MAX_LOGGED_CHANGES)) logLine(describeChange(change));
  if (diff.changes.length > MAX_LOGGED_CHANGES) {
    logLine(`… ${diff.changes.length - MAX_LOGGED_CHANGES} more change(s) not shown`);
  }
  for (const d of diff.diagnostics) logLine(describeDiagnostic(d));
  core.endGroup();
}

/**
 * Orchestration only. M1: lockfile diff; M2: vulnerability data; M3: trust checks;
 * M4: policy. Reporting (M5) plugs in after the decision.
 */
export interface RunDeps {
  /** Lockfile parsing. Default: a worker thread with a hard time limit (dist/parse-worker.js). */
  parse?: ParseFn;
  /** Vulnerability data (M2). Default: OSV, KEV and EPSS through the hardened client. */
  lookup?: (changes: readonly DependencyChange[]) => Promise<VulnerabilityReport>;
  /** Registry data (M3). Default: npm and PyPI through the hardened client. */
  registry?: (
    changes: readonly DependencyChange[],
    options: TrustOptions,
  ) => Promise<RegistryFacts>;
  /** Raw popular lists (M3). Default: the bundled data/popular-*.json. */
  popular?: { npm: unknown; pypi: unknown };
  /** The accept-risk label (M4). Default: the GitHub API. Called only when something blocks. */
  override?: (target: OverrideTarget) => Promise<OverrideResult>;
  now?: () => number;
}

const group = {
  start: (name: string) => core.startGroup(name),
  end: () => core.endGroup(),
};

const NO_VULNS: VulnerabilityReport = {
  changes: [],
  diagnostics: [],
  kevCatalogVersion: null,
  epssDate: null,
};
const NO_TRUST: TrustReport = { changes: [], diagnostics: [], popular: { npm: null, pypi: null } };

/** Fixed text and counts only; the full report is M5 (M4-AC7.4). */
function summaryText(result: PolicyResult, checked: boolean): string {
  const { blocked, warned } = count(result);
  if (!checked) return 'Not a pull request: nothing to check.';
  if (blocked + warned === 0) return '✅ No new dependency risk found.';
  const icon = blocked > 0 ? '🛑' : '⚠️';
  return `${icon} ${String(blocked)} blocking, ${String(warned)} warning(s). See the job log for details.`;
}

/** M1 to M3: the lockfile diff, then vulnerability and trust data for its changes. */
async function gather(
  git: Git,
  pr: { baseSha: string; headSha: string },
  policy: Policy,
  deps: RunDeps,
): Promise<{ diff: LockfileDiffResult; vulns: VulnerabilityReport; trust: TrustReport }> {
  let worker: WorkerParser | null = null;
  let parse = deps.parse;
  if (!parse) {
    const w = createWorkerParser();
    worker = w;
    parse = (family, input, ms) => w.parse(family, input, ms);
  }
  try {
    const diff = await collectChanges(git, pr, { parse });
    logDiff(diff);
    // M3-AC7.3: M2 and the registry lookups run concurrently; both never reject.
    const [vulns, facts] = await Promise.all([
      (deps.lookup ?? lookupVulnerabilities)(diff.changes),
      (deps.registry ?? fetchRegistryFacts)(diff.changes, policy.trust),
    ]);
    logVulnerabilities(vulns, logLine, group);
    const trust = evaluateTrust(
      diff.changes,
      vulns,
      facts,
      { popular: deps.popular ?? BUNDLED_POPULAR, ...(deps.now ? { now: deps.now } : {}) },
      policy.trust,
    );
    logTrust(trust, logLine, group);
    return { diff, vulns, trust };
  } finally {
    await worker?.close();
  }
}

export async function run(
  env: Record<string, string | undefined> = process.env,
  deps: RunDeps = {},
): Promise<PolicyResult | null> {
  try {
    const inputs = readInputs();
    const pr = readPullRequest(env);
    const now = deps.now ?? Date.now;
    const logMode = (p: Policy) =>
      logLine(`running in "${p.mode}" mode (fail-closed: ${String(p.failClosed)}).`);

    let policy = resolvePolicy(inputs, null);
    let result: PolicyResult;
    if (pr.kind === 'pr') {
      const git = createGit(env.GITHUB_WORKSPACE ?? process.cwd());
      // Before any network request (M4-AC1.10); an unreadable config fails the run.
      const loaded = await loadPolicy(git, pr, inputs);
      policy = loaded.policy;
      logMode(policy);
      if (loaded.changedInPr)
        logLine('this PR changes .github/depgate.yml; the version on the base branch applies.');
      const facts = await gather(git, pr, policy, deps);
      result = decide({ ...facts, policy, prConfigError: loaded.prConfigError, now: now() });
      if (result.decision === 'block') {
        const label = await (deps.override ?? readOverride)({
          repository: pr.repository,
          number: pr.number,
          token: inputs.githubToken,
          apiUrl: env.GITHUB_API_URL,
        });
        result = applyOverride(result, label);
      }
      logDecision(result, policy, logLine, group);
    } else {
      logMode(policy);
      logLine(pr.reason);
      result = decide({
        diff: { changes: [], diagnostics: [] },
        vulns: NO_VULNS,
        trust: NO_TRUST,
        policy,
        prConfigError: null,
        unreadable: pr.kind === 'unreadable' ? pr.reason : null,
        now: now(),
      });
      if (pr.kind === 'unreadable') logDecision(result, policy, logLine, group);
    }

    const { blocked, warned } = count(result);
    core.setOutput('decision', result.decision);
    core.setOutput('blocked-count', blocked);
    core.setOutput('warned-count', warned);
    await core.summary
      .addHeading('depgate', 3)
      .addRaw(summaryText(result, pr.kind !== 'skip'), true)
      .write();
    if (policy.mode === 'enforce' && result.decision === 'block')
      core.setFailed(`depgate: ${String(blocked)} blocking finding(s). See the log for details.`);
    return result;
  } catch (error) {
    const message =
      error instanceof InputError || error instanceof ConfigError
        ? error.message
        : `Unexpected error: ${error instanceof Error ? error.message : String(error)}`;
    // The outputs stay unset: a failed run never reports `allow` (M4-AC4.8).
    core.setFailed(message);
    return null;
  }
}
