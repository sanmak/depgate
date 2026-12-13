// `install-scripts` (SPEC §5; M3-AC5.9): the resolved npm version declares
// preinstall/install/postinstall; `introduced` says whether the previous version
// had none. Script text is kept for M5 and never logged.

import type { InstallScriptName, TrustCheck } from '../types.js';
import { INSTALL_SCRIPTS } from '../sources/registry/schemas.js';
import { notApplicable, unknown, versionGate, type RuleInput } from './rule.js';

const hasAny = (s: Partial<Record<InstallScriptName, string>>): boolean =>
  INSTALL_SCRIPTS.some((name) => (s[name] ?? '') !== '');

export function installScripts(input: RuleInput): TrustCheck {
  const rule = 'install-scripts';
  const { change } = input;
  if (change.pkg.ecosystem !== 'npm') return notApplicable(rule);
  const facts = versionGate(input, rule, change.pkg.version);
  if ('rule' in facts) return facts;
  if (facts.installScripts === null) return unknown(rule, 'schema');
  const scripts: Partial<Record<InstallScriptName, string>> = {};
  for (const name of INSTALL_SCRIPTS) {
    const cmd = facts.installScripts[name];
    if (cmd !== undefined && cmd !== '') scripts[name] = cmd;
  }
  if (!hasAny(scripts)) return { rule, status: 'passed' };

  let introduced: boolean | null = null;
  const previous = change.previousVersion;
  if (change.kind === 'changed' && previous !== undefined && previous !== change.pkg.version) {
    const before = versionGate(input, rule, previous);
    if (!('rule' in before) && before.installScripts !== null)
      introduced = !hasAny(before.installScripts);
  }
  return { rule, status: 'flagged', evidence: { rule, scripts, introduced } };
}
