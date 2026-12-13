import * as core from '@actions/core';
import type { Mode } from './types.js';

/** undefined = not set by the workflow, so `.github/depgate.yml` or the default applies. */
export interface Inputs {
  mode: Mode | undefined;
  failClosed: boolean | undefined;
  /** Sent only to api.github.com; never logged. '' when absent. */
  githubToken: string;
}

export class InputError extends Error {
  override name = 'InputError';
}

export function readInputs(): Inputs {
  const mode = core.getInput('mode').trim().toLowerCase();
  if (mode !== '' && mode !== 'warn' && mode !== 'enforce') {
    throw new InputError(`Input "mode" must be "warn" or "enforce", got "${mode}".`);
  }

  const failClosed = core.getInput('fail-closed').trim().toLowerCase();
  if (failClosed !== '' && failClosed !== 'true' && failClosed !== 'false') {
    throw new InputError(`Input "fail-closed" must be "true" or "false", got "${failClosed}".`);
  }

  return {
    mode: mode === '' ? undefined : mode,
    failClosed: failClosed === '' ? undefined : failClosed === 'true',
    githubToken: core.getInput('github-token').trim(),
  };
}
