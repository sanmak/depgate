// Reads the pull request's base and head SHAs from the event payload.
// No git, no network, no @actions/github: just a size-capped JSON read.

import { readFileSync, statSync } from 'node:fs';
import { MAX_EVENT_BYTES } from './lockfiles/limits.js';
import { getRecord, getString, own } from './lockfiles/guards.js';
import { parseJsonSafe } from './lockfiles/safe-json.js';

/** Two path segments, neither `.` nor `..`: the value becomes part of an API path (M4 D11). */
const REPOSITORY = /^[A-Za-z0-9_.-]{1,100}\/(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export type PullRequestContext =
  | {
      kind: 'pr';
      baseSha: string;
      headSha: string;
      /** `owner/repo` of the base repository, or null when missing or malformed. */
      repository: string | null;
      number: number | null;
    }
  /** Not a pull request (or the refused pull_request_target): nothing to check. */
  | { kind: 'skip'; reason: string }
  /** A pull request whose payload cannot be used: "could not verify" (M4-AC4.9). */
  | { kind: 'unreadable'; reason: string };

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
  if (!path) return { kind: 'unreadable', reason: 'GITHUB_EVENT_PATH is not set.' };

  let payload: unknown;
  try {
    if (files.size(path) > MAX_EVENT_BYTES)
      return { kind: 'unreadable', reason: 'event payload is too large.' };
    payload = parseJsonSafe(files.read(path));
  } catch {
    return { kind: 'unreadable', reason: 'event payload could not be read.' };
  }

  const pr = getRecord(payload, 'pull_request');
  const baseSha = getString(getRecord(pr, 'base'), 'sha') ?? '';
  const headSha = getString(getRecord(pr, 'head'), 'sha') ?? '';
  if (!SHA.test(baseSha) || !SHA.test(headSha)) {
    return { kind: 'unreadable', reason: 'event payload has no valid base/head commit SHA.' };
  }
  const repository = env.GITHUB_REPOSITORY ?? '';
  const number = own(pr, 'number');
  return {
    kind: 'pr',
    baseSha,
    headSha,
    repository: REPOSITORY.test(repository) && !/^\.{1,2}\//.test(repository) ? repository : null,
    number:
      typeof number === 'number' && Number.isSafeInteger(number) && number > 0 ? number : null,
  };
}
