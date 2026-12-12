// pnpm-lock.yaml, lockfileVersion major 6 and 9 (AC3.2).
// Package list from `packages`; direct deps from importers; scope by BFS over
// `snapshots` (v9) or `packages` (v6) from the importers' dependency maps.

import type {
  DependencyScope,
  LockfileParser,
  ParseBudgetLike,
  ParseInput,
  ParsedLockfile,
} from '../types.js';
import { MalformedLockfile, PackageCollector, UnsupportedVersion } from './collector.js';
import { getRecord, getString, isRecord, own, ownEntries } from './guards.js';
import { classifyNpmResolved, type OriginInfo } from './names.js';
import { parseYamlSafe } from './safe-parse.js';

const RUNTIME_KEYS = ['dependencies', 'optionalDependencies'];
const DEV_KEYS = ['devDependencies'];

/** Removes `(peer@x)(…)` suffixes, including nested ones. */
function stripPeers(value: string): string {
  const i = value.indexOf('(');
  return i === -1 ? value : value.slice(0, i);
}

/** Splits `name@version` at the first `@` after a possible scope. */
function splitId(id: string): { name: string; version: string } | null {
  const at = id.indexOf('@', 1);
  if (at <= 0) return null;
  return { name: id.slice(0, at), version: id.slice(at + 1) };
}

/** Snapshot/package key for a dependency `name: value`; null for link:/file: deps. */
function refKey(name: string, value: string): string | null {
  const v = value.startsWith('/') ? value.slice(1) : value;
  if (v.startsWith('link:') || v.startsWith('file:')) return null;
  const core = stripPeers(v);
  // Aliases and v6 refs carry their own name: `real@1.0.0`.
  if (core.indexOf('@', 1) > 0 && !/^[a-z]+:/i.test(core)) return v;
  return `${name}@${v}`;
}

/** Dependency values: `version` string, or `{ specifier, version }` in importers. */
function depValue(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw;
  return getString(raw, 'version');
}

function edges(node: unknown, keys: string[]): string[] {
  const out: string[] = [];
  for (const key of keys) {
    for (const [name, raw] of ownEntries(getRecord(node, key))) {
      const value = depValue(raw);
      const ref = value === undefined ? null : refKey(name, value);
      if (ref) out.push(ref);
    }
  }
  return out;
}

function origin(resolution: unknown, name: string): OriginInfo | 'first-party' {
  if (getString(resolution, 'type') === 'directory') return 'first-party';
  if (getString(resolution, 'type') === 'git' || getString(resolution, 'repo') !== undefined) {
    return { origin: 'git', registry: null };
  }
  const tarball = getString(resolution, 'tarball');
  if (tarball === undefined) return { origin: 'registry', registry: null };
  return classifyNpmResolved(tarball, name);
}

function parse(input: ParseInput, budget: ParseBudgetLike): ParsedLockfile {
  const doc = parseYamlSafe(input.content);
  if (!isRecord(doc)) throw new MalformedLockfile('top level is not a mapping');

  const rawVersion = own(doc, 'lockfileVersion');
  const major = Number.parseInt(String(rawVersion), 10);
  if (major !== 6 && major !== 9) {
    throw new UnsupportedVersion(
      `lockfileVersion ${JSON.stringify(rawVersion) ?? 'missing'} is not supported (6.x or 9.x); regenerate with pnpm 8+: pnpm install --lockfile-only`,
    );
  }

  const packages = own(doc, 'packages') ?? {};
  if (!isRecord(packages)) throw new MalformedLockfile('"packages" is not a mapping');
  const graph = major === 9 ? (getRecord(doc, 'snapshots') ?? {}) : packages;

  // Graph nodes keyed without leading slash; full key (with peers) → node.
  const nodes = new Map<string, unknown>();
  for (const [key, node] of ownEntries(graph)) {
    budget.tick();
    nodes.set(key.startsWith('/') ? key.slice(1) : key, node);
  }

  const importers = getRecord(doc, 'importers') ?? { '.': doc };
  const direct = new Set<string>();
  const runtimeRoots: string[] = [];
  const devRoots: string[] = [];
  for (const [, importer] of ownEntries(importers)) {
    budget.tick();
    const runtime = edges(importer, RUNTIME_KEYS);
    const dev = edges(importer, DEV_KEYS);
    for (const r of runtime) runtimeRoots.push(r);
    for (const r of dev) devRoots.push(r);
    for (const ref of [...runtime, ...dev]) direct.add(stripPeers(ref));
  }

  const reach = (roots: string[]): Set<string> => {
    const seen = new Set<string>();
    const queue = [...roots];
    while (queue.length > 0) {
      budget.tick();
      const key = queue.pop() as string;
      const id = stripPeers(key);
      if (seen.has(key)) continue;
      seen.add(key);
      seen.add(id);
      for (const next of edges(nodes.get(key), RUNTIME_KEYS)) queue.push(next);
    }
    return seen;
  };
  const runtime = reach(runtimeRoots);
  const development = reach(devRoots);

  const out = new PackageCollector(input.path, 'npm', budget);
  for (const [rawKey, entry] of ownEntries(packages)) {
    const id = stripPeers(rawKey.startsWith('/') ? rawKey.slice(1) : rawKey);
    const parts = splitId(id);
    if (!parts) {
      out.invalid(rawKey);
      continue;
    }
    const info = origin(getRecord(entry, 'resolution'), parts.name);
    if (
      info === 'first-party' ||
      parts.version.startsWith('file:') ||
      parts.version.startsWith('link:')
    )
      continue;

    let scope: DependencyScope = 'unknown';
    if (runtime.has(id)) scope = 'runtime';
    else if (development.has(id)) scope = 'development';
    else if (own(entry, 'dev') === true) scope = 'development';
    else if (own(entry, 'dev') === false) scope = 'runtime';

    const resolution = getRecord(entry, 'resolution');
    const identity = out.reconcile(
      parts.name,
      getString(entry, 'version') ?? parts.version,
      info.origin === 'registry' ? getString(resolution, 'tarball') : undefined,
    );
    out.add({
      name: identity.name,
      version: identity.version,
      direct: direct.has(id),
      scope,
      origin: info.origin,
      registry: info.registry,
    });
  }
  return out.result('pnpm-lock');
}

export const pnpmParser: LockfileParser = { family: 'pnpm-lock', ecosystem: 'npm', parse };
