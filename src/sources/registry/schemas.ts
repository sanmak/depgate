// zod schemas and projections for the registry responses M3 reads (design D10,
// D12). Top levels are validated loosely so one odd historic version cannot reject
// a whole packument; only the versions a run needs are validated strictly. Records
// with registry-chosen keys (versions, time, releases, scripts) are never copied
// into plain objects: they are read with own-property checks, so `__proto__` or
// `constructor` keys stay data. The cache stores projections, revalidated on read;
// no projection can express "not found" (AC1.5).

import { z } from 'zod';
import type { InstallScriptName } from '../../types.js';
import type { NotFoundSignature } from '../http.js';
import { TIMESTAMP } from '../schemas.js';
import { parsePep440, comparePep440 } from '../versions/pep440.js';

/** Longest registry string kept (deprecation messages, script commands; AC2.6). */
export const MAX_KEPT = 1000;
const MAX_FIELD = 64 * 1024;
const MAX_VERSION = 256;
const MAX_FILES = 1000;
const MAX_FILENAME = 255;

/**
 * Not-found signatures per endpoint (design D5), confirmed from the responses
 * recorded on 2026-12-13 (test/fixtures/sources/2026-12-13/). Two depend on the
 * request, so they are built per call: npm answers a missing version with the JSON
 * string `"version not found: <version>"`, and PyPI answers a file without PEP 740
 * provenance with `{"message":"No provenance available for <filename>"}`.
 */
export const NOT_FOUND = Object.freeze({
  npmPackument: { key: 'error', value: 'Not found' } as NotFoundSignature,
  pypiProject: { key: 'message', value: 'Not Found' } as NotFoundSignature,
  pypiRelease: { key: 'message', value: 'Not Found' } as NotFoundSignature,
  npmVersion: (version: string): NotFoundSignature => ({
    string: `version not found: ${version}`,
  }),
  pypiIntegrity: (filename: string): NotFoundSignature => ({
    key: 'message',
    value: `No provenance available for ${filename}`,
  }),
});

/** Test overrides: a fixed signature (or null) replaces the per-call one. */
export interface SignatureOverrides {
  npmPackument?: NotFoundSignature;
  npmVersion?: NotFoundSignature;
  pypiProject?: NotFoundSignature;
  pypiRelease?: NotFoundSignature;
  pypiIntegrity?: NotFoundSignature;
}

export const INSTALL_SCRIPTS: readonly InstallScriptName[] = [
  'preinstall',
  'install',
  'postinstall',
];

// --- helpers -----------------------------------------------------------------

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Own enumerable property of a plain object, else undefined (never the prototype chain). */
export function own(obj: unknown, key: string): unknown {
  if (!isPlainObject(obj) || !Object.hasOwn(obj, key)) return undefined;
  return Object.getOwnPropertyDescriptor(obj, key)?.value;
}

/**
 * A version string that is safe as one URL path segment: `.` and `..` would be
 * collapsed by URL resolution (`/left-pad/..` is the registry root), so they are
 * never requested (evaluation finding FD-2).
 */
export function isSafeSegment(value: string): boolean {
  return value !== '.' && value !== '..' && value.length > 0;
}

export function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && TIMESTAMP.test(value);
}

/** At most MAX_KEPT code points, with `…` when cut. */
export function truncate(text: string): string {
  const chars = Array.from(text);
  return chars.length > MAX_KEPT ? `${chars.slice(0, MAX_KEPT - 1).join('')}…` : text;
}

const plainObject = z.custom<Record<string, unknown>>(isPlainObject);
const timestampOrNull = z.string().max(64).regex(TIMESTAMP).nullable();
const kept = z.string().max(MAX_KEPT);

// --- npm ---------------------------------------------------------------------

/** Full packument, top level only (AC2.1). `time` and `versions` stay raw objects. */
export const npmPackumentSchema = z.object({
  name: z.string().min(1).max(214),
  time: plainObject.optional(),
  versions: plainObject.optional(),
});
export type NpmPackument = z.infer<typeof npmPackumentSchema>;

/** One version object (packument entry or per-version manifest), strict on what M3 reads. */
const npmVersionSchema = z.object({
  scripts: plainObject.optional(),
  deprecated: z.string().max(MAX_FIELD).optional(),
  dist: z
    .object({
      attestations: z
        .object({
          url: z.string().max(2048).optional(),
          provenance: z.object({ predicateType: z.string().max(512) }).optional(),
        })
        .optional(),
    })
    .optional(),
});

export const npmVersionEntrySchema = z.union([
  z.object({
    version: z.string().max(MAX_VERSION),
    ok: z.literal(true),
    published: timestampOrNull,
    scripts: z.object({
      preinstall: kept.optional(),
      install: kept.optional(),
      postinstall: kept.optional(),
    }),
    provenance: z.boolean(),
    deprecated: kept.nullable(),
  }),
  z.object({ version: z.string().max(MAX_VERSION), ok: z.literal(false) }),
]);
export type NpmVersionEntry = z.infer<typeof npmVersionEntrySchema>;

export const npmProjectionSchema = z.object({
  name: z.string().min(1).max(214),
  created: timestampOrNull,
  versions: z.array(npmVersionEntrySchema).max(100),
});
export type NpmProjection = z.infer<typeof npmProjectionSchema>;

/** Version object → entry. `published` comes from the packument's `time` (null for manifests). */
function npmEntry(version: string, raw: unknown, published: unknown): NpmVersionEntry {
  const parsed = npmVersionSchema.safeParse(raw);
  if (!parsed.success) return { version, ok: false };
  const scripts: Partial<Record<InstallScriptName, string>> = {};
  for (const name of INSTALL_SCRIPTS) {
    const value = own(parsed.data.scripts, name);
    if (value === undefined) continue;
    if (typeof value !== 'string' || value.length > MAX_FIELD) return { version, ok: false };
    scripts[name] = truncate(value);
  }
  const deprecated = parsed.data.deprecated;
  return {
    version,
    ok: true,
    published: isTimestamp(published) ? published : null,
    scripts,
    provenance: parsed.data.dist?.attestations?.provenance !== undefined,
    deprecated: deprecated === undefined || deprecated === '' ? null : truncate(deprecated),
  };
}

/** Projection of the versions this run needs that the packument has (design D10). */
export function projectNpm(p: NpmPackument, needed: readonly string[]): NpmProjection {
  const created = own(p.time, 'created');
  const versions: NpmVersionEntry[] = [];
  for (const version of needed) {
    const raw = own(p.versions, version);
    if (raw === undefined) continue;
    versions.push(npmEntry(version, raw, own(p.time, version)));
  }
  return { name: p.name, created: isTimestamp(created) ? created : null, versions };
}

/**
 * Per-version manifest (`/{name}/{version}`) → entry without a publish time (AC2.2).
 * The manifest must name exactly this package and version: a dist-tag such as
 * `latest` in the lockfile would otherwise return another version's manifest.
 */
export function projectNpmVersion(
  name: string,
  version: string,
  manifest: unknown,
): NpmVersionEntry {
  if (own(manifest, 'name') !== name || own(manifest, 'version') !== version)
    return { version, ok: false };
  return npmEntry(version, manifest, undefined);
}

/** Any JSON for the per-version manifest; projected (and validated) by projectNpmVersion. */
export const npmManifestSchema = plainObject;

export const npmDownloadsSchema = z.object({
  downloads: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  start: z.string().max(32),
  end: z.string().max(32),
  package: z.string().min(1).max(214),
});

// --- PyPI --------------------------------------------------------------------

const pypiFileSchema = z.object({
  filename: z.string().min(1).max(MAX_FILENAME),
  upload_time_iso_8601: z.unknown().optional(),
  yanked: z.boolean().optional(),
});
const pypiFilesSchema = z.array(pypiFileSchema).max(MAX_FILES);

export const pypiProjectSchema = z.object({
  info: z.object({
    name: z.string().min(1).max(256),
    version: z.string().max(MAX_VERSION).optional(),
  }),
  releases: plainObject.optional(),
});
export type PypiProject = z.infer<typeof pypiProjectSchema>;

export const pypiReleaseSchema = z.object({
  info: z.object({ name: z.string().min(1).max(256), version: z.string().max(MAX_VERSION) }),
  urls: pypiFilesSchema,
});

export const pypiIntegritySchema = z.object({
  version: z.literal(1),
  attestation_bundles: z.array(z.unknown()).min(1).max(100),
});

const projectedFile = z.object({
  filename: z.string().min(1).max(MAX_FILENAME),
  uploaded: timestampOrNull,
});
type ProjectedFile = z.infer<typeof projectedFile>;

export const pypiProjectionSchema = z.object({
  name: z.string().min(1).max(256),
  hasReleases: z.boolean(),
  /** false when `releases` is missing or any entry failed validation (first publish unknown). */
  releasesValid: z.boolean(),
  firstPublished: timestampOrNull,
  versions: z
    .array(
      z.object({
        requested: z.string().max(MAX_VERSION),
        /** The `releases` key (PyPI's own version string), used in integrity URLs. */
        key: z.string().max(MAX_VERSION),
        files: z.array(projectedFile).max(MAX_FILES),
      }),
    )
    .max(100),
});
export type PypiProjection = z.infer<typeof pypiProjectionSchema>;

export const pypiReleaseProjectionSchema = z.object({
  name: z.string().min(1).max(256),
  version: z.string().max(MAX_VERSION),
  files: z.array(projectedFile).max(MAX_FILES),
});
export type PypiReleaseProjection = z.infer<typeof pypiReleaseProjectionSchema>;

/** Cached only after a validated 200 (D10); a 404 is never cached. */
export const provenanceCacheSchema = z.object({ hasProvenance: z.literal(true) });

function projectFiles(raw: unknown): ProjectedFile[] | null {
  const parsed = pypiFilesSchema.safeParse(raw);
  if (!parsed.success) return null;
  return parsed.data.map((f) => ({
    filename: f.filename,
    uploaded: isTimestamp(f.upload_time_iso_8601) ? f.upload_time_iso_8601 : null,
  }));
}

/** The releases key for `version`: exact, else PEP 440-equal (AC3.4). */
function releaseKey(releases: Record<string, unknown>, version: string): string | null {
  if (Object.hasOwn(releases, version)) return version;
  const want = parsePep440(version);
  if (want === null) return null;
  for (const key of Object.keys(releases)) {
    const got = parsePep440(key);
    if (got !== null && comparePep440(got, want) === 0) return key;
  }
  return null;
}

export function projectPypi(p: PypiProject, needed: readonly string[]): PypiProjection {
  const releases = p.releases;
  if (releases === undefined) {
    return {
      name: p.info.name,
      hasReleases: false,
      releasesValid: false,
      firstPublished: null,
      versions: [],
    };
  }
  let valid = true;
  let first: { at: number; text: string } | null = null;
  for (const key of Object.keys(releases)) {
    const files = projectFiles(own(releases, key));
    if (files === null) {
      valid = false;
      continue;
    }
    for (const f of files) {
      if (f.uploaded === null) {
        valid = false;
        continue;
      }
      const at = Date.parse(f.uploaded);
      if (first === null || at < first.at) first = { at, text: f.uploaded };
    }
  }
  const versions: PypiProjection['versions'] = [];
  for (const requested of needed) {
    const key = releaseKey(releases, requested);
    if (key === null) continue;
    const files = projectFiles(own(releases, key));
    if (files !== null) versions.push({ requested, key, files });
  }
  return {
    name: p.info.name,
    hasReleases: true,
    releasesValid: valid,
    firstPublished: valid && first !== null ? first.text : null,
    versions,
  };
}

export function projectPypiRelease(r: z.infer<typeof pypiReleaseSchema>): PypiReleaseProjection {
  return {
    name: r.info.name,
    version: r.info.version,
    files: projectFiles(r.urls) ?? [],
  };
}
