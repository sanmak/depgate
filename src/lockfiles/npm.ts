// package-lock.json / npm-shrinkwrap.json, lockfileVersion 2 and 3 (AC3.1).
// Reads only the flat `packages` map; the v2 legacy `dependencies` tree is ignored.

import type { LockfileParser, ParseBudgetLike, ParseInput, ParsedLockfile } from '../types.js';
import { MalformedLockfile, PackageCollector, UnsupportedVersion } from './collector.js';
import { getBoolean, getRecord, getString, isRecord, keysOf, own, ownEntries } from './guards.js';
import { classifyNpmResolved } from './names.js';
import { parseJsonSafe } from './safe-parse.js';

const NM = 'node_modules/';
const DEP_KEYS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

/** True for `node_modules/<name>` directly under the root or a workspace directory. */
function topLevelName(key: string, workspaceDirs: Set<string>): string | null {
  const i = key.indexOf(NM);
  if (i === -1) return null;
  const owner = key.slice(0, i);
  if (owner !== '' && !(owner.endsWith('/') && workspaceDirs.has(owner.slice(0, -1)))) return null;
  const rest = key.slice(i + NM.length);
  return rest.includes(NM) ? null : rest;
}

function parse(input: ParseInput, budget: ParseBudgetLike): ParsedLockfile {
  const doc = parseJsonSafe(input.content);
  if (!isRecord(doc)) throw new MalformedLockfile('top level is not an object');

  const version = own(doc, 'lockfileVersion');
  if (version !== 2 && version !== 3) {
    throw new UnsupportedVersion(
      `lockfileVersion ${JSON.stringify(version) ?? 'missing'} is not supported (2 or 3); regenerate with npm 7+: npm install --package-lock-only`,
    );
  }

  const packages = getRecord(doc, 'packages');
  if (!packages) throw new MalformedLockfile('"packages" is missing or not an object');

  // Root and workspace package entries: keys without node_modules/.
  const workspaceDirs = new Set<string>();
  const declared = new Set<string>();
  for (const [key, entry] of ownEntries(packages)) {
    budget.tick();
    if (key.includes(NM)) continue;
    if (key !== '') workspaceDirs.add(key);
    for (const depKey of DEP_KEYS) for (const name of keysOf(entry, depKey)) declared.add(name);
  }

  const out = new PackageCollector(input.path, 'npm', budget);
  for (const [key, entry] of ownEntries(packages)) {
    if (!key.includes(NM)) continue;
    if (!isRecord(entry)) {
      out.invalid(key.slice(key.lastIndexOf(NM) + NM.length));
      continue;
    }
    if (getBoolean(entry, 'link')) continue;

    const installName = key.slice(key.lastIndexOf(NM) + NM.length);
    const name = getString(entry, 'name') ?? installName;
    const resolved = getString(entry, 'resolved');
    const origin = classifyNpmResolved(resolved, name);
    if (origin === 'first-party') continue;

    const version = getString(entry, 'version');
    if (version === undefined) {
      out.invalid(name);
      continue;
    }

    const top = topLevelName(key, workspaceDirs);
    const identity = out.reconcile(name, version, resolved);
    out.add({
      name: identity.name,
      version: identity.version,
      direct: top !== null && declared.has(top),
      scope:
        getBoolean(entry, 'dev') || getBoolean(entry, 'devOptional') ? 'development' : 'runtime',
      origin: origin.origin,
      registry: origin.registry,
    });
  }
  return out.result('package-lock');
}

export const npmParser: LockfileParser = { family: 'npm-lock', ecosystem: 'npm', parse };
