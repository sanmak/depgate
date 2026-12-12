import { describe, expect, it } from 'vitest';
import { compareVersions, diffLockfile, pickPreviousVersion } from '../../src/lockfiles/diff.js';
import type { ResolvedPackage } from '../../src/types.js';

function pkg(name: string, version: string, extra: Partial<ResolvedPackage> = {}): ResolvedPackage {
  return {
    name,
    version,
    direct: false,
    scope: 'runtime',
    origin: 'registry',
    registry: null,
    ...extra,
  };
}

const LF = 'package-lock.json';
const diff = (base: ResolvedPackage[] | 'unavailable', head: ResolvedPackage[]) =>
  diffLockfile(LF, 'npm', base, head);

describe('diffLockfile', () => {
  it('AC4.1 reports a package whose name is new as added', () => {
    expect(
      diff([pkg('a', '1.0.0')], [pkg('a', '1.0.0'), pkg('b', '2.0.0', { direct: true })]),
    ).toEqual([
      {
        pkg: { ecosystem: 'npm', name: 'b', version: '2.0.0' },
        kind: 'added',
        direct: true,
        lockfile: LF,
        scope: 'runtime',
        origin: 'registry',
        registry: null,
      },
    ]);
  });

  it('AC4.2 reports a new version of an existing name as changed with previousVersion', () => {
    const [change] = diff([pkg('lodash', '4.17.21')], [pkg('lodash', '4.17.23')]);
    expect(change).toMatchObject({
      kind: 'changed',
      previousVersion: '4.17.21',
      pkg: { version: '4.17.23' },
    });
  });

  it('AC4.2 picks the highest lower base version when base holds several', () => {
    const [change] = diff(
      [pkg('x', '1.0.0'), pkg('x', '3.0.0'), pkg('x', '2.5.0')],
      [pkg('x', '1.0.0'), pkg('x', '3.0.0'), pkg('x', '2.9.0')],
    );
    expect(change).toMatchObject({
      kind: 'changed',
      previousVersion: '2.5.0',
      pkg: { version: '2.9.0' },
    });
  });

  it('AC4.2 falls back to the highest base version for a downgrade to a new version', () => {
    const [change] = diff([pkg('x', '2.0.0'), pkg('x', '3.0.0')], [pkg('x', '1.5.0')]);
    expect(change?.previousVersion).toBe('3.0.0');
  });

  it('AC4.3 does not report a version already on base, even if moved, now direct or rescoped', () => {
    const base = [pkg('lodash', '4.17.15', { direct: false, scope: 'development' })];
    const head = [pkg('lodash', '4.17.15', { direct: true, scope: 'runtime' })];
    expect(diff(base, head)).toEqual([]);
  });

  it.each([
    ['registry → git', { origin: 'git' as const }],
    ['public → custom registry', { registry: 'https://npm.corp' }],
  ])(
    'AC4.3 a same-version source swap (%s) is reported as changed with the previous source',
    (_label, extra) => {
      const [change] = diff([pkg('lodash', '4.17.21')], [pkg('lodash', '4.17.21', extra)]);
      expect(change).toMatchObject({
        kind: 'changed',
        previousVersion: '4.17.21',
        previousSource: { origin: 'registry', registry: null },
      });
    },
  );

  it('AC4.3 a vulnerable package already on base is not reported when another package changes', () => {
    const base = [pkg('lodash', '4.17.15'), pkg('left-pad', '1.0.0')];
    const head = [pkg('lodash', '4.17.15'), pkg('left-pad', '1.1.0')];
    expect(diff(base, head).map((c) => c.pkg.name)).toEqual(['left-pad']);
  });

  it('AC4.4 merges duplicate occurrences: direct if any, strongest scope, first origin', () => {
    const head = [
      pkg('x', '1.0.0', { direct: false, scope: 'unknown', origin: 'git' }),
      pkg('x', '1.0.0', { direct: true, scope: 'development', origin: 'registry' }),
      pkg('x', '1.0.0', { scope: 'runtime' }),
    ];
    expect(diff([], head)).toEqual([
      expect.objectContaining({ direct: true, scope: 'runtime', origin: 'git', kind: 'added' }),
    ]);
  });

  it('AC4.4 development beats unknown', () => {
    const head = [
      pkg('x', '1.0.0', { scope: 'unknown' }),
      pkg('x', '1.0.0', { scope: 'development' }),
    ];
    expect(diff([], head)[0]?.scope).toBe('development');
  });

  it('AC4.5 does not report removed packages or a downgrade to a version already on base', () => {
    expect(
      diff([pkg('a', '1.0.0'), pkg('b', '2.0.0'), pkg('b', '1.0.0')], [pkg('b', '1.0.0')]),
    ).toEqual([]);
  });

  it('AC4.5 sorts by name then version in code-unit order', () => {
    const head = [pkg('b', '1.0.0'), pkg('B', '1.0.0'), pkg('a', '2.0.0'), pkg('a', '10.0.0')];
    expect(diff([], head).map((c) => `${c.pkg.name}@${c.pkg.version}`)).toEqual([
      'B@1.0.0',
      'a@10.0.0',
      'a@2.0.0',
      'b@1.0.0',
    ]);
  });

  it('AC4.6 an unavailable base reports every head package as added with baselineUnavailable', () => {
    expect(diff('unavailable', [pkg('a', '1.0.0'), pkg('b', '1.0.0')])).toEqual([
      expect.objectContaining({
        kind: 'added',
        baselineUnavailable: true,
        pkg: expect.objectContaining({ name: 'a' }) as unknown,
      }),
      expect.objectContaining({
        kind: 'added',
        baselineUnavailable: true,
        pkg: expect.objectContaining({ name: 'b' }) as unknown,
      }),
    ]);
  });

  it('AC1.5 an empty base reports additions without baselineUnavailable', () => {
    const [change] = diff([], [pkg('a', '1.0.0')]);
    expect(change).not.toHaveProperty('baselineUnavailable');
  });
});

describe('compareVersions (D10)', () => {
  it.each([
    ['1.2.10', '1.2.9', 1],
    ['1.0.0-rc.1', '1.0.0', -1],
    ['1.0rc1', '1.0', -1],
    ['1.0.post1', '1.0', 1],
    ['1.0.dev1', '1.0a1', -1],
    ['2.0', '2.0.0', -1],
    ['4.17.15', '4.17.21', -1],
    ['1.0.0', '1.0.0', 0],
  ])('%s vs %s → %i', (a, b, sign) => {
    expect(Math.sign(compareVersions(a, b))).toBe(sign);
    expect(Math.sign(compareVersions(b, a)) || 0).toBe(-sign || 0);
  });

  it('orders non-numeric versions without throwing', () => {
    expect(Math.sign(compareVersions('abc', 'abd'))).toBe(-1);
  });
});

describe('pickPreviousVersion', () => {
  it('returns the highest version below the new one', () => {
    expect(pickPreviousVersion(['1.0.0', '2.0.0', '3.0.0'], '2.5.0')).toBe('2.0.0');
  });

  it('returns the highest version when none is lower', () => {
    expect(pickPreviousVersion(['3.0.0', '2.0.0'], '1.0.0')).toBe('3.0.0');
  });
});

describe('diffLockfile — dual sources (M1b evaluation F3)', () => {
  it('AC4.3 a head that adds a git copy of a version already on base from the registry reports the swap', () => {
    const changes = diff(
      [pkg('x', '1.0.0')],
      [pkg('x', '1.0.0'), pkg('x', '1.0.0', { origin: 'git' })],
    );
    expect(changes).toEqual([
      expect.objectContaining({
        kind: 'changed',
        origin: 'git',
        previousSource: { origin: 'registry', registry: null },
      }),
    ]);
  });

  it('AC4.3 the same two sources on both sides report nothing', () => {
    const both = [pkg('x', '1.0.0'), pkg('x', '1.0.0', { origin: 'git' })];
    expect(diff(both, both)).toEqual([]);
  });
});
