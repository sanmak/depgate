// `provenance-regression` (SPEC §5; M3-AC5.7, AC5.8): the previous version had a
// provenance attestation (npm dist.attestations, PyPI PEP 740) and the new one has
// none. Provenance proves where a package was built, not that it is safe.

import type { TrustCheck } from '../types.js';
import { notApplicable, unknown, versionGate, type RuleInput } from './rule.js';

export function provenanceRegression(input: RuleInput): TrustCheck {
  const rule = 'provenance-regression';
  const { change } = input;
  const previous = change.previousVersion;
  if (change.kind !== 'changed' || previous === undefined || previous === change.pkg.version)
    return notApplicable(rule);
  const before = versionGate(input, rule, previous);
  if ('rule' in before) return before;
  const after = versionGate(input, rule, change.pkg.version);
  if ('rule' in after) return after;
  if (before.hasProvenance === null) return unknown(rule, before.provenanceCause ?? 'internal');
  if (!before.hasProvenance) return { rule, status: 'passed' };
  if (after.hasProvenance === null) return unknown(rule, after.provenanceCause ?? 'internal');
  if (after.hasProvenance) return { rule, status: 'passed' };
  return { rule, status: 'flagged', evidence: { rule, previousVersion: previous } };
}
