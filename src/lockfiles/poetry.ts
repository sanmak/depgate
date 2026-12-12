// poetry.lock, [metadata] lock-version 1.x and 2.x (AC3.6, AC3.10).
// Scope from the package's own `groups` (Poetry 2) or `category` (Poetry 1);
// direct from the sibling pyproject.toml (Poetry tables, PEP 621, PEP 735).

import type {
  DependencyScope,
  LockfileParser,
  Origin,
  ParseBudgetLike,
  ParseInput,
  ParsedLockfile,
} from '../types.js';
import { MalformedLockfile, PackageCollector, UnsupportedVersion } from './collector.js';
import { getArray, getRecord, getString, isRecord, keysOf, own, ownEntries } from './guards.js';
import { classifyPypiIndex, normalisePypiName } from './names.js';
import { parseTomlSafe } from './safe-parse.js';

const PEP508_NAME = /^\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)/;

export interface PythonManifest {
  runtime: Set<string>;
  development: Set<string>;
}

function pep508Names(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    const m = typeof item === 'string' ? PEP508_NAME.exec(item) : null;
    return m?.[1] ? [normalisePypiName(m[1])] : [];
  });
}

/** Direct dependency names from pyproject.toml, or null (and a diagnostic) if unavailable. */
export function readPyproject(input: ParseInput, out: PackageCollector): PythonManifest | null {
  if (input.manifest === undefined) {
    out.note(
      'manifest-unavailable',
      'degraded',
      `sibling pyproject.toml unavailable: ${input.manifestProblem ?? 'not read'}`,
    );
    return null;
  }
  let doc: unknown;
  try {
    doc = parseTomlSafe(input.manifest);
  } catch {
    out.note('manifest-unavailable', 'degraded', 'sibling pyproject.toml is not valid TOML');
    return null;
  }
  const runtime = new Set<string>();
  const development = new Set<string>();
  const add = (set: Set<string>, names: string[]) => names.forEach((n) => set.add(n));

  const project = getRecord(doc, 'project');
  add(runtime, pep508Names(own(project, 'dependencies')));
  for (const [, list] of ownEntries(getRecord(project, 'optional-dependencies')))
    add(runtime, pep508Names(list));
  for (const [, list] of ownEntries(getRecord(doc, 'dependency-groups')))
    add(development, pep508Names(list));

  const poetry = getRecord(getRecord(doc, 'tool'), 'poetry');
  add(
    runtime,
    keysOf(poetry, 'dependencies')
      .filter((n) => n !== 'python')
      .map(normalisePypiName),
  );
  add(development, keysOf(poetry, 'dev-dependencies').map(normalisePypiName));
  for (const [, group] of ownEntries(getRecord(poetry, 'group'))) {
    add(development, keysOf(group, 'dependencies').map(normalisePypiName));
  }
  return { runtime, development };
}

function lockScope(entry: unknown): DependencyScope | null {
  const groups = getArray(entry, 'groups');
  if (groups) return groups.includes('main') ? 'runtime' : 'development';
  const category = getString(entry, 'category');
  if (category === 'main') return 'runtime';
  if (category === 'dev') return 'development';
  return null;
}

function parse(input: ParseInput, budget: ParseBudgetLike): ParsedLockfile {
  const doc = parseTomlSafe(input.content);
  if (!isRecord(doc)) throw new MalformedLockfile('top level is not a table');

  const lockVersion = getString(getRecord(doc, 'metadata'), 'lock-version');
  const major = lockVersion === undefined ? NaN : Number.parseInt(lockVersion, 10);
  if (major !== 1 && major !== 2) {
    throw new UnsupportedVersion(
      `poetry lock-version ${JSON.stringify(lockVersion) ?? 'missing'} is not supported (1.x or 2.x); regenerate with Poetry 1.2+: poetry lock`,
    );
  }

  const packages = own(doc, 'package') ?? [];
  if (!Array.isArray(packages)) throw new MalformedLockfile('"package" is not an array of tables');

  const out = new PackageCollector(input.path, 'PyPI', budget);
  const manifest = readPyproject(input, out);
  const seen = new Set<string>();

  for (const entry of packages) {
    const name = getString(entry, 'name');
    const version = getString(entry, 'version');
    if (name === undefined || version === undefined) {
      out.invalid(name ?? '(unnamed)');
      continue;
    }

    const source = getRecord(entry, 'source');
    const type = getString(source, 'type');
    if (type === 'directory' || type === 'file') continue;
    let origin: Origin = 'registry';
    let registry: string | null = null;
    if (type === 'git') origin = 'git';
    else if (type === 'url') origin = 'url';
    else if (type === 'legacy') registry = classifyPypiIndex(getString(source, 'url') ?? '');
    else if (type !== undefined) {
      out.invalid(`${name} (unknown source type)`); // never assume registry (evaluation G1)
      continue;
    }

    const key = normalisePypiName(name);
    // Dedupe identical entries only: the same version from another source is kept (evaluation F3).
    const dedupe = `${key}@${version} ${origin} ${registry ?? ''}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);

    const inRuntime = manifest?.runtime.has(key) ?? false;
    const inDev = manifest?.development.has(key) ?? false;
    const scope = lockScope(entry) ?? (inRuntime ? 'runtime' : inDev ? 'development' : 'unknown');
    out.add({ name, version, direct: inRuntime || inDev, scope, origin, registry });
  }
  return out.result('poetry-lock');
}

export const poetryParser: LockfileParser = {
  family: 'poetry-lock',
  ecosystem: 'PyPI',
  manifest: 'pyproject.toml',
  parse,
};
