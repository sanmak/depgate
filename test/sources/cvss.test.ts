import { describe, expect, it } from 'vitest';
import { pickScore, scoreVector } from '../../src/sources/cvss.js';

describe('CVSS v3.x base scores', () => {
  it.each([
    // The five lodash@4.17.15 advisories (GHSA vectors, 2026-12-12).
    ['CVSS:3.1/AV:N/AC:L/PR:H/UI:N/S:U/C:H/I:H/A:H', 7.2],
    ['CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:H/A:H', 7.4],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L', 5.3],
    ['CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:H', 8.1],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:L/A:L', 6.5],
    // FIRST CVSS v3.1 specification / calculator reference values.
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 9.8],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H', 10],
    ['CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:C/C:L/I:L/A:N', 6.4],
    ['CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H', 7.8],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N', 6.1],
    ['CVSS:3.1/AV:P/AC:H/PR:H/UI:R/S:U/C:L/I:N/A:N', 1.6],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N', 0],
    ['CVSS:3.0/AV:L/AC:L/PR:L/UI:N/S:C/C:H/I:H/A:H', 8.8],
    ['CVSS:3.0/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 9.8],
    // Temporal/environmental metrics are allowed; only the base score is used.
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H/E:P/RL:O/RC:C/CR:H', 9.8],
  ])('M2-AC3.2 %s scores %d', (vector, expected) => {
    expect(scoreVector('CVSS_V3', vector)).toEqual({
      version: vector.startsWith('CVSS:3.0') ? '3.0' : '3.1',
      score: expected,
      vector,
    });
  });
});

describe('CVSS v2 base scores', () => {
  it.each([
    ['AV:N/AC:L/Au:N/C:P/I:P/A:P', 7.5],
    ['AV:N/AC:L/Au:N/C:C/I:C/A:C', 10],
    ['AV:N/AC:M/Au:N/C:N/I:P/A:N', 4.3],
    ['AV:L/AC:H/Au:M/C:N/I:N/A:N', 0],
    ['AV:N/AC:L/Au:N/C:N/I:N/A:C/E:F/RL:OF/RC:C', 7.8],
  ])('M2-AC3.2 %s scores %d', (vector, expected) => {
    expect(scoreVector('CVSS_V2', vector)).toEqual({ version: '2.0', score: expected, vector });
  });
});

describe('CVSS v4.0 scores (FIRST reference algorithm)', () => {
  // Expected values computed with FIRST's reference calculator
  // (FIRSTdotorg/cvss-v4-calculator @ c5b0d409) on 2026-12-12.
  it.each([
    ['CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N', 9.3],
    ['CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H', 10],
    ['CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:N/SC:N/SI:N/SA:N', 0],
    ['CVSS:4.0/AV:L/AC:L/AT:N/PR:L/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N', 8.5],
    ['CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:L/VA:L/SC:H/SI:H/SA:H/E:P', 6.9],
    ['CVSS:4.0/AV:N/AC:H/AT:P/PR:L/UI:A/VC:L/VI:N/VA:N/SC:N/SI:N/SA:N', 2],
    ['CVSS:4.0/AV:P/AC:H/AT:P/PR:H/UI:A/VC:L/VI:L/VA:L/SC:L/SI:L/SA:L/E:U', 0.1],
    ['CVSS:4.0/AV:A/AC:L/AT:N/PR:N/UI:P/VC:H/VI:L/VA:N/SC:N/SI:N/SA:N/E:A/CR:L/IR:H/AR:M', 5.5],
    ['CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N/MSI:S/MSA:S', 10],
    ['CVSS:4.0/AV:N/AC:L/AT:P/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N/E:U', 7.2],
  ])('M2-AC3.2 %s scores %d', (vector, expected) => {
    expect(scoreVector('CVSS_V4', vector)).toEqual({ version: '4.0', score: expected, vector });
  });
});

describe('malformed vectors', () => {
  it.each([
    ['CVSS_V3', 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:Q', 'unknown value'],
    ['CVSS_V3', 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H', 'missing base metric'],
    ['CVSS_V3', 'CVSS:3.1/AV:N/AV:L/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 'duplicate metric'],
    ['CVSS_V3', 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H/ZZ:1', 'unknown metric'],
    ['CVSS_V3', 'CVSS:2.0/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 'wrong prefix'],
    ['CVSS_V3', 'cvss:3.1/av:n/ac:l/pr:n/ui:n/s:u/c:h/i:h/a:h', 'lowercase'],
    ['CVSS_V3', 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H/', 'trailing slash'],
    ['CVSS_V4', 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N', 'missing SA'],
    ['CVSS_V4', 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 'v3 vector as v4'],
    ['CVSS_V2', 'AV:N/AC:L/Au:N/C:P/I:P', 'missing A'],
    ['CVSS_V2', 'AV:X/AC:L/Au:N/C:P/I:P/A:P', 'bad value'],
  ])('M2-AC3.3 %s %s (%s) is unparseable', (type, vector) => {
    expect(scoreVector(type, vector)).toBe('unparseable');
  });

  it('M2-AC3.2 Ubuntu and unknown types are ignored, not errors', () => {
    expect(scoreVector('Ubuntu', 'high')).toBeNull();
    expect(scoreVector('CVSS_V9', 'x')).toBeNull();
  });
});

describe('score selection within one severity list', () => {
  const v3 = { type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:H/UI:N/S:U/C:H/I:H/A:H' };
  const v4 = {
    type: 'CVSS_V4',
    score: 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N',
  };
  const v2 = { type: 'CVSS_V2', score: 'AV:N/AC:L/Au:N/C:P/I:P/A:P' };
  const badV3 = { type: 'CVSS_V3', score: 'CVSS:3.1/AV:N' };

  it('M2-AC3.2 prefers v3, then v4, then v2', () => {
    expect(pickScore([v2, v4, v3]).score?.version).toBe('3.1');
    expect(pickScore([v2, v4]).score?.version).toBe('4.0');
    expect(pickScore([v2]).score?.version).toBe('2.0');
  });

  it('M2-AC3.3 an unparseable vector falls through to the next type and is reported', () => {
    const r = pickScore([badV3, v4]);
    expect(r.score?.version).toBe('4.0');
    expect(r.unparseable).toEqual(['CVSS:3.1/AV:N']);
  });

  it('M2-AC3.3 a list with no parseable vector yields null', () => {
    expect(pickScore([badV3, { type: 'Ubuntu', score: 'medium' }])).toEqual({
      score: null,
      unparseable: ['CVSS:3.1/AV:N'],
    });
  });
});
