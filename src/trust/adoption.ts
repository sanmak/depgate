// `low-adoption` (SPEC §5; M3-AC5.10, AC5.14): an added npm package with fewer than
// `lowAdoptionWeekly` weekly downloads. Allow-listed scopes skip it.

import type { TrustCheck } from '../types.js';
import { allowScoped, notApplicable, packageGate, unknown, type RuleInput } from './rule.js';

export function lowAdoption(input: RuleInput): TrustCheck {
  const rule = 'low-adoption';
  const { change } = input;
  if (change.pkg.ecosystem !== 'npm' || change.kind !== 'added') return notApplicable(rule);
  if (allowScoped(input.change, input.opts))
    return { rule, status: 'skipped', reason: 'allow-scope' };
  const pkg = packageGate(input, rule);
  if ('rule' in pkg) return pkg;
  if (pkg.weeklyDownloads === null) return unknown(rule, pkg.downloadsCause ?? 'internal');
  if (pkg.weeklyDownloads >= input.opts.lowAdoptionWeekly) return { rule, status: 'passed' };
  return { rule, status: 'flagged', evidence: { rule, weeklyDownloads: pkg.weeklyDownloads } };
}
