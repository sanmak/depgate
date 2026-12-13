// M3-AC8.2: the npm and PyPI sources over real responses recorded on 2026-12-13
// (scripts/record-fixtures.mjs --m3). Each file is replayed with its recorded
// status and content type; an unrecorded path answers 503 (never a not-found).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Cache, MemoryStore } from '../../../src/sources/cache.js';
import { createHttpClient } from '../../../src/sources/http.js';
import { fetchNpm } from '../../../src/sources/registry/npm.js';
import { fetchPypi } from '../../../src/sources/registry/pypi.js';
import {
  projectPypiRelease,
  pypiProjectSchema,
  pypiReleaseSchema,
} from '../../../src/sources/registry/schemas.js';
import { assertEgress, createFakeFetch, type FakeFetch } from '../../support/fake-fetch.js';

const dir = join(import.meta.dirname, '..', '..', 'fixtures', 'sources', '2026-12-13');
const NOW = Date.parse('2026-12-13T12:00:00.000Z');

function replay(rel: string): Response {
  const file = join(dir, rel);
  if (!existsSync(file)) return new Response('', { status: 503 });
  const meta = JSON.parse(readFileSync(`${file}.meta.json`, 'utf8')) as {
    status: number;
    contentType: string | null;
  };
  return new Response(readFileSync(file), {
    status: meta.status,
    headers: meta.contentType ? { 'content-type': meta.contentType } : {},
  });
}

let fake: FakeFetch | null = null;
afterEach(() => {
  if (fake) assertEgress(fake.requests);
  fake = null;
});

function setup() {
  fake = createFakeFetch((req) => {
    const p = req.url.pathname;
    if (req.url.hostname === 'registry.npmjs.org') return replay(`npm${p}.json`);
    if (req.url.hostname === 'api.npmjs.org')
      return replay(`npmdl/${p.slice('/downloads/point/last-week/'.length)}.json`);
    const project = /^\/pypi\/([^/]+)\/json$/.exec(p);
    if (project) return replay(`pypi/${project[1] ?? ''}.json`);
    const release = /^\/pypi\/([^/]+)\/([^/]+)\/json$/.exec(p);
    if (release) return replay(`pypi/${release[1] ?? ''}/${release[2] ?? ''}.json`);
    const integ = /^\/integrity\/([^/]+)\/([^/]+)\/([^/]+)\/provenance$/.exec(p);
    if (integ)
      return replay(`integrity/${integ[1] ?? ''}/${integ[2] ?? ''}/${integ[3] ?? ''}.json`);
    return new Response('', { status: 503 });
  });
  const http = createHttpClient({
    fetch: fake.fetch,
    random: () => 0.5,
    sleep: () => Promise.resolve(),
    debug: null,
  });
  return {
    http,
    cache: new Cache(
      new MemoryStore(),
      () => NOW,
      () => undefined,
    ),
  };
}

const json = (rel: string): unknown => JSON.parse(readFileSync(join(dir, rel), 'utf8'));

describe('recorded npm responses (M3-AC8.2)', () => {
  it('M3-AC8.2 left-pad 1.3.0: deprecated, no attestation, real weekly downloads', async () => {
    const { http, cache } = setup();
    const r = await fetchNpm('left-pad', { versions: ['1.3.0'], downloads: true }, http, cache);
    expect(r).toMatchObject({
      status: 'found',
      firstPublished: '2014-03-14T09:09:20.762Z',
      weeklyDownloads: 1748411,
    });
    if (r.status !== 'found') return;
    expect(r.versions.get('1.3.0')).toMatchObject({
      status: 'found',
      facts: {
        deprecated: 'use String.prototype.padStart()',
        hasProvenance: false,
        installScripts: {},
      },
    });
  });

  it('M3-AC8.2 sigstore: 5.0.2 attested, 0.1.1 not (a regression for 5.0.2 → 0.1.1 shape)', async () => {
    const { http, cache } = setup();
    const r = await fetchNpm(
      'sigstore',
      { versions: ['5.0.2', '0.1.1'], downloads: false },
      http,
      cache,
    );
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('5.0.2')).toMatchObject({ facts: { hasProvenance: true } });
    expect(r.versions.get('0.1.1')).toMatchObject({ facts: { hasProvenance: false } });
  });

  it('M3-AC8.2 bufferutil: the latest version has an install script', async () => {
    const latest = (json('npm/bufferutil.json') as { 'dist-tags': { latest: string } })['dist-tags']
      .latest;
    const { http, cache } = setup();
    const r = await fetchNpm('bufferutil', { versions: [latest], downloads: false }, http, cache);
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get(latest)).toMatchObject({
      facts: { installScripts: { install: 'node-gyp-build' } },
    });
  });

  it('M3-AC8.2 scoped (@sigstore/core) and mixed-case (JSONStream) packuments are found', async () => {
    const { http, cache } = setup();
    const scoped = await fetchNpm('@sigstore/core', { versions: [], downloads: true }, http, cache);
    expect(scoped).toMatchObject({ status: 'found', weeklyDownloads: 14561074 });
    const legacy = await fetchNpm('JSONStream', { versions: [], downloads: false }, http, cache);
    expect(legacy.status).toBe('found');
  });

  it('M3-AC8.2 the real 404 is not-found; the real missing-version 404 is a version-level not-found', async () => {
    const { http, cache } = setup();
    expect(
      await fetchNpm(
        'this-package-does-not-exist-zz9q',
        { versions: ['1.0.0'], downloads: true },
        http,
        cache,
      ),
    ).toEqual({ status: 'not-found' });
    const r = await fetchNpm('left-pad', { versions: ['9.9.9'], downloads: false }, http, cache);
    if (r.status !== 'found') throw new Error('found expected');
    expect(r.versions.get('9.9.9')).toEqual({ status: 'not-found' });
  });

  it('M3-AC8.2 the real downloads 404 leaves downloads unknown', async () => {
    const { http } = setup();
    const res = await http.getJson(
      'https://api.npmjs.org/downloads/point/last-week/this-package-does-not-exist-zz9q',
      pypiProjectSchema,
    );
    expect(res).toEqual({ ok: false, cause: 'http-404' });
  });

  it('M3-AC8.2 the abbreviated packument has no time or scripts (design D1)', () => {
    const a = json('npm/left-pad.abbreviated.json') as {
      time?: unknown;
      versions: Record<string, Record<string, unknown>>;
    };
    expect(a.time).toBeUndefined();
    for (const v of Object.values(a.versions)) expect(v.scripts).toBeUndefined();
  });
});

describe('recorded PyPI responses (M3-AC8.2)', () => {
  it('M3-AC8.2 sigstore: found, first publish known, the latest version has PEP 740 provenance', async () => {
    const latest = (json('pypi/sigstore.json') as { info: { version: string } }).info.version;
    const { http, cache } = setup();
    const r = await fetchPypi(
      'sigstore',
      { versions: [latest], provenance: [latest] },
      http,
      cache,
    );
    expect(r.status).toBe('found');
    if (r.status !== 'found') return;
    expect(r.firstPublished).toMatch(/^\d{4}-/);
    expect(r.versions.get(latest)).toMatchObject({
      status: 'found',
      facts: { hasProvenance: true },
    });
  });

  it('M3-AC8.2 the real project 404 is not-found', async () => {
    const { http, cache } = setup();
    expect(
      await fetchPypi(
        'this-package-does-not-exist-zz9q',
        { versions: ['1.0'], provenance: [] },
        http,
        cache,
      ),
    ).toEqual({ status: 'not-found' });
  });

  it('M3-AC8.2 requests 2.19.0 release JSON validates and projects to its files', () => {
    const proj = projectPypiRelease(pypiReleaseSchema.parse(json('pypi/requests/2.19.0.json')));
    expect(proj).toMatchObject({ name: 'requests', version: '2.19.0' });
    expect(proj.files.length).toBeGreaterThan(0);
    expect(proj.files.every((f) => f.uploaded?.startsWith('2018-'))).toBe(true);
  });

  it('M3-AC8.2 a non-normalised project name is served without a redirect', () => {
    const meta = json('pypi/Requests.json.meta.json') as {
      status: number;
      location: string | null;
    };
    expect(meta).toMatchObject({ status: 200, location: null });
    expect(pypiProjectSchema.parse(json('pypi/Requests.json')).info.name).toBe('requests');
  });
});
