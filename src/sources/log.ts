// Logs the vulnerability report (M2-AC6.4). Every line starts with the fixed
// prefix `depgate: `; every PR- or source-derived string goes through
// sanitizeForLog; advisory summary/details text is never logged.

import { sanitizeForLog as s } from '../report/sanitize.js';
import type {
  AdvisoryGroup,
  ChangeVulnerabilities,
  SourceDiagnostic,
  VulnerabilityReport,
} from '../types.js';

const MAX_LINES = 500;

function describeGroup(c: ChangeVulnerabilities, g: AdvisoryGroup): string {
  const parts: string[] = [];
  if (g.malicious) parts.push('MALICIOUS');
  if (!g.details) parts.push('details unavailable');
  parts.push(
    g.cvss
      ? `CVSS ${String(g.cvss.score)} (v${g.cvss.version})`
      : `CVSS n/a${g.severityLabel ? ` (${g.severityLabel})` : ''}`,
  );
  parts.push(g.kev.status === 'listed' ? `KEV listed (${s(g.kev.cve)})` : `KEV ${g.kev.status}`);
  parts.push(
    g.epss.status === 'scored' ? `EPSS ${g.epss.score.toFixed(3)}` : `EPSS ${g.epss.status}`,
  );
  parts.push(g.fixed ? `fix ${s(g.fixed)}` : 'no fix known');
  return `${s(g.primaryId)} ${s(c.change.pkg.name)}@${s(c.change.pkg.version)} in ${s(c.change.lockfile)}: ${parts.join(', ')}`;
}

function describeDiagnostic(d: SourceDiagnostic): string {
  return `${d.code} (${d.source}, ${d.impact}, ${s(d.cause)}): ${s(d.message)}`;
}

export function logVulnerabilities(
  report: VulnerabilityReport,
  logLine: (text: string) => void,
  group: { start: (name: string) => void; end: () => void },
): void {
  if (report.changes.length === 0) return;
  const groups = report.changes.flatMap((c) => c.advisories);
  const unknown = report.changes.filter((c) => c.status === 'unknown').length;
  group.start('depgate: vulnerability data');
  logLine(
    `${String(report.changes.length - unknown)} package(s) checked, ${String(unknown)} unknown, ${String(groups.length)} advisory group(s), ${String(groups.filter((g) => g.malicious).length)} malicious, ${String(groups.filter((g) => g.kev.status === 'listed').length)} KEV-listed, ${String(report.diagnostics.length)} diagnostic(s)`,
  );
  const lines: string[] = [];
  for (const c of report.changes) {
    for (const g of c.advisories) lines.push(describeGroup(c, g));
    if (c.advisories.length > 0 && c.fixAll !== null) {
      lines.push(
        `${s(c.change.pkg.name)}@${s(c.change.pkg.version)} in ${s(c.change.lockfile)}: every known advisory fixed in ${s(c.fixAll)}`,
      );
    }
  }
  for (const line of lines.slice(0, MAX_LINES)) logLine(line);
  if (lines.length > MAX_LINES)
    logLine(`… ${String(lines.length - MAX_LINES)} more advisory line(s) not shown`);
  for (const d of report.diagnostics) logLine(describeDiagnostic(d));
  group.end();
}
