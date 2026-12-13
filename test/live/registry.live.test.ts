// Live checks against registry.npmjs.org, api.npmjs.org and pypi.org (opt-in:
// `npm run test:live`; M3-AC8.5). Sends only public package names and versions.
// Asserts the production schemas still accept real responses, and that each
// registry's "does not exist" answer is still a clean 404 matching its signature.

import { describe, expect, it } from 'vitest';
import { Cache, MemoryStore } from '../../src/sources/cache.js';
import { createHttpClient } from '../../src/sources/http.js';
import { fetchNpm } from '../../src/sources/registry/npm.js';
import { fetchPypi } from '../../src/sources/registry/pypi.js';
import { NOT_FOUND } from '../../src/sources/registry/schemas.js';

const MISSING = 'this-package-does-not-exist-zz9q';
const cache = () => new Cache(new MemoryStore(), Date.now, () => undefined);

describe('live registries (M3-AC8.5)', () => {
  it('M3-AC8.5 registry.npmjs.org and api.npmjs.org: left-pad 1.3.0 validates (deprecated, downloads)', async () => {
    const r = await fetchNpm(
      'left-pad',
      { versions: ['1.3.0'], downloads: true },
      createHttpClient(),
      cache(),
    );
    expect(r.status).toBe('found');
    if (r.status !== 'found') return;
    expect(r.firstPublished).toMatch(/^2014-/);
    expect(r.versions.get('1.3.0')).toMatchObject({
      status: 'found',
      facts: { deprecated: expect.stringContaining('padStart') as unknown, hasProvenance: false },
    });
    expect(r.weeklyDownloads).toBeGreaterThan(1000);
  });

  it('M3-AC8.5 registry.npmjs.org: sigstore 5.0.2 has a provenance attestation', async () => {
    const r = await fetchNpm(
      'sigstore',
      { versions: ['5.0.2'], downloads: false },
      createHttpClient(),
      cache(),
    );
    expect(r.status === 'found' && r.versions.get('5.0.2')).toMatchObject({
      status: 'found',
      facts: { hasProvenance: true },
    });
  });

  it('M3-AC8.5 registry.npmjs.org: an unknown name is a clean 404 (not-found)', async () => {
    expect(NOT_FOUND.npmPackument).not.toBeNull();
    const r = await fetchNpm(
      MISSING,
      { versions: ['1.0.0'], downloads: false },
      createHttpClient(),
      cache(),
    );
    expect(r).toEqual({ status: 'not-found' });
  });

  it('M3-AC8.5 pypi.org: requests validates with releases and upload times', async () => {
    const r = await fetchPypi(
      'requests',
      { versions: ['2.19.0'], provenance: [] },
      createHttpClient(),
      cache(),
    );
    expect(r.status).toBe('found');
    if (r.status !== 'found') return;
    expect(r.firstPublished).toMatch(/^2011-/);
    expect(r.versions.get('2.19.0')).toMatchObject({
      status: 'found',
      facts: { published: expect.stringMatching(/^2018-/) as unknown },
    });
  });

  it('M3-AC8.5 pypi.org: an unknown project is a clean 404 (not-found)', async () => {
    expect(NOT_FOUND.pypiProject).not.toBeNull();
    const r = await fetchPypi(
      MISSING,
      { versions: ['1.0'], provenance: [] },
      createHttpClient(),
      cache(),
    );
    expect(r).toEqual({ status: 'not-found' });
  });
});
