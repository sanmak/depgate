// `malicious` (SPEC §5; M3-AC5.2): reuses the M2 report's MAL- advisory groups. No
// request of its own. Runs for every origin, because M2 queries OSV for all of them.

import type { TrustCheck } from '../types.js';
import { unknown, type RuleInput } from './rule.js';

export function malicious(input: RuleInput): TrustCheck {
  const rule = 'malicious';
  const vuln = input.vuln;
  if (vuln === undefined) return unknown(rule, 'internal');
  const ids = vuln.advisories.filter((g) => g.malicious).map((g) => g.primaryId);
  if (ids.length > 0) return { rule, status: 'flagged', evidence: { rule, advisoryIds: ids } };
  if (vuln.status === 'unknown') return unknown(rule, 'osv-unknown');
  return { rule, status: 'passed' };
}
