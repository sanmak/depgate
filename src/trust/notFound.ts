// `not-found` (SPEC §5; M3-AC5.1): a package or version the registry answered with
// a clean 404 for. Only an added package is flagged; the version-level status of a
// changed package still reaches M4 through ChangeTrust.registry.

import type { TrustCheck } from '../types.js';
import { notApplicable, unknown, type RuleInput } from './rule.js';
import { suggest } from './typosquat.js';

export function notFound(input: RuleInput): TrustCheck {
  const rule = 'not-found';
  if (input.change.kind !== 'added') return notApplicable(rule);
  if (input.skip !== null) return unknown(rule, input.skip);
  const pkg = input.pkg;
  if (pkg === null) return unknown(rule, 'internal');
  if (pkg.status === 'unknown') return unknown(rule, pkg.cause);
  if (pkg.status === 'not-found') {
    return {
      rule,
      status: 'flagged',
      evidence: {
        rule,
        level: 'package',
        suggestions: suggest(input.popular, input.change.pkg.name),
      },
    };
  }
  const v = pkg.versions.get(input.change.pkg.version);
  if (v === undefined) return unknown(rule, 'internal');
  if (v.status === 'unknown') return unknown(rule, v.cause);
  if (v.status === 'not-found')
    return { rule, status: 'flagged', evidence: { rule, level: 'version', suggestions: [] } };
  return { rule, status: 'passed' };
}
