// `deprecated` (SPEC §5; M3-AC5.11): the resolved npm version has a non-empty
// `deprecated` message. The message is kept raw for M5 and never logged.

import type { TrustCheck } from '../types.js';
import { notApplicable, unknown, versionGate, type RuleInput } from './rule.js';

export function deprecated(input: RuleInput): TrustCheck {
  const rule = 'deprecated';
  if (input.change.pkg.ecosystem !== 'npm') return notApplicable(rule);
  const facts = versionGate(input, rule, input.change.pkg.version);
  if ('rule' in facts) return facts;
  if (facts.deprecated === null) return unknown(rule, 'schema');
  if (facts.deprecated === undefined || facts.deprecated === '') return { rule, status: 'passed' };
  return { rule, status: 'flagged', evidence: { rule, message: facts.deprecated } };
}
