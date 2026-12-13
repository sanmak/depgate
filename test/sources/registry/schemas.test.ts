import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { matchesNotFound, type NotFoundSignature } from '../../../src/sources/http.js';
import {
  NOT_FOUND,
  npmDownloadsSchema,
  npmPackumentSchema,
  npmProjectionSchema,
  npmVersionEntrySchema,
  own,
  projectNpm,
  projectNpmVersion,
  projectPypi,
  projectPypiRelease,
  provenanceCacheSchema,
  pypiIntegritySchema,
  pypiProjectSchema,
  pypiProjectionSchema,
  pypiReleaseProjectionSchema,
  pypiReleaseSchema,
  truncate,
} from '../../../src/sources/registry/schemas.js';

const T1 = '2020-01-01T00:00:00.000Z';
const T2 = '2026-12-10T12:00:00.000Z';

function packument(extra: Record<string, unknown> = {}) {
  return {
    name: 'demo',
    time: { created: T1, modified: T2, '1.0.0': T1, '2.0.0': T2 },
    versions: {
      '1.0.0': { name: 'demo', version: '1.0.0', dist: {} },
      '2.0.0': {
        name: 'demo',
        version: '2.0.0',
        scripts: { postinstall: 'node x.js', test: 'vitest' },
        deprecated: 'use other',
        dist: { attestations: { url: 'https://x', provenance: { predicateType: 'p' } } },
      },
    },
    ...extra,
  };
}

describe('npm schemas and projection (M3-AC2.1, M3-AC2.6)', () => {
  it('M3-AC2.1 the packument top level is validated loosely; name is required', () => {
    expect(npmPackumentSchema.safeParse(packument()).success).toBe(true);
    expect(npmPackumentSchema.safeParse({ name: 'demo' }).success).toBe(true);
    expect(npmPackumentSchema.safeParse({ time: {} }).success).toBe(false);
    expect(npmPackumentSchema.safeParse({ name: 'demo', versions: [] }).success).toBe(false);
    expect(npmPackumentSchema.safeParse({ name: 'demo', time: 'x' }).success).toBe(false);
  });

  it('M3-AC2.1 projects only the needed versions with their facts', () => {
    const p = npmPackumentSchema.parse(packument());
    const proj = projectNpm(p, ['2.0.0', '1.0.0', '9.9.9']);
    expect(proj).toEqual({
      name: 'demo',
      created: T1,
      versions: [
        {
          version: '2.0.0',
          ok: true,
          published: T2,
          scripts: { postinstall: 'node x.js' },
          provenance: true,
          deprecated: 'use other',
        },
        {
          version: '1.0.0',
          ok: true,
          published: T1,
          scripts: {},
          provenance: false,
          deprecated: null,
        },
      ],
    });
    expect(npmProjectionSchema.safeParse(proj).success).toBe(true);
  });

  it('M3-AC2.1 a 3 000-version packument projects to the 2 requested versions', () => {
    const versions: Record<string, unknown> = {};
    const time: Record<string, unknown> = { created: T1 };
    for (let i = 0; i < 3000; i++) {
      versions[`1.0.${String(i)}`] = { version: `1.0.${String(i)}` };
      time[`1.0.${String(i)}`] = T1;
    }
    const proj = projectNpm(npmPackumentSchema.parse({ name: 'big', time, versions }), [
      '1.0.5',
      '1.0.7',
    ]);
    expect(proj.versions.map((v) => v.version)).toEqual(['1.0.5', '1.0.7']);
  });

  it('M3-AC2.6 wrong-typed scripts or deprecated make that version invalid, not the packument', () => {
    const p = npmPackumentSchema.parse(
      packument({
        versions: {
          '1.0.0': { version: '1.0.0', scripts: 'rm -rf /' },
          '2.0.0': { version: '2.0.0', deprecated: 42 },
          '3.0.0': { version: '3.0.0', scripts: { install: 7 } },
          '4.0.0': { version: '4.0.0', dist: { attestations: { provenance: 'yes' } } },
        },
      }),
    );
    const proj = projectNpm(p, ['1.0.0', '2.0.0', '3.0.0', '4.0.0']);
    expect(proj.versions.map((v) => v.ok)).toEqual([false, false, false, false]);
  });

  it('M3-AC2.6 strings are truncated to 1 000 characters; empty deprecated is not deprecated', () => {
    const long = 'x'.repeat(5000);
    const p = npmPackumentSchema.parse(
      packument({
        versions: {
          '1.0.0': { version: '1.0.0', scripts: { install: long }, deprecated: long },
          '2.0.0': { version: '2.0.0', deprecated: '' },
        },
      }),
    );
    const [a, b] = projectNpm(p, ['1.0.0', '2.0.0']).versions;
    expect(a).toMatchObject({ ok: true });
    if (a?.ok !== true || b?.ok !== true) throw new Error('expected ok');
    expect(Array.from(a.scripts.install ?? '')).toHaveLength(1000);
    expect(a.scripts.install?.endsWith('…')).toBe(true);
    expect(Array.from(a.deprecated ?? '')).toHaveLength(1000);
    expect(b.deprecated).toBeNull();
    expect(truncate('ab')).toBe('ab');
  });

  it('M3-AC2.4 invalid or missing timestamps project to null', () => {
    const p = npmPackumentSchema.parse(packument({ time: { created: 'yesterday', '1.0.0': 5 } }));
    const proj = projectNpm(p, ['1.0.0']);
    expect(proj.created).toBeNull();
    expect(proj.versions[0]).toMatchObject({ ok: true, published: null });
    expect(projectNpm(npmPackumentSchema.parse({ name: 'demo' }), ['1.0.0'])).toEqual({
      name: 'demo',
      created: null,
      versions: [],
    });
  });

  it('M3-AC8.1 prototype keys are plain data', () => {
    const raw = JSON.parse(
      '{"name":"demo","time":{"__proto__":"' +
        T1 +
        '","constructor":"' +
        T1 +
        '"},"versions":{"__proto__":{"version":"__proto__","scripts":{"__proto__":"x","install":"y"}},"constructor":{"version":"constructor"}}}',
    ) as unknown;
    const p = npmPackumentSchema.parse(raw);
    const proj = projectNpm(p, ['__proto__', 'constructor', 'toString']);
    expect(proj.versions.map((v) => v.version)).toEqual(['__proto__', 'constructor']);
    expect(proj.versions[0]).toMatchObject({ ok: true, published: T1, scripts: { install: 'y' } });
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    expect(own({}, 'toString')).toBeUndefined();
    expect(own(null, 'x')).toBeUndefined();
    expect(own([], 'length')).toBeUndefined();
  });

  it('M3-AC2.2 a per-version manifest projects to an entry without a publish time', () => {
    expect(
      projectNpmVersion('demo', '2.0.0', {
        name: 'demo',
        version: '2.0.0',
        scripts: { preinstall: 'a', install: 'b', postinstall: 'c', prepare: 'd' },
      }),
    ).toEqual({
      version: '2.0.0',
      ok: true,
      published: null,
      scripts: { preinstall: 'a', install: 'b', postinstall: 'c' },
      provenance: false,
      deprecated: null,
    });
    expect(
      projectNpmVersion('demo', '2.0.0', { name: 'demo', version: '2.0.0', scripts: [] }),
    ).toEqual({ version: '2.0.0', ok: false });
  });

  it('M3-AC2.2 a manifest for another name or version is invalid (dist-tags, substitution)', () => {
    const latest = { name: 'demo', version: '9.1.0', scripts: {} };
    expect(projectNpmVersion('demo', 'latest', latest)).toEqual({ version: 'latest', ok: false });
    expect(projectNpmVersion('other', '9.1.0', latest)).toEqual({ version: '9.1.0', ok: false });
    expect(projectNpmVersion('demo', '9.1.0', { scripts: {} })).toEqual({
      version: '9.1.0',
      ok: false,
    });
    expect(projectNpmVersion('demo', '9.1.0', latest).ok).toBe(true);
    expect(npmVersionEntrySchema.safeParse({ version: '1', ok: false }).success).toBe(true);
  });

  it('M3-AC2.5 downloads: non-negative integer count and the package name', () => {
    const ok = { downloads: 12, start: '2026-12-05', end: '2026-12-11', package: 'left-pad' };
    expect(npmDownloadsSchema.safeParse(ok).success).toBe(true);
    for (const bad of [
      { ...ok, downloads: -1 },
      { ...ok, downloads: 1.5 },
      { ...ok, downloads: '12' },
      { ...ok, package: undefined },
      { error: 'package left-pad not found' },
    ]) {
      expect(npmDownloadsSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe('PyPI schemas and projection (M3-AC3.1, M3-AC3.2)', () => {
  const file = (filename: string, t: unknown) => ({
    filename,
    upload_time_iso_8601: t,
    yanked: false,
  });
  const project = (releases: unknown) => ({ info: { name: 'Demo_Pkg', version: '2.0' }, releases });

  it('M3-AC3.1 validates info.name; releases optional', () => {
    expect(pypiProjectSchema.safeParse(project({})).success).toBe(true);
    expect(pypiProjectSchema.safeParse({ info: { name: 'x' } }).success).toBe(true);
    expect(pypiProjectSchema.safeParse({ info: {} }).success).toBe(false);
    expect(pypiProjectSchema.safeParse({ info: { name: 'x' }, releases: [] }).success).toBe(false);
  });

  it('M3-AC3.2 first publish is the earliest file across releases; empty releases ignored', () => {
    const p = pypiProjectSchema.parse(
      project({
        '0.1': [],
        '1.0': [file('a-1.0.tar.gz', '2021-05-01T00:00:00.000000Z')],
        '2.0': [
          file('a-2.0.tar.gz', '2026-12-10T00:00:00.000000Z'),
          file('a-2.0-py3-none-any.whl', '2026-12-09T23:00:00.000000Z'),
        ],
      }),
    );
    const proj = projectPypi(p, ['2.0', '1.0.0', '3.0']);
    expect(proj.firstPublished).toBe('2021-05-01T00:00:00.000000Z');
    expect(proj.hasReleases).toBe(true);
    expect(proj.releasesValid).toBe(true);
    expect(proj.versions).toEqual([
      {
        requested: '2.0',
        key: '2.0',
        files: [
          { filename: 'a-2.0.tar.gz', uploaded: '2026-12-10T00:00:00.000000Z' },
          { filename: 'a-2.0-py3-none-any.whl', uploaded: '2026-12-09T23:00:00.000000Z' },
        ],
      },
      // PEP 440: 1.0.0 == 1.0
      {
        requested: '1.0.0',
        key: '1.0',
        files: [{ filename: 'a-1.0.tar.gz', uploaded: '2021-05-01T00:00:00.000000Z' }],
      },
    ]);
    expect(pypiProjectionSchema.safeParse(proj).success).toBe(true);
  });

  it('M3-AC3.3 a missing releases key projects hasReleases false', () => {
    const proj = projectPypi(pypiProjectSchema.parse({ info: { name: 'x' } }), ['1.0']);
    expect(proj).toEqual({
      name: 'x',
      hasReleases: false,
      releasesValid: false,
      firstPublished: null,
      versions: [],
    });
  });

  it('M3-AC3.2 an invalid release entry invalidates first publish but keeps valid versions', () => {
    const p = pypiProjectSchema.parse(
      project({
        '1.0': 'oops',
        '2.0': [file('a-2.0.tar.gz', 'not a time')],
      }),
    );
    const proj = projectPypi(p, ['2.0', '1.0']);
    expect(proj.releasesValid).toBe(false);
    expect(proj.firstPublished).toBeNull();
    expect(proj.versions).toEqual([
      { requested: '2.0', key: '2.0', files: [{ filename: 'a-2.0.tar.gz', uploaded: null }] },
    ]);
  });

  it('M3-AC3.3 release JSON projects to its files', () => {
    const r = pypiReleaseSchema.parse({
      info: { name: 'x', version: '1.0' },
      urls: [file('x-1.0.tar.gz', '2026-12-12T00:00:00.000000Z')],
    });
    const proj = projectPypiRelease(r);
    expect(proj).toEqual({
      name: 'x',
      version: '1.0',
      files: [{ filename: 'x-1.0.tar.gz', uploaded: '2026-12-12T00:00:00.000000Z' }],
    });
    expect(pypiReleaseProjectionSchema.safeParse(proj).success).toBe(true);
  });

  it('M3-AC3.5 integrity 200 needs version 1 and at least one bundle', () => {
    expect(pypiIntegritySchema.safeParse({ version: 1, attestation_bundles: [{}] }).success).toBe(
      true,
    );
    expect(pypiIntegritySchema.safeParse({ version: 1, attestation_bundles: [] }).success).toBe(
      false,
    );
    expect(pypiIntegritySchema.safeParse({ version: 2, attestation_bundles: [{}] }).success).toBe(
      false,
    );
    expect(provenanceCacheSchema.safeParse({ hasProvenance: true }).success).toBe(true);
    expect(provenanceCacheSchema.safeParse({ hasProvenance: false }).success).toBe(false);
  });
});

describe('not-found signatures (M3-AC1.5)', () => {
  it('M3-AC1.5 no projection schema can express not-found', () => {
    for (const schema of [npmProjectionSchema, pypiProjectionSchema]) {
      expect(schema.safeParse({ notFound: true }).success).toBe(false);
      expect(schema.safeParse({ status: 'not-found' }).success).toBe(false);
    }
    expect(provenanceCacheSchema.safeParse({ hasProvenance: false }).success).toBe(false);
  });

  it('M3-AC1.3 signatures match the bodies recorded on 2026-12-13', () => {
    const dir = join(import.meta.dirname, '..', '..', 'fixtures', 'sources', '2026-12-13');
    const recorded = (rel: string) => {
      const meta = JSON.parse(readFileSync(join(dir, `${rel}.meta.json`), 'utf8')) as {
        status: number;
        contentType: string;
      };
      return { meta, body: readFileSync(join(dir, rel)) };
    };
    const cases: [string, NotFoundSignature][] = [
      ['npm/this-package-does-not-exist-zz9q.json', NOT_FOUND.npmPackument],
      ['npm/left-pad/9.9.9.json', NOT_FOUND.npmVersion('9.9.9')],
      ['pypi/this-package-does-not-exist-zz9q.json', NOT_FOUND.pypiProject],
      ['pypi/requests/0.0.0.json', NOT_FOUND.pypiRelease],
      [
        'integrity/requests/2.19.0/requests-2.19.0-py2.py3-none-any.whl.json',
        NOT_FOUND.pypiIntegrity('requests-2.19.0-py2.py3-none-any.whl'),
      ],
    ];
    for (const [rel, sig] of cases) {
      const { meta, body } = recorded(rel);
      expect(meta.status, rel).toBe(404);
      expect(matchesNotFound(sig, meta.contentType, body), rel).toBe(true);
    }
    // Per-call signatures echo the request exactly.
    expect(
      matchesNotFound(
        NOT_FOUND.npmVersion('9.9.8'),
        'application/json',
        recorded('npm/left-pad/9.9.9.json').body,
      ),
    ).toBe(false);
    expect(
      matchesNotFound(
        NOT_FOUND.pypiIntegrity('other.whl'),
        'application/json',
        recorded('integrity/requests/2.19.0/requests-2.19.0-py2.py3-none-any.whl.json').body,
      ),
    ).toBe(false);
    // The npm downloads 404 is not a registry answer and has no signature.
    expect(
      matchesNotFound(
        NOT_FOUND.npmPackument,
        'application/json',
        recorded('npmdl/this-package-does-not-exist-zz9q.json').body,
      ),
    ).toBe(false);
  });
});
