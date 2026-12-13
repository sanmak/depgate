import { describe, expect, it } from 'vitest';
import { limitFor, osaDistance } from '../../src/trust/distance.js';

/** Reference OSA without banding or early exit. */
function reference(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const row = d[i] as number[];
      const up = d[i - 1] as number[];
      row[j] = Math.min(
        (up[j] as number) + 1,
        (row[j - 1] as number) + 1,
        (up[j - 1] as number) + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        row[j] = Math.min(row[j] as number, ((d[i - 2] as number[])[j - 2] as number) + 1);
    }
  }
  return (d[a.length] as number[])[b.length] as number;
}

describe('distance (M3-AC6.3)', () => {
  it.each([
    ['requests', 'requests', 0],
    ['reqeusts', 'requests', 1], // adjacent swap counts once
    ['lodahs', 'lodash', 1],
    ['expres', 'express', 1],
    ['expresss', 'express', 1],
    ['raect', 'react', 1],
    ['crossenv', 'cross-env', 1],
    ['electorn', 'electron', 1],
    ['colours', 'colors', 1],
    ['djnago', 'django', 1],
    ['ab', 'ba', 1],
    ['ca', 'abc', 3], // OSA, not unrestricted DL (which gives 2)
  ])('M3-AC6.3 %s vs %s = %i', (a, b, d) => {
    expect(osaDistance(a, b, 5)).toBe(d);
    expect(reference(a, b)).toBe(d);
  });

  it('M3-AC6.3 returns limit + 1 once the distance must exceed the limit', () => {
    expect(osaDistance('lodash', 'react', 2)).toBe(3);
    expect(osaDistance('a', 'abcd', 2)).toBe(3); // length prefilter
    expect(osaDistance('abcdef', 'abcxyz', 2)).toBe(3); // early exit
  });

  it('M3-AC6.3 matches the reference on random pairs (within the limit or limit + 1)', () => {
    let seed = 42;
    const rand = () => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return seed / 2 ** 32;
    };
    const alphabet = 'abcde-';
    const word = () =>
      Array.from(
        { length: 1 + Math.floor(rand() * 8) },
        () => alphabet[Math.floor(rand() * alphabet.length)],
      ).join('');
    for (let k = 0; k < 2000; k++) {
      const a = word();
      const b = word();
      const ref = reference(a, b);
      expect(osaDistance(a, b, 2), `${a} ${b}`).toBe(ref <= 2 ? ref : 3);
    }
  });

  it('M3-AC6.3 the limit is 1 when the shorter name has at most 4 characters', () => {
    expect(limitFor('ms', 'mz')).toBe(1);
    expect(limitFor('idna', 'idnaa')).toBe(1);
    expect(limitFor('react', 'raect')).toBe(2);
    expect(limitFor('lodash', 'six')).toBe(1);
  });
});
