import { describe, expect, it } from 'vitest';
import { isValidNpmName, normalisePypiName } from '../../src/lockfiles/names.js';
import {
  buildNpm,
  buildPypi,
  MAX_POPULAR,
  normaliseForMatch,
  NPM_PERIOD,
  NPM_SOURCE,
  parsePopular,
  popularListSchema,
  PYPI_SOURCE,
  serialisePopular,
  type FetchJson,
  type PopularList,
  weeklyFromMonthly,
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

  function ecosystems(
    rows: { name: string; downloads: number | null; downloads_period?: string | null }[],
  ) {
    return fakeFetch((url) => {
      expect(url.startsWith(NPM_SOURCE), url).toBe(true);
      const u = new URL(url);
      const size = Number(u.searchParams.get('per_page'));
      const page = Number(u.searchParams.get('page'));
      return rows
        .slice((page - 1) * size, page * size)
        .map((r) => ({ downloads_period: r.downloads === null ? null : 'last-month', ...r }));
    });
  }

  it('M3-AC6.6 npm: pages ecosyste.ms only and converts monthly downloads to a weekly estimate', async () => {
    const rows = [
      { name: 'JSONStream', downloads: 30_000_000 },
      { name: '@scope/one', downloads: 3_000 },
      { name: 'no-count', downloads: null },
      ...Array.from({ length: 1200 }, (_, i) => ({
        name: `pkg-${String(i)}`,
        downloads: 30_000 - i,
      })),
    ];
    const { fetchJson, urls } = ecosystems(rows);
    const out = await buildNpm(fetchJson, '2026-12-13');
    expect(out).toMatchObject({ ecosystem: 'npm', period: NPM_PERIOD, source: NPM_SOURCE });
    expect(out.packages[0]).toEqual({ name: 'jsonstream', downloads: 7_000_000 });
    expect(out.packages.find((p) => p.name === '@scope/one')).toEqual({
      name: '@scope/one',
      downloads: 700,
    });
    expect(out.packages.some((p) => p.name === 'no-count')).toBe(false); // no count: skipped
    expect(out.packages).toHaveLength(1202);
    expect(urls.every((u) => u.startsWith('https://packages.ecosyste.ms/'))).toBe(true);
    expect(urls.some((u) => u.includes('api.npmjs.org'))).toBe(false);
    expect(urls[0]).toContain('per_page=1000');
    expect(weeklyFromMonthly(30)).toBe(7);
    expect(weeklyFromMonthly(2)).toBe(0);
  });

  it('M3-AC6.6 npm: a count for any period other than last-month aborts the run', async () => {
    const rows = [
      ...Array.from({ length: 1100 }, (_, i) => ({
        name: `pkg-${String(i)}`,
        downloads: 5000 - i,
      })),
      { name: 'odd', downloads: 10, downloads_period: 'last-week' },
    ];
    await expect(buildNpm(ecosystems(rows).fetchJson, '2026-12-13')).rejects.toThrow(
      /downloads_period/,
    );
  });

  it('M3-AC6.6 npm: stops paging at an empty page', async () => {
    const rows = Array.from({ length: 1500 }, (_, i) => ({
      name: `pkg-${String(i)}`,
      downloads: 9000 - i,
    }));
    const { fetchJson, urls } = ecosystems(rows);
    const out = await buildNpm(fetchJson, '2026-12-13');
    expect(out.packages).toHaveLength(1500);
    expect(urls).toHaveLength(3); // pages 1, 2 and the empty page 3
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
