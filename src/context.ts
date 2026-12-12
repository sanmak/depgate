// Reads the pull request's base and head SHAs from the event payload.
// No git, no network, no @actions/github: just a size-capped JSON read.

import { readFileSync, statSync } from 'node:fs';
import { MAX_EVENT_BYTES } from './lockfiles/limits.js';
import { getRecord, getString } from './lockfiles/guards.js';
import { parseJsonSafe } from './lockfiles/safe-parse.js';

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export type PullRequestContext =
  { kind: 'pr'; baseSha: string; headSha: string } | { kind: 'skip'; reason: string };

export interface EventFiles {
  size(path: string): number;
  read(path: string): string;
}

const nodeFiles: EventFiles = {
  size: (path) => statSync(path).size,
  read: (path) => readFileSync(path, 'utf8'),
};

export function readPullRequest(
  env: Record<string, string | undefined>,
  files: EventFiles = nodeFiles,
): PullRequestContext {
  const event = env.GITHUB_EVENT_NAME ?? '';
  if (event === 'pull_request_target') {
    return {
      kind: 'skip',
      reason:
        'pull_request_target is not supported: it runs with a write token on untrusted PR content. Use on: pull_request.',
    };
  }
  if (event !== 'pull_request') {
    return {
      kind: 'skip',
      reason: `event "${event || 'unknown'}" is not a pull request; nothing to check.`,
    };
  }

  const path = env.GITHUB_EVENT_PATH;
  if (!path) return { kind: 'skip', reason: 'GITHUB_EVENT_PATH is not set.' };

  let payload: unknown;
  try {
    if (files.size(path) > MAX_EVENT_BYTES)
      return { kind: 'skip', reason: 'event payload is too large.' };
    payload = parseJsonSafe(files.read(path));
  } catch {
    return { kind: 'skip', reason: 'event payload could not be read.' };
  }

  const pr = getRecord(payload, 'pull_request');
  const baseSha = getString(getRecord(pr, 'base'), 'sha') ?? '';
  const headSha = getString(getRecord(pr, 'head'), 'sha') ?? '';
  if (!SHA.test(baseSha) || !SHA.test(headSha)) {
    return { kind: 'skip', reason: 'event payload has no valid base/head commit SHA.' };
  }
  return { kind: 'pr', baseSha, headSha };
}
