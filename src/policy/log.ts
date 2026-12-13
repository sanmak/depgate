// Logs the decision (M4-AC7.3). Every line starts with `depgate: `; every string from
// the PR, a registry, the config or the GitHub API goes through sanitizeForLog.

import { sanitizeForLog as s } from '../report/sanitize.js';
import type { Finding, Policy, PolicyResult } from '../types.js';

const MAX_LINES = 500;
const DOWNGRADES: Record<NonNullable<Finding['downgraded']>, string> = {
  'dev-dependency': 'development dependency',
  'baseline-unavailable': 'base lockfile unreadable',
  'accept-risk': 'risk accepted',
};

export function count(result: PolicyResult): { blocked: number; warned: number } {
  const blocked = result.findings.filter((f) => f.severity === 'block').length;
  return { blocked, warned: result.findings.length - blocked };
}

function describe(f: Finding): string {
  const c = f.change;
  const what = c === null ? '' : ` ${s(c.pkg.name)}@${s(c.pkg.version)} in ${s(c.lockfile)}`;
  const fix = f.fix === undefined ? '' : `; fix: ${s(f.fix)}`;
  const why = f.downgraded === undefined ? '' : ` [warning only: ${DOWNGRADES[f.downgraded]}]`;
  return `${f.severity} ${s(f.rule)}${what}: ${s(f.reason)}${fix}${why}`;
}

export function logDecision(
  result: PolicyResult,
  policy: Policy,
  logLine: (text: string) => void,
  group: { start: (name: string) => void; end: () => void },
): void {
  const { blocked, warned } = count(result);
  const total = `decision: ${result.decision} (${String(blocked)} blocking, ${String(warned)} warning(s), ${String(result.ignored.length)} ignored)`;
  if (result.findings.length === 0 && result.ignored.length === 0) {
    logLine(total);
    return;
  }
  group.start('depgate: decision');
  logLine(
    `${total}; mode ${policy.mode}, fail-closed ${String(policy.failClosed)}, policy from ${policy.source === 'base' ? '.github/depgate.yml on the base branch' : 'defaults and inputs'}`,
  );
  if (result.override !== null)
    logLine(
      `risk accepted with the depgate:accept-risk label by ${s(result.override.actor)} at ${s(result.override.at)}`,
    );
  for (const f of result.findings.slice(0, MAX_LINES)) logLine(describe(f));
  if (result.findings.length > MAX_LINES)
    logLine(`… ${String(result.findings.length - MAX_LINES)} more finding(s) not shown`);
  for (const i of result.ignored.slice(0, MAX_LINES))
    logLine(`ignored until ${s(i.expires)} (${s(i.reason)}): ${describe(i.finding)}`);
  if (result.ignored.length > MAX_LINES)
    logLine(`… ${String(result.ignored.length - MAX_LINES)} more ignored finding(s) not shown`);
  group.end();
}
