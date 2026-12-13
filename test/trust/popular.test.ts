import { describe, expect, it } from 'vitest';
import { isValidNpmName, normalisePypiName } from '../../src/lockfiles/names.js';
import {
  buildNpm,
  buildPypi,
  MAX_POPULAR,
  normaliseForMatch,
  NPM_SOURCE,
  parsePopular,
  popularListSchema,
  PYPI_SOURCE,
  serialisePopular,
  type FetchJson,
  type PopularList,
} from '../../src/trust/popular.js';

function list(n: number, ecosystem: 'npm' | 'PyPI' = 'npm'): PopularList {
  return {
    schema: 1,
    ecosystem,
    source: 'test',
    retrieved: '2026-12-13',
    period: 'last-week',
    packages: Array.from({ length: n }, (_, i) => ({
      name: `pkg-${String(i).padStart(5, '0')}`,
      downloads: 1_000_000 - i,
    })),
  };
}

describe('popular list schema (M3-AC6.1, M3-AC6.2)', () => {
  it('M3-AC6.1 accepts 1 000 to 5 000 unique, normalised, sorted names', () => {
    expect(popularListSchema.safeParse(list(1000)).success).toBe(true);
    expect(popularListSchema.safeParse(list(5000)).success).toBe(true);
    expect(parsePopular(list(1000, 'PyPI'), 'PyPI')).not.toBeNull();
  });

  it.each([
    ['fewer than 1 000', () => list(999)],
    ['more than 5 000', () => list(5001)],
    [
      'a duplicate',
      () => {
        const l = list(1000);
        l.packages[1] = { name: 'pkg-00000', downloads: l.packages[1]?.downloads ?? 0 };
        return l;
      },
    ],
    [
      'a non-normalised name',
      () => {
        const l = list(1000);
        l.packages[0] = { name: 'Pkg-A', downloads: 2_000_000 };
        return l;
      },
    ],
    [
      'an invalid name',
      () => {
        const l = list(1000);
        l.packages[0] = { name: 'bad name', downloads: 2_000_000 };
        return l;
      },
    ],
    [
      'unsorted downloads',
      () => {
        const l = list(1000);
        l.packages.reverse();
        return l;
      },
    ],
    [
      'a negative count',
      () => {
        const l = list(1000);
        (l.packages[999] as { downloads: number }).downloads = -1;
        return l;
      },
    ],
    ['a wrong schema version', () => ({ ...list(1000), schema: 2 })],
  ])('M3-AC6.2 rejects %s', (_what, make) => {
    expect(popularListSchema.safeParse(make()).success).toBe(false);
  });

  it('M3-AC6.2 a list for another ecosystem is rejected', () => {
    expect(parsePopular(list(1000, 'npm'), 'PyPI')).toBeNull();
    expect(parsePopular('nonsense', 'npm')).toBeNull();
  });

  it('M3-AC6.1 PyPI names must be PEP 503-normalised', () => {
    const l = list(1000, 'PyPI');
    l.packages[0] = { name: 'zope.interface', downloads: 2_000_000 };
    expect(popularListSchema.safeParse(l).success).toBe(false);
    l.packages[0] = { name: 'zope-interface', downloads: 2_000_000 };
    expect(popularListSchema.safeParse(l).success).toBe(true);
  });

  it('M3-AC6.1 name rules agree with src/lockfiles/names.ts', () => {
    for (const name of ['Zope.Interface', 'a__b', 'A-B_C.d', 'requests', 'Flask_SQLAlchemy'])
      expect(normaliseForMatch('PyPI', name)).toBe(normalisePypiName(name));
    for (const name of ['left-pad', '@types/node', 'jsonstream', 'a.b', '_x']) {
      const l = list(1000);
      l.packages[0] = { name, downloads: 2_000_000 };
      expect(popularListSchema.safeParse(l).success, name).toBe(isValidNpmName(name));
    }
    expect(normaliseForMatch('npm', 'JSONStream')).toBe('jsonstream');
  });
});

describe('update-popular transform (M3-AC6.6)', () => {
  function fakeFetch(routes: (url: string) => unknown): { fetchJson: FetchJson; urls: string[] } {
    const urls: string[] = [];
    return {
      urls,
      fetchJson: (url) => {
        urls.push(url);
        return Promise.resolve(routes(url));
      },
    };
  }

  it('M3-AC6.6 PyPI: normalises, de-duplicates, keeps the top 5 000 by downloads', async () => {
    const rows = Array.from({ length: 6000 }, (_, i) => ({
      project: `Pkg_${String(i)}`,
      download_count: 10_000_000 - i,
    }));
    rows.push({ project: 'pkg-0', download_count: 5 }); // duplicate after normalisation
    const { fetchJson, urls } = fakeFetch(() => ({ last_update: 'x', rows }));
    const out = await buildPypi(fetchJson, '2026-12-13');
    expect(urls).toEqual([PYPI_SOURCE]);
    expect(out.packages).toHaveLength(MAX_POPULAR);
    expect(out.packages[0]).toEqual({ name: 'pkg-0', downloads: 10_000_000 });
    expect(out).toMatchObject({ ecosystem: 'PyPI', retrieved: '2026-12-13', period: 'last-month' });
    expect(serialisePopular(out).endsWith('}\n')).toBe(true);
  });

  it('M3-AC6.6 npm: pages the source, refreshes weekly downloads, sorts by them', async () => {
    const names = [
      ...Array.from({ length: 1200 }, (_, i) => `pkg-${String(i)}`),
      '@scope/one',
      'JSONStream',
    ];
    const { fetchJson, urls } = fakeFetch((url) => {
      if (url.startsWith(NPM_SOURCE)) {
        const page = Number(new URL(url).searchParams.get('page'));
        const size = Number(new URL(url).searchParams.get('per_page'));
        return names.slice((page - 1) * size, page * size).map((name) => ({ name }));
      }
      const tail = url.slice('https://api.npmjs.org/downloads/point/last-week/'.length);
      if (tail.startsWith('@')) return { downloads: 7, package: tail };
      const parts = tail.split(',').map(decodeURIComponent);
      if (parts.length === 1) return { downloads: 1, package: parts[0] };
      return Object.fromEntries(
        parts.map((p) => [p, p === 'pkg-5' ? null : { downloads: p.length * 1000, package: p }]),
      );
    });
    const out = await buildNpm(fetchJson, '2026-12-13');
    expect(out.ecosystem).toBe('npm');
    expect(out.period).toBe('last-week');
    expect(out.packages.map((p) => p.name)).toContain('jsonstream');
    expect(out.packages.map((p) => p.name)).toContain('@scope/one');
    expect(out.packages.map((p) => p.name)).not.toContain('pkg-5'); // no downloads data
    expect(out.packages[0]?.name).toBe('jsonstream'); // longest name → most downloads here
    expect(urls.filter((u) => u.includes(',')).every((u) => u.split(',').length <= 128)).toBe(true);
    expect(urls.some((u) => u.endsWith('/@scope/one'))).toBe(true);
  });

  it('M3-AC6.6 a result that fails the schema throws (nothing would be written)', async () => {
    const { fetchJson } = fakeFetch(() => ({
      rows: [{ project: 'only-one', download_count: 1 }],
    }));
    await expect(buildPypi(fetchJson, '2026-12-13')).rejects.toThrow();
  });

  it('M3-AC6.6 a malformed source response throws', async () => {
    const { fetchJson } = fakeFetch(() => ({ rows: 'nope' }));
    await expect(buildPypi(fetchJson, '2026-12-13')).rejects.toThrow();
  });
});
