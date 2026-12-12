import * as core from '@actions/core';
import { readPullRequest } from './context.js';
import { createGit } from './git.js';
import { InputError, readInputs } from './inputs.js';
import { collectChanges, type ParseFn } from './lockfiles/index.js';
import { createWorkerParser, type WorkerParser } from './lockfiles/worker-host.js';
import { sanitizeForLog } from './report/sanitize.js';
import type { DependencyChange, Diagnostic, LockfileDiffResult, RunResult } from './types.js';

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
 * Orchestration only. M1: lockfile diff. Later milestones plug in:
 * data sources (M2) → trust checks (M3) → policy (M4) → reporting (M5).
 */
export interface RunDeps {
  /** Lockfile parsing. Default: a worker thread with a hard time limit (dist/parse-worker.js). */
  parse?: ParseFn;
}

export async function run(
  env: Record<string, string | undefined> = process.env,
  deps: RunDeps = {},
): Promise<RunResult> {
  try {
    const inputs = readInputs();
    logLine(`running in "${inputs.mode}" mode (fail-closed: ${inputs.failClosed}).`);

    const pr = readPullRequest(env);
    if (pr.kind === 'skip') {
      logLine(pr.reason);
    } else {
      const git = createGit(env.GITHUB_WORKSPACE ?? process.cwd());
      let worker: WorkerParser | null = null;
      let parse = deps.parse;
      if (!parse) {
        const w = createWorkerParser();
        worker = w;
        parse = (family, input, ms) => w.parse(family, input, ms);
      }
      try {
        logDiff(await collectChanges(git, pr, { parse }));
      } finally {
        await worker?.close();
      }
    }

    // M1 never blocks or warns: decisions arrive with M2–M4 (AC6.4).
    const result: RunResult = { decision: 'allow', findings: [] };
    core.setOutput('decision', result.decision);
    core.setOutput('blocked-count', 0);
    core.setOutput('warned-count', 0);

    await core.summary
      .addHeading('depgate', 3)
      .addRaw('✅ No new dependency risk found.', true)
      .write();

    return result;
  } catch (error) {
    const message =
      error instanceof InputError
        ? error.message
        : `Unexpected error: ${error instanceof Error ? error.message : String(error)}`;
    core.setFailed(message);
    return { decision: 'allow', findings: [] };
  }
}
