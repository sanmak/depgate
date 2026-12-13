// `fresh-version` (SPEC §5; M3-AC5.5, AC5.6): the resolved version was published
// less than `freshVersionDays` ago (release cooldown).

import type { TrustCheck } from '../types.js';
import { ageOf, DAY_MS, HOUR_MS, unknown, versionGate, type RuleInput } from './rule.js';

export function freshVersion(input: RuleInput): TrustCheck {
  const rule = 'fresh-version';
  const facts = versionGate(input, rule, input.change.pkg.version);
  if ('rule' in facts) return facts;
  if (facts.published === null) return unknown(rule, facts.publishedCause ?? 'internal');
  const age = ageOf(facts.published, input.now);
  if (!age.ok) return unknown(rule, age.cause);
  if (age.ageMs >= input.opts.freshVersionDays * DAY_MS) return { rule, status: 'passed' };
  return {
    rule,
    status: 'flagged',
    evidence: { rule, published: facts.published, ageHours: Math.floor(age.ageMs / HOUR_MS) },
  };
}
