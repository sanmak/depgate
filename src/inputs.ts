import * as core from '@actions/core';
import type { Mode } from './types.js';

export interface Inputs {
  mode: Mode;
  failClosed: boolean;
}

export class InputError extends Error {
  override name = 'InputError';
}

export function readInputs(): Inputs {
  const rawMode = core.getInput('mode').trim().toLowerCase() || 'warn';
  if (rawMode !== 'warn' && rawMode !== 'enforce') {
    throw new InputError(`Input "mode" must be "warn" or "enforce", got "${rawMode}".`);
  }

  const rawFailClosed = core.getInput('fail-closed').trim().toLowerCase() || 'false';
  if (rawFailClosed !== 'true' && rawFailClosed !== 'false') {
    throw new InputError(`Input "fail-closed" must be "true" or "false", got "${rawFailClosed}".`);
  }

  return { mode: rawMode, failClosed: rawFailClosed === 'true' };
}
