import { describe, expect, it } from 'vitest';
import { comparePep440, parsePep440 } from '../../src/sources/versions/pep440.js';
import { compareSemver, parseSemver } from '../../src/sources/versions/semver.js';

function sign(n: number): number {
  return n < 0 ? -1 : n > 0 ? 1 : 0;
}

function semver(a: string, b: string): number {
  const x = parseSemver(a);
  const y = parseSemver(b);
  if (!x || !y) throw new Error(`invalid: ${a} / ${b}`);
  return sign(compareSemver(x, y));
}

function pep(a: string, b: string): number {
  const x = parsePep440(a);
  const y = parsePep440(b);
  if (!x || !y) throw new Error(`invalid: ${a} / ${b}`);
  return sign(comparePep440(x, y));
}

function expectAscending(ladder: string[], cmp: (a: string, b: string) => number): void {
  for (let i = 0; i < ladder.length; i++) {
    for (let j = 0; j < ladder.length; j++) {
      expect(cmp(ladder[i] ?? '', ladder[j] ?? ''), `${ladder[i]} vs ${ladder[j]}`).toBe(
        sign(i - j),
      );
    }
  }
}

describe('SemVer 2.0.0 ordering (npm)', () => {
  it('M2-AC5.3 pre-release sorts before its release', () => {
    expect(semver('4.17.21-beta.1', '4.17.21')).toBe(-1);
    expect(semver('4.17.21', '4.17.15')).toBe(1);
  });

  it('M2-AC5.3 follows the SemVer §11 precedence ladder', () => {
    expectAscending(
      [
        '1.0.0-alpha',
        '1.0.0-alpha.1',
        '1.0.0-alpha.beta',
        '1.0.0-beta',
        '1.0.0-beta.2',
        '1.0.0-beta.11',
        '1.0.0-rc.1',
        '1.0.0',
        '1.0.1',
        '1.1.0',
        '2.0.0',
        '10.0.0',
      ],
      semver,
    );
  });

  it('M2-AC5.3 ignores build metadata and handles very large numbers', () => {
    expect(semver('1.0.0+build.1', '1.0.0+build.2')).toBe(0);
    expect(semver('1.0.0', '1.0.0+x')).toBe(0);
    expect(semver('99999999999999999999.0.0', '99999999999999999998.0.0')).toBe(1);
  });

  it.each([
    '1.0',
    '1.0.0.0-x',
    'v1.0.0',
    '01.0.0',
    '1.0.0-01',
    '1.0.0-',
    '',
    ' 1.0.0',
    'x'.repeat(1025),
  ])('M2-AC5.3 rejects the invalid npm version %j', (v) => {
    expect(parseSemver(v)).toBeNull();
  });
});

describe('PEP 440 ordering (PyPI)', () => {
  it('M2-AC5.3 follows the PEP 440 ladder (local labels only break ties)', () => {
    expectAscending(
      [
        '1.0.dev1',
        '1.0a1',
        '1.0a2.dev1',
        '1.0a2',
        '1.0b1',
        '1.0rc1',
        '1.0',
        '1.0+local',
        '1.0.post1.dev1',
        '1.0.post1',
        '1.1',
      ],
      pep,
    );
  });

  it('M2-AC5.3 compares local labels segment by segment', () => {
    expect(pep('1.0+abc', '1.0.post1')).toBe(-1);
    expect(pep('1.0+a', '1.0+b')).toBe(-1);
    expect(pep('1.0+2', '1.0+10')).toBe(-1);
    expect(pep('1.0+abc', '1.0+1')).toBe(-1);
    expect(pep('1.0+1', '1.0+1.1')).toBe(-1);
  });

  it('M2-AC5.3 ignores trailing zeros and orders epochs first', () => {
    expect(pep('1.0', '1.0.0')).toBe(0);
    expect(pep('1!0.1', '2.0')).toBe(1);
    expect(pep('0!2.0', '2.0')).toBe(0);
  });

  it.each([
    ['1.0RC1', '1.0rc1'],
    ['1.0-post1', '1.0.post1'],
    ['1.0.post', '1.0.post0'],
    ['v1.0', '1.0'],
    ['1.0_a1', '1.0a1'],
    ['1.0alpha1', '1.0a1'],
    ['1.0c1', '1.0rc1'],
    ['1.0-1', '1.0.post1'],
    ['1.0.dev', '1.0.dev0'],
    ['1.0.REV2', '1.0.post2'],
  ])('M2-AC5.3 normalises %s like %s', (a, b) => {
    expect(pep(a, b)).toBe(0);
  });

  it.each(['1.0-foo', '', 'abc', '1.0+', '1..0', '1.0 beta', 'x'.repeat(1025)])(
    'M2-AC5.3 rejects the invalid PyPI version %j',
    (v) => {
      expect(parsePep440(v)).toBeNull();
    },
  );
});
