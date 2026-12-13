// `new-package` (SPEC §5; M3-AC5.4, AC5.6): first published less than
// `newPackageDays` ago. Package-level, so a version-level not-found does not skip it.

import type { TrustCheck } from '../types.js';
import { ageOf, DAY_MS, notApplicable, packageGate, unknown, type RuleInput } from './rule.js';

export function newPackage(input: RuleInput): TrustCheck {
  const rule = 'new-package';
  if (input.change.kind !== 'added') return notApplicable(rule);
  const pkg = packageGate(input, rule);
  if ('rule' in pkg) return pkg;
  if (pkg.firstPublished === null) return unknown(rule, pkg.firstPublishedCause ?? 'internal');
  const age = ageOf(pkg.firstPublished, input.now);
  if (!age.ok) return unknown(rule, age.cause);
  if (age.ageMs >= input.opts.newPackageDays * DAY_MS) return { rule, status: 'passed' };
  return {
    rule,
    status: 'flagged',
    evidence: { rule, firstPublished: pkg.firstPublished, ageDays: Math.floor(age.ageMs / DAY_MS) },
  };
}
