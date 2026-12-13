// Logs the trust report (M3-AC7.4). Every line starts with `depgate: `; names,
// versions, lockfiles and popular names go through sanitizeForLog; script commands
// and deprecation messages (registry text) are never logged.

import { sanitizeForLog as s } from '../report/sanitize.js';
import { TRUST_RULES, type PopularMatch, type TrustEvidence, type TrustReport } from '../types.js';

const MAX_LINES = 500;

const like = (m: PopularMatch) => `${s(m.name)} (distance ${String(m.distance)})`;

export function describeEvidence(e: TrustEvidence): string {
  switch (e.rule) {
    case 'not-found':
      return `${e.level}, ${e.suggestions.length > 0 ? `did you mean ${e.suggestions.map((m) => s(m.name)).join(', ')}` : 'no suggestion'}`;
    case 'malicious':
      return e.advisoryIds.map(s).join(', ');
    case 'typosquat':
      return `like ${e.targets.map(like).join(', ')}; ${e.candidateDownloads === null ? 'downloads unknown' : `${String(e.candidateDownloads)} weekly downloads`}`;
    case 'new-package':
      return `first published ${s(e.firstPublished)}, ${String(e.ageDays)} days ago`;
    case 'fresh-version':
      return `published ${s(e.published)}, ${String(e.ageHours)} hours ago`;
    case 'provenance-regression':
      return `${s(e.previousVersion)} had provenance`;
    case 'install-scripts':
      return `${Object.keys(e.scripts).map(s).join(', ')}; ${e.introduced === null ? 'previous unknown' : e.introduced ? 'newly added' : 'already present'}`;
    case 'low-adoption':
      return `${String(e.weeklyDownloads)} weekly downloads`;
    case 'deprecated':
      return 'deprecated';
  }
}

export function logTrust(
  report: TrustReport,
  logLine: (text: string) => void,
  group: { start: (name: string) => void; end: () => void },
): void {
  if (report.changes.length === 0) return;
  const flagged = new Map<string, number>();
  let unknown = 0;
  let notLookedUp = 0;
  const lines: string[] = [];
  for (const ct of report.changes) {
    if (ct.registry.status === 'not-looked-up') notLookedUp += 1;
    for (const ch of ct.checks) {
      if (ch.status === 'unknown') unknown += 1;
      if (ch.status !== 'flagged') continue;
      flagged.set(ch.rule, (flagged.get(ch.rule) ?? 0) + 1);
      const c = ct.change;
      lines.push(
        `${ch.rule} ${s(c.pkg.name)}@${s(c.pkg.version)} in ${s(c.lockfile)}: ${describeEvidence(ch.evidence)}`,
      );
    }
  }
  group.start('depgate: trust checks');
  const perRule = TRUST_RULES.filter((r) => flagged.has(r))
    .map((r) => `${r} ${String(flagged.get(r))}`)
    .join(', ');
  logLine(
    `${String(report.changes.length)} package(s), flagged: ${perRule === '' ? 'none' : perRule}; ${String(unknown)} unknown check(s), ${String(notLookedUp)} not looked up, ${String(report.diagnostics.length)} diagnostic(s)`,
  );
  for (const line of lines.slice(0, MAX_LINES)) logLine(line);
  if (lines.length > MAX_LINES)
    logLine(`… ${String(lines.length - MAX_LINES)} more trust finding(s) not shown`);
  for (const d of report.diagnostics)
    logLine(`${d.code} (${d.source}, ${d.impact}, ${s(d.cause)}): ${s(d.message)}`);
  group.end();
}
