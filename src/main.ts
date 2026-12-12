import * as core from '@actions/core';
import { InputError, readInputs } from './inputs.js';
import type { RunResult } from './types.js';

/**
 * Orchestration only. M0: validates inputs and reports an empty, passing result.
 * Later milestones plug in: lockfile diff (M1) → data sources (M2) →
 * trust checks (M3) → policy (M4) → reporting (M5).
 */
export async function run(): Promise<RunResult> {
  try {
    const inputs = readInputs();
    core.info(`depgate running in "${inputs.mode}" mode (fail-closed: ${inputs.failClosed}).`);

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
