// uv.lock, version = 1 (AC3.7). Roots are editable/virtual packages (the project
// and workspace members); their dependency edges give direct deps, and a BFS
// over package dependencies gives scope (dev-dependencies → development).

import type {
  DependencyScope,
  LockfileParser,
  Origin,
  ParseBudgetLike,
  ParseInput,
  ParsedLockfile,
} from '../types.js';
import { MalformedLockfile, PackageCollector, UnsupportedVersion } from './collector.js';
import { getArray, getRecord, getString, isRecord, own, ownEntries } from './guards.js';
import { classifyPypiIndex, normalisePypiName } from './names.js';
import { parseTomlSafe } from './safe-parse.js';

interface Node {
  name: string;
  version: string | undefined;
  entry: unknown;
}

interface Edge {
  name: string;
  version: string | undefined;
}

function edgesOf(list: unknown): Edge[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((dep) => {
    const name = getString(dep, 'name');
    return name === undefined
      ? []
      : [{ name: normalisePypiName(name), version: getString(dep, 'version') }];
  });
}

/** All edges in a table of named groups (optional-dependencies, dev-dependencies). */
function groupEdges(table: unknown): Edge[] {
  return ownEntries(table).flatMap(([, list]) => edgesOf(list));
}

function parse(input: ParseInput, budget: ParseBudgetLike): ParsedLockfile {
  const doc = parseTomlSafe(input.content);
  if (!isRecord(doc)) throw new MalformedLockfile('top level is not a table');
  const version = own(doc, 'version');
  if (version !== 1) {
    throw new UnsupportedVersion(
      `uv.lock version ${JSON.stringify(version) ?? 'missing'} is not supported (1); regenerate with a current uv: uv lock`,
    );
  }
  const packages = own(doc, 'package') ?? [];
  if (!Array.isArray(packages)) throw new MalformedLockfile('"package" is not an array of tables');

  const byName = new Map<string, Node[]>();
  const roots: Node[] = [];
  let unnamed = 0;
  for (const entry of packages) {
    budget.tick();
    const name = getString(entry, 'name');
    if (name === undefined) {
      unnamed++; // never drop silently: counted as invalid-entry below
      continue;
    }
    const node: Node = {
      name: normalisePypiName(name),
      version: getString(entry, 'version'),
      entry,
    };
    const list = byName.get(node.name) ?? [];
    list.push(node);
    byName.set(node.name, list);
    const source = getRecord(entry, 'source');
    if (source && (Object.hasOwn(source, 'editable') || Object.hasOwn(source, 'virtual')))
      roots.push(node);
  }

  const resolve = (edge: Edge): Node[] =>
    (byName.get(edge.name) ?? []).filter(
      (n) => edge.version === undefined || n.version === edge.version,
    );
  const id = (n: Node) => `${n.name}@${n.version ?? ''}`;

  const runtimeRoots: Edge[] = [];
  const devRoots: Edge[] = [];
  for (const root of roots) {
    for (const e of edgesOf(getArray(root.entry, 'dependencies'))) runtimeRoots.push(e);
    for (const e of groupEdges(getRecord(root.entry, 'optional-dependencies')))
      runtimeRoots.push(e);
    for (const e of groupEdges(getRecord(root.entry, 'dev-dependencies'))) devRoots.push(e);
  }
  const direct = new Set<string>();
  for (const edge of [...runtimeRoots, ...devRoots])
    for (const n of resolve(edge)) direct.add(id(n));

  const reach = (start: Edge[]): Set<string> => {
    const seen = new Set<string>();
    const queue = start.flatMap(resolve);
    while (queue.length > 0) {
      budget.tick();
      const node = queue.pop() as Node;
      if (seen.has(id(node))) continue;
      seen.add(id(node));
      for (const edge of edgesOf(getArray(node.entry, 'dependencies')))
        for (const n of resolve(edge)) queue.push(n);
      for (const edge of groupEdges(getRecord(node.entry, 'optional-dependencies'))) {
        for (const n of resolve(edge)) queue.push(n);
      }
    }
    return seen;
  };
  const runtime = reach(runtimeRoots);
  const development = reach(devRoots);

  const out = new PackageCollector(input.path, 'PyPI', budget);
  for (let i = 0; i < unnamed; i++) out.invalid('(unnamed [[package]])');
  const reported = new Set<string>();
  for (const nodes of byName.values()) {
    for (const node of nodes) {
      const source = getRecord(node.entry, 'source');
      let origin: Origin;
      let registry: string | null = null;
      if (source && Object.hasOwn(source, 'registry')) {
        origin = 'registry';
        registry = classifyPypiIndex(getString(source, 'registry') ?? '');
      } else if (source && Object.hasOwn(source, 'git')) {
        origin = 'git';
      } else if (source && Object.hasOwn(source, 'url')) {
        origin = 'url';
      } else if (
        source &&
        ['editable', 'virtual', 'path', 'directory'].some((k) => Object.hasOwn(source, k))
      ) {
        continue; // first-party
      } else {
        out.invalid(`${node.name} (missing or unknown source)`); // never drop silently (evaluation F2)
        continue;
      }
      if (node.version === undefined) {
        out.invalid(node.name);
        continue;
      }
      const dedupe = `${id(node)} ${origin} ${registry ?? ''}`; // same version, other source: kept (F3)
      if (reported.has(dedupe)) continue;
      reported.add(dedupe);

      let scope: DependencyScope = 'unknown';
      if (runtime.has(id(node))) scope = 'runtime';
      else if (development.has(id(node))) scope = 'development';
      out.add({
        name: node.name,
        version: node.version,
        direct: direct.has(id(node)),
        scope,
        origin,
        registry,
      });
    }
  }
  return out.result('uv-lock');
}

export const uvParser: LockfileParser = { family: 'uv-lock', ecosystem: 'PyPI', parse };
