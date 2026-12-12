// Lockfile parsers by family, and the in-process parse function the worker runs.
// Only the worker bundle (and tests) import this module; the main bundle never
// parses lockfile text on its own thread.

import type { LockfileFamily, LockfileParser, ParseInput, ParsedLockfile } from '../types.js';
import type { ParseFn } from './index.js';
import { runParser } from './collector.js';
import { ParseBudget, type Clock } from './limits.js';
import { npmParser } from './npm.js';
import { pipParser } from './pip.js';
import { pnpmParser } from './pnpm.js';
import { poetryParser } from './poetry.js';
import { uvParser } from './uv.js';
import { yarnParser } from './yarn.js';

export const PARSERS: Partial<Record<LockfileFamily, LockfileParser>> = {
  'npm-lock': npmParser,
  'pnpm-lock': pnpmParser,
  'yarn-lock': yarnParser,
  requirements: pipParser,
  'poetry-lock': poetryParser,
  'uv-lock': uvParser,
};

/** Families with a parser in this build. */
export const PARSED_FAMILIES = new Set(Object.keys(PARSERS) as LockfileFamily[]);

export interface ParseRequest {
  family: LockfileFamily;
  input: ParseInput;
  budgetMs: number;
}

export function parseRequest(request: ParseRequest, clock: Clock = Date.now): ParsedLockfile {
  const parser = PARSERS[request.family];
  if (!parser) {
    return {
      format: null,
      packages: [],
      diagnostics: [
        {
          lockfile: request.input.path,
          side: 'head',
          code: 'unsupported-version',
          impact: 'unverified',
          message: 'no parser for this lockfile type in this build',
        },
      ],
    };
  }
  return runParser(parser, request.input, new ParseBudget(request.budgetMs, clock));
}

/** Same-thread parse (tests, and the worker itself). Not used by the action's main thread. */
export function inProcessParse(clock: Clock = Date.now): ParseFn {
  return async (family, input, budgetMs) => parseRequest({ family, input, budgetMs }, clock);
}
