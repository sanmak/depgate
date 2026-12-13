// npm registry source (SPEC §4 npm rows; M3 design D1, D2, D5, D6, D10). One
// lookup per package name (case preserved): the full packument, per-version
// manifests only when the packument is over the size cap or lacks a needed
// version, and weekly downloads when asked. Returns facts with explicit gaps;
// `not-found` only from a clean 404 (never from the cache).

import type { InstallScriptName, SourceCause } from '../../types.js';
import type { Cache } from '../cache.js';
import type { HttpClient, NotFoundSignature } from '../http.js';
import type { PackageLookup, VersionFacts, VersionLookup } from './facts.js';
import {
  isSafeSegment,
  NOT_FOUND,
  npmDownloadsSchema,
  npmManifestSchema,
  npmPackumentSchema,
  npmProjectionSchema,
  npmVersionEntrySchema,
  projectNpm,
  projectNpmVersion,
  type NpmProjection,
  type NpmVersionEntry,
  type SignatureOverrides,
} from './schemas.js';

const REGISTRY = 'https://registry.npmjs.org/';
const DOWNLOADS = 'https://api.npmjs.org/downloads/point/last-week/';

export interface NpmNeeds {
  /** Versions any change sharing this name needs (resolved and previous). */
  versions: readonly string[];
  /** Whether weekly downloads are needed (an added, non-allow-scoped change). */
  downloads: boolean;
}

/** `@scope/pkg` → `@scope%2fpkg` (npm CLI form, AC2.7); versions path-encoded. */
export function npmPackumentUrl(name: string, version?: string): string {
  const encoded = name.startsWith('@')
    ? `@${encodeURIComponent(name.slice(1)).replace(/%2F/g, '%2f')}`
    : encodeURIComponent(name);
  return version === undefined
    ? `${REGISTRY}${encoded}`
    : `${REGISTRY}${encoded}/${encodeURIComponent(version)}`;
}

/** Scoped names unencoded: the point API accepts them as-is (verified 2026-12-12). */
export function npmDownloadsUrl(name: string): string {
  return name.startsWith('@')
    ? `${DOWNLOADS}@${name
        .slice(1)
        .split('/')
        .map((s) => encodeURIComponent(s))
        .join('/')}`
    : `${DOWNLOADS}${encodeURIComponent(name)}`;
}

function toFacts(
  entry: Extract<NpmVersionEntry, { ok: true }>,
  timeCause: SourceCause,
): VersionFacts {
  const installScripts: Partial<Record<InstallScriptName, string>> = {};
  for (const [k, v] of Object.entries(entry.scripts))
    if (v !== undefined) installScripts[k as InstallScriptName] = v;
  return {
    published: entry.published,
    ...(entry.published === null ? { publishedCause: timeCause } : {}),
    installScripts,
    hasProvenance: entry.provenance,
    deprecated: entry.deprecated ?? undefined,
  };
}

const entryLookup = (entry: NpmVersionEntry, timeCause: SourceCause): VersionLookup =>
  entry.ok
    ? { status: 'found', facts: toFacts(entry, timeCause) }
    : { status: 'unknown', cause: 'schema' };

/** Per-version manifest: cached entry, else live (clean 404 → not-found, D6). */
async function fetchVersion(
  name: string,
  version: string,
  timeCause: SourceCause,
  http: HttpClient,
  cache: Cache,
  signature: NotFoundSignature,
): Promise<VersionLookup> {
  if (!isSafeSegment(version)) return { status: 'unknown', cause: 'schema' };
  const identity = `${name}\u0000${version}`;
  const cached = await cache.get('npmv', identity, npmVersionEntrySchema);
  if (cached !== null && cached.version === version) return entryLookup(cached, timeCause);
  const res = await http.getJsonOrNotFound(
    npmPackumentUrl(name, version),
    npmManifestSchema,
    signature,
  );
  if (!res.ok)
    return 'notFound' in res ? { status: 'not-found' } : { status: 'unknown', cause: res.cause };
  const entry = projectNpmVersion(name, version, res.value);
  await cache.set('npmv', identity, npmVersionEntrySchema, entry);
  return entryLookup(entry, timeCause);
}

async function packumentProjection(
  name: string,
  needed: readonly string[],
  http: HttpClient,
  cache: Cache,
  signature: NotFoundSignature,
): Promise<NpmProjection | { notFound: true } | { cause: SourceCause }> {
  const identity = `${name}\u0000${needed.join(',')}`;
  const cached = await cache.get('npm', identity, npmProjectionSchema);
  if (cached !== null && cached.name === name) return cached;
  const res = await http.getJsonOrNotFound(npmPackumentUrl(name), npmPackumentSchema, signature);
  if (!res.ok) return 'notFound' in res ? { notFound: true } : { cause: res.cause };
  if (res.value.name !== name) return { cause: 'schema' };
  const projection = projectNpm(res.value, needed);
  await cache.set('npm', identity, npmProjectionSchema, projection);
  return projection;
}

async function fetchDownloads(
  name: string,
  http: HttpClient,
  cache: Cache,
): Promise<{ weekly: number } | { cause: SourceCause }> {
  const cached = await cache.get('npmdl', name, npmDownloadsSchema);
  if (cached !== null && cached.package === name) return { weekly: cached.downloads };
  const res = await http.getJson(npmDownloadsUrl(name), npmDownloadsSchema);
  if (!res.ok) return { cause: res.cause };
  if (res.value.package !== name) return { cause: 'schema' };
  await cache.set('npmdl', name, npmDownloadsSchema, res.value);
  return { weekly: res.value.downloads };
}

export async function fetchNpm(
  name: string,
  needs: NpmNeeds,
  http: HttpClient,
  cache: Cache,
  signatures: SignatureOverrides = {},
): Promise<PackageLookup> {
  const packumentSig =
    signatures.npmPackument === undefined ? NOT_FOUND.npmPackument : signatures.npmPackument;
  const versionSig = (version: string): NotFoundSignature =>
    signatures.npmVersion === undefined ? NOT_FOUND.npmVersion(version) : signatures.npmVersion;
  const needed = [...new Set(needs.versions)].sort();
  const packument = await packumentProjection(name, needed, http, cache, packumentSig);
  if ('notFound' in packument) return { status: 'not-found' };

  const versions = new Map<string, VersionLookup>();
  let firstPublished: string | null;
  let firstPublishedCause: SourceCause | undefined;

  if ('cause' in packument) {
    // D1: a body over the cap is an answer (the package exists), not an absence.
    if (packument.cause !== 'too-large') return { status: 'unknown', cause: packument.cause };
    firstPublished = null;
    firstPublishedCause = 'too-large';
    for (const version of needed)
      versions.set(
        version,
        await fetchVersion(name, version, 'too-large', http, cache, versionSig(version)),
      );
  } else {
    firstPublished = packument.created;
    if (firstPublished === null) firstPublishedCause = 'schema';
    const entries = new Map(packument.versions.map((e) => [e.version, e]));
    for (const version of needed) {
      const entry = entries.get(version);
      versions.set(
        version,
        entry === undefined
          ? await fetchVersion(name, version, 'schema', http, cache, versionSig(version))
          : entryLookup(entry, 'schema'),
      );
    }
  }

  let weeklyDownloads: number | null = null;
  let downloadsCause: SourceCause | undefined;
  if (needs.downloads) {
    const d = await fetchDownloads(name, http, cache);
    if ('weekly' in d) weeklyDownloads = d.weekly;
    else downloadsCause = d.cause;
  }

  return {
    status: 'found',
    firstPublished,
    ...(firstPublishedCause === undefined ? {} : { firstPublishedCause }),
    versions,
    weeklyDownloads,
    ...(downloadsCause === undefined ? {} : { downloadsCause }),
  };
}
