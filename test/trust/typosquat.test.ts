import { describe, expect, it } from 'vitest';
import { nearMatches, suggest, typosquat } from '../../src/trust/typosquat.js';
import { notFound } from '../../src/trust/notFound.js';
import { change, found, facts, input, NPM_POPULAR, popular, PYPI_POPULAR } from './helpers.js';

const npmAdded = (name: string, weekly: number | null = 10) =>
  input({
    change: change({ name, version: '1.0.0' }),
    pkg: found({ '1.0.0': facts() }, { weeklyDownloads: weekly }),
  });

describe('typosquat (M3-AC5.3, M3-AC6.4)', () => {
  it('M3-AC6.4 flags a near-miss of a popular name with targets ordered by distance, downloads', () => {
    expect(typosquat(npmAdded('raect'))).toEqual({
      rule: 'typosquat',
      status: 'flagged',
      evidence: {
        rule: 'typosquat',
        targets: [{ name: 'react', distance: 1, downloads: 25_000_000 }],
        candidateDownloads: 10,
      },
    });
  });

  it('M3-AC6.4 at most 3 targets; ties broken by downloads then name', () => {
    const idx = popular('npm', [
      ['abcde', 10],
      ['abcdf', 30],
      ['abcdg', 20],
      ['abcdh', 20],
    ]);
    const m = nearMatches(idx, 'abcdx');
    expect(m.map((x) => x.name)).toEqual(['abcdf', 'abcdg', 'abcdh', 'abcde']);
    const check = typosquat({ ...npmAdded('abcdx', 0), popular: idx });
    expect(
      check.status === 'flagged' &&
        check.evidence.rule === 'typosquat' &&
        check.evidence.targets.length,
    ).toBe(3);
  });

  it('M3-AC6.4 a name on the popular list is never a typosquat (react-dom vs react)', () => {
    expect(typosquat(npmAdded('react-dom', 0)).status).toBe('passed');
    expect(nearMatches(NPM_POPULAR, 'React')).toEqual([]); // exact after normalisation
  });

  it('M3-AC6.4 npm: only targets with more than 100× the candidate downloads count', () => {
    // 250 000 × 100 = 25 000 000: exactly 1 % of react is not a target.
    expect(typosquat(npmAdded('raect', 250_000)).status).toBe('passed');
    expect(typosquat(npmAdded('raect', 249_999)).status).toBe('flagged');
  });

  it('M3-AC6.4 npm: zero downloads makes every name with downloads a target', () => {
    expect(typosquat(npmAdded('lodahs', 0)).status).toBe('flagged');
  });

  it('M3-AC6.4 npm: unknown candidate downloads still flag, with candidateDownloads null', () => {
    const check = typosquat(npmAdded('expres', null));
    expect(check).toMatchObject({
      status: 'flagged',
      evidence: { candidateDownloads: null, targets: [{ name: 'express' }] },
    });
  });

  it('M3-AC6.4 PyPI: distance and the popular list only, no download condition', () => {
    const c = change({ name: 'reqeusts', version: '1.0', ecosystem: 'PyPI' });
    const check = typosquat(
      input({ change: c, pkg: found({ '1.0': facts() }, { weeklyDownloads: null }) }),
    );
    expect(check).toMatchObject({
      status: 'flagged',
      evidence: { targets: [{ name: 'requests', distance: 1 }], candidateDownloads: null },
    });
  });

  it('M3-AC6.4 short names use limit 1 (no flood around ms, six)', () => {
    expect(typosquat(npmAdded('mz', 0)).status).toBe('flagged'); // distance 1
    expect(typosquat(npmAdded('xyz', 0)).status).toBe('passed'); // distance 2 from six/ms: not a match
    const py = change({ name: 'sx', version: '1.0', ecosystem: 'PyPI' });
    expect(typosquat(input({ change: py, pkg: found({ '1.0': facts() }) })).status).toBe('flagged');
  });

  it('M3-AC6.4 scoped names compare as full names', () => {
    expect(typosquat(npmAdded('@typse/node', 0))).toMatchObject({
      status: 'flagged',
      evidence: { targets: [{ name: '@types/node', distance: 1 }] },
    });
  });

  it('M3-AC5.14 allow-listed scopes skip typosquat', () => {
    const i = npmAdded('@typse/node', 0);
    expect(typosquat({ ...i, opts: { ...i.opts, allowScopes: ['@TYPSE'] } })).toEqual({
      rule: 'typosquat',
      status: 'skipped',
      reason: 'allow-scope',
    });
  });

  it('M3-AC4.3 a private-source change still gets the name-only check', () => {
    const c = change({
      name: 'lodahs',
      version: '1.0.0',
      registry: 'https://npm.internal.example',
    });
    expect(typosquat(input({ change: c, pkg: null, skip: 'private-source' })).status).toBe(
      'flagged',
    );
  });

  it('M3-AC5.12 a package-level not-found skips typosquat (suggestions carry it instead)', () => {
    const i = input({
      change: change({ name: 'lodahs', version: '1.0.0' }),
      pkg: { status: 'not-found' },
    });
    expect(typosquat(i)).toEqual({ rule: 'typosquat', status: 'skipped', reason: 'not-found' });
    expect(notFound(i)).toMatchObject({
      status: 'flagged',
      evidence: { suggestions: [{ name: 'lodash', distance: 1 }] },
    });
  });

  it('M3-AC6.2 an invalid popular list makes typosquat unknown (schema)', () => {
    expect(typosquat({ ...npmAdded('raect'), popular: null })).toEqual({
      rule: 'typosquat',
      status: 'unknown',
      cause: 'schema',
    });
  });

  it('M3-AC5.3 typosquat applies to added packages only', () => {
    const c = change({
      name: 'raect',
      kind: 'changed',
      previousVersion: '0.9.0',
      version: '1.0.0',
    });
    expect(typosquat(input({ change: c })).status).toBe('not-applicable');
  });
});

describe('did you mean (M3-AC6.5)', () => {
  it('M3-AC6.5 reqeusts suggests requests', () => {
    expect(suggest(PYPI_POPULAR, 'reqeusts')).toEqual([
      { name: 'requests', distance: 1, downloads: 900_000_000 },
    ]);
  });

  it('M3-AC6.5 no name within the limit gives an empty list; no list gives an empty list', () => {
    expect(suggest(PYPI_POPULAR, 'totally-unrelated-name')).toEqual([]);
    expect(suggest(null, 'reqeusts')).toEqual([]);
  });

  it('M3-AC6.5 at most 3 suggestions', () => {
    const idx = popular('npm', [
      ['abcde', 4],
      ['abcdf', 3],
      ['abcdg', 2],
      ['abcdh', 1],
    ]);
    expect(suggest(idx, 'abcdx')).toHaveLength(3);
  });
});

describe('performance (M3-AC6.9)', () => {
  it('M3-AC6.9 1 000 random candidates against 5 000 names finish in under 10 s', () => {
    let seed = 7;
    const rand = () => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return seed / 2 ** 32;
    };
    const word = () =>
      Array.from({ length: 3 + Math.floor(rand() * 14) }, () =>
        'abcdefghijklmnopqrstuvwxyz-'.charAt(Math.floor(rand() * 27)),
      ).join('');
    const names = new Map<string, number>();
    while (names.size < 5000) names.set(`p${word()}`, Math.floor(rand() * 1e6));
    const idx = popular(
      'npm',
      [...names].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)),
    );
    const started = performance.now();
    for (let i = 0; i < 1000; i++) nearMatches(idx, `p${word()}`);
    expect(performance.now() - started).toBeLessThan(10_000);
  });
});
