// PyPI source (SPEC §4 PyPI row; M3 design D3, D4, D5, D6, D10). One lookup per
// PEP 503 name: the project JSON (`releases` for first publish and version times),
// the release JSON when `releases` is missing or lacks a needed version, and PEP 740
// provenance per file for changed versions. `not-found` only from a clean 404.

import { normalisePypiName } from '../../lockfiles/names.js';
import { comparePep440, parsePep440 } from '../versions/pep440.js';
import type { SourceCause } from '../../types.js';
import type { Cache } from '../cache.js';
import type { HttpClient, NotFoundSignature } from '../http.js';
import type { PackageLookup, VersionFacts, VersionLookup } from './facts.js';
import {
  isSafeSegment,
  NOT_FOUND,
  projectPypi,
  projectPypiRelease,
  provenanceCacheSchema,
  pypiIntegritySchema,
  pypiProjectionSchema,
  pypiProjectSchema,
  pypiReleaseProjectionSchema,
  pypiReleaseSchema,
  type PypiProjection,
  type SignatureOverrides,
} from './schemas.js';

const PYPI = 'https://pypi.org/';
export const MAX_PROVENANCE_FILES = 20;
export const MAX_PROVENANCE_REQUESTS = 200;
/** Wheel and sdist names: no path separators, query or fragment characters (AC3.5). */
const FILENAME = /^[A-Za-z0-9][A-Za-z0-9._+!-]{0,254}$/;

export interface PypiNeeds {
  versions: readonly string[];
  /** Versions whose PEP 740 provenance is needed (changed packages: previous and new). */
  provenance: readonly string[];
}

/** Run-wide integrity request budget, shared by every PyPI lookup (AC3.5). */
export interface ProvenanceBudget {
  remaining: number;
}
export const provenanceBudget = (n = MAX_PROVENANCE_REQUESTS): ProvenanceBudget => ({
  remaining: n,
});

type File = { filename: string; uploaded: string | null };

const enc = encodeURIComponent;

/** The release PyPI returned is the one requested (PEP 440 equality, e.g. 1.0 == 1.0.0). */
function samePep440(got: string, want: string): boolean {
  if (got === want) return true;
  const a = parsePep440(got);
  const b = parsePep440(want);
  return a !== null && b !== null && comparePep440(a, b) === 0;
}
export const pypiProjectUrl = (name: string, version?: string): string =>
  version === undefined
    ? `${PYPI}pypi/${enc(name)}/json`
    : `${PYPI}pypi/${enc(name)}/${enc(version)}/json`;
export const pypiIntegrityUrl = (name: string, version: string, filename: string): string =>
  `${PYPI}integrity/${enc(name)}/${enc(version)}/${enc(filename)}/provenance`;

/** Earliest valid upload time; null if there are no files or any time is invalid. */
function earliest(files: readonly File[]): string | null {
  let best: { at: number; text: string } | null = null;
  for (const f of files) {
    if (f.uploaded === null) return null;
    const at = Date.parse(f.uploaded);
    if (best === null || at < best.at) best = { at, text: f.uploaded };
  }
  return best?.text ?? null;
}

async function projectProjection(
  name: string,
  needed: readonly string[],
  http: HttpClient,
  cache: Cache,
  signature: NotFoundSignature,
): Promise<PypiProjection | { notFound: true } | { cause: SourceCause }> {
  const identity = `${name}\u0000${needed.join(',')}`;
  const cached = await cache.get('pypi', identity, pypiProjectionSchema);
  if (cached !== null && normalisePypiName(cached.name) === name) return cached;
  const res = await http.getJsonOrNotFound(pypiProjectUrl(name), pypiProjectSchema, signature);
  if (!res.ok) return 'notFound' in res ? { notFound: true } : { cause: res.cause };
  if (normalisePypiName(res.value.info.name) !== name) return { cause: 'schema' };
  const projection = projectPypi(res.value, needed);
  await cache.set('pypi', identity, pypiProjectionSchema, projection);
  return projection;
}

/** Release JSON (AC3.3, AC3.4): files, or a confirmed absence. */
async function fetchRelease(
  name: string,
  version: string,
  http: HttpClient,
  cache: Cache,
  signature: NotFoundSignature,
): Promise<{ key: string; files: File[] } | { notFound: true } | { cause: SourceCause }> {
  if (!isSafeSegment(version)) return { cause: 'schema' };
  const identity = `${name}\u0000${version}`;
  const cached = await cache.get('pypiv', identity, pypiReleaseProjectionSchema);
  if (cached !== null && normalisePypiName(cached.name) === name)
    return { key: cached.version, files: cached.files };
  const res = await http.getJsonOrNotFound(
    pypiProjectUrl(name, version),
    pypiReleaseSchema,
    signature,
  );
  if (!res.ok) return 'notFound' in res ? { notFound: true } : { cause: res.cause };
  if (
    normalisePypiName(res.value.info.name) !== name ||
    !samePep440(res.value.info.version, version)
  )
    return { cause: 'schema' };
  const projection = projectPypiRelease(res.value);
  await cache.set('pypiv', identity, pypiReleaseProjectionSchema, projection);
  return { key: projection.version, files: projection.files };
}

/** PEP 740 for one version: any 200 → true; every file a clean 404 → false; else unknown. */
async function provenanceOf(
  name: string,
  key: string,
  files: readonly File[],
  http: HttpClient,
  cache: Cache,
  signature: (filename: string) => NotFoundSignature,
  budget: ProvenanceBudget,
): Promise<{ has: boolean } | { cause: SourceCause }> {
  if (files.length === 0) return { cause: 'schema' };
  if (files.length > MAX_PROVENANCE_FILES) return { cause: 'limit' };
  if (!files.every((f) => FILENAME.test(f.filename))) return { cause: 'schema' };
  for (const f of files) {
    const identity = `${name}\u0000${key}\u0000${f.filename}`;
    if ((await cache.get('pypiprov', identity, provenanceCacheSchema)) !== null)
      return { has: true };
    if (budget.remaining <= 0) return { cause: 'limit' };
    budget.remaining -= 1;
    const res = await http.getJsonOrNotFound(
      pypiIntegrityUrl(name, key, f.filename),
      pypiIntegritySchema,
      signature(f.filename),
    );
    if (res.ok) {
      await cache.set('pypiprov', identity, provenanceCacheSchema, { hasProvenance: true });
      return { has: true };
    }
    if (!('notFound' in res)) return { cause: res.cause };
  }
  return { has: false };
}

export async function fetchPypi(
  name: string,
  needs: PypiNeeds,
  http: HttpClient,
  cache: Cache,
  signatures: SignatureOverrides = {},
  budget: ProvenanceBudget = provenanceBudget(),
): Promise<PackageLookup> {
  const sig = {
    pypiProject:
      signatures.pypiProject === undefined ? NOT_FOUND.pypiProject : signatures.pypiProject,
    pypiRelease:
      signatures.pypiRelease === undefined ? NOT_FOUND.pypiRelease : signatures.pypiRelease,
    pypiIntegrity: (filename: string): NotFoundSignature =>
      signatures.pypiIntegrity === undefined
        ? NOT_FOUND.pypiIntegrity(filename)
        : signatures.pypiIntegrity,
  };
  const needed = [...new Set(needs.versions)].sort();
  const wantsProvenance = new Set(needs.provenance);
  const p = await projectProjection(name, needed, http, cache, sig.pypiProject);
  if ('notFound' in p) return { status: 'not-found' };
  if ('cause' in p) return { status: 'unknown', cause: p.cause };

  const present = new Map(p.versions.map((v) => [v.requested, v]));
  const versions = new Map<string, VersionLookup>();
  for (const version of needed) {
    let key: string;
    let files: File[];
    const hit = present.get(version);
    if (hit !== undefined) {
      key = hit.key;
      files = hit.files;
    } else {
      const r = await fetchRelease(name, version, http, cache, sig.pypiRelease);
      if ('notFound' in r) {
        versions.set(version, { status: 'not-found' });
        continue;
      }
      if ('cause' in r) {
        versions.set(version, { status: 'unknown', cause: r.cause });
        continue;
      }
      key = r.key;
      files = r.files;
    }
    const published = earliest(files);
    const facts: VersionFacts = {
      published,
      ...(published === null ? { publishedCause: 'schema' as const } : {}),
      installScripts: null,
      hasProvenance: null,
      deprecated: null,
    };
    if (wantsProvenance.has(version)) {
      const prov = await provenanceOf(name, key, files, http, cache, sig.pypiIntegrity, budget);
      if ('has' in prov) facts.hasProvenance = prov.has;
      else facts.provenanceCause = prov.cause;
    }
    versions.set(version, { status: 'found', facts });
  }

  const firstPublished = p.releasesValid ? p.firstPublished : null;
  return {
    status: 'found',
    firstPublished,
    ...(firstPublished === null ? { firstPublishedCause: 'schema' as const } : {}),
    versions,
    weeklyDownloads: null,
  };
}
