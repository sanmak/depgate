// yarn.lock: v1 (hand-written line parser) and berry (__metadata 4–10, safe YAML).
// AC3.3a, AC3.3b, AC3.10.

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
import { parseJsonSafe, parseYamlSafe } from './safe-parse.js';

const V1_MARKER = /^# yarn lockfile v1\s*$/m;
const BERRY_MARKER = /^__metadata:\s*$/m;

interface Manifest {
  /** name → range → scope */
  declared: Map<string, Map<string, DependencyScope>>;
}

function readManifest(input: ParseInput, out: PackageCollector): Manifest | null {
  if (input.manifest === undefined) {
    out.note(
      'manifest-unavailable',
      'degraded',
      `sibling package.json unavailable: ${input.manifestProblem ?? 'not read'}`,
    );
    return null;
  }
  let doc: unknown;
  try {
    doc = parseJsonSafe(input.manifest);
  } catch {
    doc = undefined;
  }
  if (!isRecord(doc)) {
    out.note('manifest-unavailable', 'degraded', 'sibling package.json is not valid JSON');
    return null;
  }
  const declared = new Map<string, Map<string, DependencyScope>>();
  const add = (key: string, scope: DependencyScope) => {
    for (const [name, range] of ownEntries(getRecord(doc, key))) {
      if (typeof range !== 'string') continue;
      let ranges = declared.get(name);
      if (!ranges) declared.set(name, (ranges = new Map()));
      if (!ranges.has(range) || scope === 'runtime') ranges.set(range, scope);
    }
  };
  add('devDependencies', 'development');
  add('dependencies', 'runtime');
  add('optionalDependencies', 'runtime');
  add('peerDependencies', 'runtime');
  return { declared };
}

function splitDescriptor(descriptor: string): { name: string; range: string } | null {
  const at = descriptor.indexOf('@', 1);
  if (at <= 0) return null;
  return { name: descriptor.slice(0, at), range: descriptor.slice(at + 1) };
}

/** Manifest lookup for a lockfile entry whose header lists these descriptors. */
function fromManifest(
  manifest: Manifest | null,
  descriptors: string[],
): { direct: boolean; scope: DependencyScope } {
  if (!manifest) return { direct: false, scope: 'unknown' };
  for (const d of descriptors) {
    const parts = splitDescriptor(d);
    const ranges = parts ? manifest.declared.get(parts.name) : undefined;
    // Berry descriptors spell plain ranges as `npm:<range>`; package.json does not.
    const scope =
      parts &&
      (ranges?.get(parts.range) ??
        (parts.range.startsWith('npm:') ? ranges?.get(parts.range.slice(4)) : undefined));
    if (scope) return { direct: true, scope };
  }
  return { direct: false, scope: 'unknown' };
}

// ---------------------------------------------------------------------------
// v1

interface V1Entry {
  descriptors: string[];
  fields: Map<string, string>;
}

function unquote(token: string, line: number): string {
  if (!token.startsWith('"')) return token;
  if (token.length < 2 || !token.endsWith('"'))
    throw new MalformedLockfile(`unterminated quote on line ${line}`);
  const value: unknown = JSON.parse(token);
  if (typeof value !== 'string') throw new MalformedLockfile(`bad string on line ${line}`);
  return value;
}

function splitHeader(header: string, line: number): string[] {
  const out: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < header.length; i++) {
    const ch = header[i];
    if (ch === '"') quoted = !quoted;
    if (ch === ',' && !quoted) {
      out.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (quoted) throw new MalformedLockfile(`unterminated quote on line ${line}`);
  out.push(current.trim());
  return out.map((d) => unquote(d, line)).filter((d) => d !== '');
}

function parseV1Text(text: string, budget: ParseBudgetLike): Map<string, V1Entry> {
  const entries = new Map<string, V1Entry>();
  let current: V1Entry | null = null;
  let inNested = false;
  const lines = text.split('\n');
  for (let n = 0; n < lines.length; n++) {
    budget.tick();
    const raw = lines[n] ?? '';
    const lineNo = n + 1;
    if (raw.trim() === '' || raw.trimStart().startsWith('#')) continue;
    const indent = raw.length - raw.trimStart().length;
    const body = raw.trim();

    if (indent === 0) {
      if (!body.endsWith(':'))
        throw new MalformedLockfile(`expected "<descriptor>:" on line ${lineNo}`);
      const header = body.slice(0, -1);
      current = { descriptors: splitHeader(header, lineNo), fields: new Map() };
      entries.set(header, current);
      inNested = false;
    } else if (indent === 2) {
      if (!current) throw new MalformedLockfile(`field outside an entry on line ${lineNo}`);
      if (body.endsWith(':')) {
        inNested = true;
        continue;
      }
      inNested = false;
      const space = body.indexOf(' ');
      if (space <= 0) throw new MalformedLockfile(`expected "<key> <value>" on line ${lineNo}`);
      current.fields.set(
        unquote(body.slice(0, space), lineNo),
        unquote(body.slice(space + 1).trim(), lineNo),
      );
    } else if (indent === 4) {
      if (!inNested) throw new MalformedLockfile(`unexpected nested line ${lineNo}`);
      const space = body.indexOf(' ');
      if (space > 0) unquote(body.slice(space + 1).trim(), lineNo);
    } else {
      throw new MalformedLockfile(`unexpected indentation on line ${lineNo}`);
    }
  }
  return entries;
}

function parseV1(input: ParseInput, budget: ParseBudgetLike): ParsedLockfile {
  const out = new PackageCollector(input.path, 'npm', budget);
  const entries = parseV1Text(input.content, budget);
  const manifest = readManifest(input, out);

  for (const entry of entries.values()) {
    const first = splitDescriptor(entry.descriptors[0] ?? '');
    if (!first) {
      out.invalid(entry.descriptors[0] ?? '');
      continue;
    }
    // Alias: `alias@npm:real@range`.
    const alias = first.range.startsWith('npm:') ? splitDescriptor(first.range.slice(4)) : null;
    const name = alias?.name ?? first.name;

    const resolved = entry.fields.get('resolved');
    // Classify by what gets installed (resolved), not by descriptors: one local
    // descriptor must not hide a registry package (evaluation finding P1).
    if (resolved === undefined && entry.descriptors.every((d) => /@(?:file|link):/.test(d)))
      continue;
    const info = classifyNpmResolved(resolved, name);
    if (info === 'first-party') continue;
    const version = entry.fields.get('version');
    if (version === undefined) {
      out.invalid(name);
      continue;
    }
    const identity = out.reconcile(name, version, resolved);
    out.add({ ...identity, ...fromManifest(manifest, entry.descriptors), ...info });
  }
  return out.result('yarn-v1');
}

// ---------------------------------------------------------------------------
// berry

function berryOrigin(reference: string, name: string): OriginInfo | 'skip' {
  if (/^(?:workspace|patch|link|portal|file|exec):/.test(reference)) return 'skip';
  if (reference.startsWith('npm:')) return { origin: 'registry', registry: null };
  if (
    /^(?:git\+|git:|git@|github:|ssh:)/.test(reference) ||
    /\.git(?:#|$)/.test(reference) ||
    reference.includes('#commit=')
  ) {
    return { origin: 'git', registry: null };
  }
  if (/^https?:/.test(reference)) {
    const info = classifyNpmResolved(reference, name);
    return info === 'first-party' ? 'skip' : info;
  }
  return { origin: 'url', registry: null };
}

function parseBerry(input: ParseInput, budget: ParseBudgetLike): ParsedLockfile {
  const doc = parseYamlSafe(input.content);
  if (!isRecord(doc)) throw new MalformedLockfile('top level is not a mapping');
  const version = own(getRecord(doc, '__metadata'), 'version');
  const major = typeof version === 'number' ? version : Number.parseInt(String(version), 10);
  if (!(major >= 4 && major <= 10)) {
    throw new UnsupportedVersion(
      `yarn __metadata.version ${JSON.stringify(version) ?? 'missing'} is not supported (4–10); regenerate with Yarn 2+: yarn install --mode=update-lockfile`,
    );
  }

  const out = new PackageCollector(input.path, 'npm', budget);
  const manifest = readManifest(input, out);

  // descriptor → header key; workspace dependency descriptors → direct.
  const byDescriptor = new Map<string, string>();
  const directHeaders = new Set<string>();
  const workspaceDeps: string[] = [];
  for (const [header, entry] of ownEntries(doc)) {
    budget.tick();
    if (header === '__metadata') continue;
    for (const d of header.split(',')) byDescriptor.set(d.trim(), header);
    const resolution = getString(entry, 'resolution') ?? '';
    const ref = splitDescriptor(resolution)?.range ?? '';
    if (ref.startsWith('workspace:')) {
      for (const [dep, range] of ownEntries(getRecord(entry, 'dependencies'))) {
        if (typeof range === 'string') workspaceDeps.push(`${dep}@${range}`);
      }
    }
  }
  for (const d of workspaceDeps) {
    const header = byDescriptor.get(d);
    if (header) directHeaders.add(header);
  }

  for (const [header, entry] of ownEntries(doc)) {
    if (header === '__metadata') continue;
    if (!isRecord(entry)) {
      out.invalid(header);
      continue;
    }
    const resolved = splitDescriptor(getString(entry, 'resolution') ?? '');
    const version =
      getString(entry, 'version') ??
      (typeof own(entry, 'version') === 'number' ? String(own(entry, 'version')) : undefined);
    if (!resolved || version === undefined) {
      out.invalid(header);
      continue;
    }
    const info = berryOrigin(resolved.range, resolved.name);
    if (info === 'skip') continue;

    const descriptors = header.split(',').map((d) => d.trim());
    const meta = fromManifest(manifest, descriptors);
    out.add({
      name: resolved.name,
      version,
      direct: directHeaders.has(header) || meta.direct,
      scope: meta.scope,
      ...info,
    });
  }
  return out.result('yarn-berry');
}

function parse(input: ParseInput, budget: ParseBudgetLike): ParsedLockfile {
  if (BERRY_MARKER.test(input.content)) return parseBerry(input, budget);
  if (V1_MARKER.test(input.content)) return parseV1(input, budget);
  throw new UnsupportedVersion(
    'unrecognised yarn.lock (no "# yarn lockfile v1" header or __metadata); regenerate with yarn install',
  );
}

export const yarnParser: LockfileParser = {
  family: 'yarn-lock',
  ecosystem: 'npm',
  manifest: 'package.json',
  parse,
};
