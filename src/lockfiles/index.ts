// Orchestrates M1: changed lockfiles → base/head reads via git → parse → diff.
// Never throws for problems with lockfiles or git; everything becomes a diagnostic.

import { GitError, type Git } from '../git.js';
import type {
  DependencyChange,
  Diagnostic,
  EcosystemId,
  LockfileDiffResult,
  LockfileFamily,
  LockfileSummary,
  ParseInput,
  ParsedLockfile,
} from '../types.js';
import { diagnostic } from './diagnostics.js';
import { manifestPathFor, selectLockfiles, type SelectedLockfile } from './detect.js';
import { diffLockfile } from './diff.js';
import {
  AggregateBudget,
  MAX_LOCKFILE_BYTES,
  MAX_MANIFEST_BYTES,
  PARSE_BUDGET_MS,
  type Clock,
} from './limits.js';

/** Families with a parser in this build (kept in sync with registry.ts by a test). */
export const PARSED_FAMILIES: ReadonlySet<LockfileFamily> = new Set([
  'npm-lock',
  'pnpm-lock',
  'yarn-lock',
  'requirements',
  'poetry-lock',
  'uv-lock',
]);

/** Parses one lockfile side. Production: worker thread (worker-host.ts). Tests: in-process. */
export type ParseFn = (
  family: LockfileFamily,
  input: ParseInput,
  budgetMs: number,
) => Promise<ParsedLockfile>;

const ECOSYSTEM: Record<LockfileFamily, EcosystemId> = {
  'npm-lock': 'npm',
  'pnpm-lock': 'npm',
  'yarn-lock': 'npm',
  requirements: 'PyPI',
  'poetry-lock': 'PyPI',
  'uv-lock': 'PyPI',
};

export interface CollectOptions {
  parse: ParseFn;
  clock?: Clock;
}

type Side = 'base' | 'head';
type SideResult =
  { kind: 'parsed'; parsed: ParsedLockfile } | { kind: 'failed'; diagnostics: Diagnostic[] };

class BudgetExhausted extends Error {}

function gitMessage(error: unknown): string {
  if (error instanceof GitError) return `${error.message} — ${error.hint}`;
  return error instanceof Error ? error.message : String(error);
}

function withSide(diags: Diagnostic[], side: Side): Diagnostic[] {
  return diags.map((d) => ({ ...d, side }));
}

export async function collectChanges(
  git: Git,
  pr: { baseSha: string; headSha: string },
  options: CollectOptions,
): Promise<LockfileDiffResult> {
  const clock = options.clock ?? Date.now;
  const result: LockfileDiffResult = { lockfiles: [], changes: [], diagnostics: [] };

  let mergeBase: string;
  let selected: SelectedLockfile[];
  try {
    mergeBase = await git.mergeBase(pr.baseSha, pr.headSha);
    const selection = selectLockfiles(await git.diffRaw(mergeBase, pr.headSha));
    selected = selection.selected;
    result.diagnostics.push(...selection.diagnostics);
  } catch (error) {
    result.diagnostics.push({
      ...diagnostic('', 'git-error', 'unverified', gitMessage(error)),
      side: 'both',
    });
    return result;
  }

  const aggregate = new AggregateBudget(undefined, undefined, clock);

  async function readSide(
    sha: string,
    path: string,
    family: LockfileFamily,
    side: Side,
  ): Promise<SideResult> {
    const fail = (code: Diagnostic['code'], message: string): SideResult => ({
      kind: 'failed',
      diagnostics: [{ ...diagnostic(path, code, 'unverified', message), side }],
    });
    try {
      const size = await git.blobSize(sha, path);
      if (size === null) return fail('git-error', 'lockfile not found at this commit');
      if (size > MAX_LOCKFILE_BYTES)
        return fail('too-large', `lockfile is ${size} bytes (limit 50 MiB); not read`);
      if (!aggregate.reserveBytes(size)) throw new BudgetExhausted();
      const content = await git.show(sha, path);

      let manifest: string | undefined;
      let manifestProblem: string | undefined;
      const manifestPath = manifestPathFor(path, family);
      if (manifestPath) {
        const mSize = await git.blobSize(sha, manifestPath);
        if (mSize === null) manifestProblem = `${manifestPath} not found`;
        else if (mSize > MAX_MANIFEST_BYTES)
          manifestProblem = `${manifestPath} is larger than 5 MiB`;
        else if (!aggregate.reserveBytes(mSize)) throw new BudgetExhausted();
        else manifest = await git.show(sha, manifestPath);
      }

      const budgetMs = Math.min(PARSE_BUDGET_MS, aggregate.remainingMs());
      const parsed = await options.parse(
        family,
        { path, content, manifest, manifestProblem },
        budgetMs,
      );
      return {
        kind: 'parsed',
        parsed: { ...parsed, diagnostics: withSide(parsed.diagnostics, side) },
      };
    } catch (error) {
      if (error instanceof BudgetExhausted) throw error;
      return fail(error instanceof GitError ? 'git-error' : 'malformed', gitMessage(error));
    }
  }

  for (let i = 0; i < selected.length; i++) {
    const lockfile = selected[i] as SelectedLockfile;
    const summary: LockfileSummary = { path: lockfile.path, format: null, status: lockfile.status };
    result.lockfiles.push(summary);
    if (lockfile.status === 'deleted') continue;

    if (!PARSED_FAMILIES.has(lockfile.family)) {
      result.diagnostics.push(
        diagnostic(
          lockfile.path,
          'unsupported-version',
          'unverified',
          'no parser for this lockfile type in this build; not checked',
        ),
      );
      continue;
    }

    try {
      if (aggregate.exhausted()) throw new BudgetExhausted();
      const head = await readSide(pr.headSha, lockfile.path, lockfile.family, 'head');
      if (head.kind === 'failed' || head.parsed.format === null) {
        result.diagnostics.push(
          ...(head.kind === 'failed' ? head.diagnostics : head.parsed.diagnostics),
        );
        continue;
      }
      summary.format = head.parsed.format;

      let base: Parameters<typeof diffLockfile>[2] = [];
      if (lockfile.basePath !== null) {
        const baseSide = await readSide(mergeBase, lockfile.basePath, lockfile.family, 'base');
        if (baseSide.kind === 'failed' || baseSide.parsed.format === null) {
          base = 'unavailable';
          const diags =
            baseSide.kind === 'failed' ? baseSide.diagnostics : baseSide.parsed.diagnostics;
          result.diagnostics.push(
            // Base problems never hide head packages (all reported as added), so they
            // only reduce precision: degraded, not unverified (evaluation finding).
            ...diags.map((d) => ({ ...d, lockfile: lockfile.path, impact: 'degraded' as const })),
            {
              ...diagnostic(
                lockfile.path,
                'baseline-unavailable',
                'degraded',
                'base version could not be read; every package in this lockfile is reported as added',
              ),
              side: 'base',
            },
          );
        } else {
          base = baseSide.parsed.packages;
        }
      }

      for (const d of head.parsed.diagnostics) result.diagnostics.push(d);
      const changes: DependencyChange[] = diffLockfile(
        lockfile.path,
        ECOSYSTEM[lockfile.family],
        base,
        head.parsed.packages,
      );
      for (const c of changes) result.changes.push(c);
    } catch (error) {
      if (!(error instanceof BudgetExhausted)) throw error;
      result.lockfiles.pop();
      const remaining = selected.length - i;
      result.diagnostics.push(
        diagnostic(
          '',
          'budget-exhausted',
          'unverified',
          `${remaining} lockfile(s) not checked: total read or parse budget used up (200 MiB / 30 s), first: ${lockfile.path}`,
        ),
      );
      break;
    }
  }
  return result;
}
