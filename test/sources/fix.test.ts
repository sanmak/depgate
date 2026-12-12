import { describe, expect, it } from 'vitest';
import type { OsvAffected } from '../../src/sources/schemas.js';
import {
  compareVersions,
  fixAll,
  isAffected,
  perAdvisoryFix,
} from '../../src/sources/versions/range.js';

type Event = { introduced?: string; fixed?: string; last_affected?: string; limit?: string };
const range = (type: string, ...events: Event[]) => ({ type, events });
const entry = (ranges: ReturnType<typeof range>[], versions?: string[]): OsvAffected => ({
  package: { ecosystem: 'npm', name: 'x' },
  ranges,
  ...(versions ? { versions } : {}),
});

describe('fix selection (per advisory)', () => {
  it('M2-AC5.1 takes the fixed event closing the interval that holds the current version', () => {
    const e = entry([range('SEMVER', { introduced: '0' }, { fixed: '4.17.21' })]);
    expect(perAdvisoryFix('npm', '4.17.15', [e])).toEqual({ fixed: '4.17.21', unorderable: false });
  });

  it('M2-AC5.1 sorts unsorted events first ("0" lowest, introduced before fixed on ties)', () => {
    const e = entry([
      range(
        'SEMVER',
        { fixed: '2.0.1' },
        { introduced: '2.0.0' },
        { fixed: '1.2.3' },
        { introduced: '0' },
      ),
    ]);
    expect(perAdvisoryFix('npm', '1.0.0', [e]).fixed).toBe('1.2.3');
    expect(perAdvisoryFix('npm', '2.0.0', [e]).fixed).toBe('2.0.1');
    const tie = entry([range('SEMVER', { fixed: '1.0.0' }, { introduced: '1.0.0' })]);
    // introduced and fixed at one version is an empty interval; sorting fixed first
    // would instead leave [1.0.0, ∞) open.
    expect(isAffected('npm', '1.0.0', [tie])).toBe(false);
    expect(isAffected('npm', '1.0.1', [tie])).toBe(false);
  });

  it('M2-AC5.1 picks the lowest candidate across multiple ranges and entries', () => {
    const a = entry([range('SEMVER', { introduced: '0' }, { fixed: '1.5.0' })]);
    const b = entry([range('ECOSYSTEM', { introduced: '1.0.0' }, { fixed: '1.4.0' })]);
    expect(perAdvisoryFix('npm', '1.2.0', [a, b]).fixed).toBe('1.5.0');
  });

  it('M2-AC5.2 skips a candidate that is itself affected (re-introduced range)', () => {
    const e = entry([
      range('SEMVER', { introduced: '0' }, { fixed: '1.1.0' }),
      range('SEMVER', { introduced: '1.1.0' }, { fixed: '1.3.0' }),
    ]);
    // 1.1.0 is inside the second interval, so the next candidate (1.3.0) is needed;
    // but 1.3.0 closes an interval that does not hold 1.0.0, so no valid fix.
    expect(perAdvisoryFix('npm', '1.0.0', [e]).fixed).toBeNull();
    const listed = entry([range('SEMVER', { introduced: '0' }, { fixed: '1.1.0' })], ['1.1.0']);
    expect(perAdvisoryFix('npm', '1.0.0', [listed]).fixed).toBeNull();
  });

  it.each([
    ['last_affected', range('SEMVER', { introduced: '0' }, { last_affected: '1.9.9' })],
    ['limit', range('SEMVER', { introduced: '0' }, { limit: '2.0.0' })],
    ['open-ended', range('SEMVER', { introduced: '0' })],
  ])('M2-AC5.2 an interval closed by %s has no fix', (_label, r) => {
    expect(perAdvisoryFix('npm', '1.0.0', [entry([r])]).fixed).toBeNull();
  });

  it.each([
    // The other interval ends below the fix, so only the M2-AC5.2 rule nulls it.
    ['last_affected', { last_affected: '1.2.0' }],
    ['limit', { limit: '1.2.0' }],
  ])('M2-AC5.2 no fix when another interval holding the version is closed by %s', (_label, end) => {
    const fixedRange = range('SEMVER', { introduced: '0' }, { fixed: '1.5.0' });
    const other = range('ECOSYSTEM', { introduced: '0.5.0' }, end);
    expect(perAdvisoryFix('npm', '1.0.0', [entry([fixedRange, other])]).fixed).toBeNull();
  });

  it('M2-AC5.2 a version affected only through versions[] has no fix', () => {
    const e = entry([range('SEMVER', { introduced: '5.0.0' }, { fixed: '5.0.1' })], ['1.0.0']);
    expect(isAffected('npm', '1.0.0', [e])).toBe(true);
    expect(perAdvisoryFix('npm', '1.0.0', [e]).fixed).toBeNull();
  });

  it('M2-AC5.1 ignores GIT ranges, and SEMVER ranges for PyPI', () => {
    const git = entry([range('GIT', { introduced: '0' }, { fixed: 'abc123' })]);
    expect(perAdvisoryFix('npm', '1.0.0', [git]).fixed).toBeNull();
    const semverForPypi = entry([range('SEMVER', { introduced: '0' }, { fixed: '2.0' })]);
    expect(perAdvisoryFix('PyPI', '1.0', [semverForPypi]).fixed).toBeNull();
  });

  it('M2-AC5.1 handles pre-release current and fixed values (npm)', () => {
    const e = entry([range('SEMVER', { introduced: '0' }, { fixed: '4.17.21-beta.2' })]);
    expect(perAdvisoryFix('npm', '4.17.21-beta.1', [e]).fixed).toBe('4.17.21-beta.2');
    expect(perAdvisoryFix('npm', '4.17.21-beta.3', [e]).fixed).toBeNull();
  });

  it('M2-AC5.1 handles pre-release current and fixed values (PyPI)', () => {
    const e = entry([range('ECOSYSTEM', { introduced: '0' }, { fixed: '2.0rc1' })]);
    expect(perAdvisoryFix('PyPI', '2.0b3', [e]).fixed).toBe('2.0rc1');
    expect(perAdvisoryFix('PyPI', '2.0.dev5', [e]).fixed).toBe('2.0rc1');
    expect(perAdvisoryFix('PyPI', '2.0', [e]).fixed).toBeNull();
  });

  it('M2-AC5.3 an unorderable current version or event yields null and unorderable', () => {
    const e = entry([range('SEMVER', { introduced: '0' }, { fixed: '4.17.21' })]);
    expect(perAdvisoryFix('npm', 'not-a-version', [e])).toEqual({ fixed: null, unorderable: true });
    const bad = entry([range('SEMVER', { introduced: '0' }, { fixed: 'banana' })]);
    expect(perAdvisoryFix('npm', '1.0.0', [bad])).toEqual({ fixed: null, unorderable: true });
    expect(compareVersions('npm', '1.0.0', 'x')).toBeNull();
  });
});

describe('fix-all', () => {
  const lodashLike = [
    [entry([range('SEMVER', { introduced: '3.7.0' }, { fixed: '4.17.19' })])],
    [entry([range('SEMVER', { introduced: '0' }, { fixed: '4.17.21' })])],
    [entry([range('SEMVER', { introduced: '4.0.0' }, { fixed: '4.17.21' })])],
    [entry([range('SEMVER', { introduced: '4.0.0' }, { fixed: '4.17.23' })])],
    [entry([range('SEMVER', { introduced: '4.0.0' }, { fixed: '4.18.0' })])],
  ];

  it('M2-AC5.4 is the lowest candidate no advisory affects', () => {
    expect(fixAll('npm', '4.17.15', lodashLike)).toEqual({ fixAll: '4.18.0', unorderable: false });
    expect(fixAll('npm', '4.17.20', lodashLike.slice(0, 3)).fixAll).toBe('4.17.21');
  });

  it('M2-AC5.4 is null when no candidate clears every advisory', () => {
    const open = [[entry([range('SEMVER', { introduced: '0' })])], ...lodashLike];
    expect(fixAll('npm', '4.17.15', open).fixAll).toBeNull();
  });

  it('M2-AC5.4 is null and unorderable when any version cannot be ordered', () => {
    const bad = [[entry([range('SEMVER', { introduced: '0' }, { fixed: 'banana' })])]];
    expect(fixAll('npm', '4.17.15', [...lodashLike, ...bad])).toEqual({
      fixAll: null,
      unorderable: true,
    });
  });
});
