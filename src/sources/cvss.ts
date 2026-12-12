// CVSS scoring from OSV severity vectors (design D6). Built, not installed:
// v3.0/v3.1 and v2 base scores by their specification formulas, v4.0 by FIRST's
// reference macrovector algorithm (data in cvss4-table.ts). Pure.

import type { CvssScore } from '../types.js';
import { CVSS4_LOOKUP, CVSS4_MAX_COMPOSED, CVSS4_MAX_SEVERITY } from './cvss4-table.js';

type Metrics = Map<string, string>;
type Spec = Readonly<Record<string, readonly string[]>>;

/**
 * Parses `K:V/K:V/…` against a metric spec. Rejects unknown metrics or values,
 * duplicates, empty parts and missing required metrics.
 */
function parseMetrics(
  parts: readonly string[],
  spec: Spec,
  required: readonly string[],
): Metrics | null {
  const out: Metrics = new Map();
  for (const part of parts) {
    const i = part.indexOf(':');
    if (i <= 0) return null;
    const key = part.slice(0, i);
    const value = part.slice(i + 1);
    const allowed = Object.hasOwn(spec, key) ? spec[key] : undefined;
    if (allowed === undefined || !allowed.includes(value) || out.has(key)) return null;
    out.set(key, value);
  }
  return required.every((k) => out.has(k)) ? out : null;
}

const get = (m: Metrics, k: string): string => m.get(k) ?? 'X';

// --- v3.x -------------------------------------------------------------------

const V3_SPEC: Spec = {
  AV: ['N', 'A', 'L', 'P'],
  AC: ['L', 'H'],
  PR: ['N', 'L', 'H'],
  UI: ['N', 'R'],
  S: ['U', 'C'],
  C: ['H', 'L', 'N'],
  I: ['H', 'L', 'N'],
  A: ['H', 'L', 'N'],
  E: ['X', 'U', 'P', 'F', 'H'],
  RL: ['X', 'O', 'T', 'W', 'U'],
  RC: ['X', 'U', 'R', 'C'],
  CR: ['X', 'L', 'M', 'H'],
  IR: ['X', 'L', 'M', 'H'],
  AR: ['X', 'L', 'M', 'H'],
  MAV: ['X', 'N', 'A', 'L', 'P'],
  MAC: ['X', 'L', 'H'],
  MPR: ['X', 'N', 'L', 'H'],
  MUI: ['X', 'N', 'R'],
  MS: ['X', 'U', 'C'],
  MC: ['X', 'N', 'L', 'H'],
  MI: ['X', 'N', 'L', 'H'],
  MA: ['X', 'N', 'L', 'H'],
};
const V3_BASE = ['AV', 'AC', 'PR', 'UI', 'S', 'C', 'I', 'A'];

/** CVSS v3.1 Roundup (spec Appendix A): avoids floating-point overshoot. */
function roundup31(x: number): number {
  const i = Math.round(x * 100_000);
  return i % 10_000 === 0 ? i / 100_000 : (Math.floor(i / 10_000) + 1) / 10;
}

function roundup30(x: number): number {
  return Math.ceil(x * 10) / 10;
}

function scoreV3(vector: string): CvssScore | null {
  const m = /^CVSS:(3\.[01])\/(.+)$/.exec(vector);
  if (!m) return null;
  const version = m[1] as '3.0' | '3.1';
  const metrics = parseMetrics((m[2] ?? '').split('/'), V3_SPEC, V3_BASE);
  if (!metrics) return null;
  const cia: Record<string, number> = { H: 0.56, L: 0.22, N: 0 };
  const changed = get(metrics, 'S') === 'C';
  const iss =
    1 -
    (1 - (cia[get(metrics, 'C')] ?? 0)) *
      (1 - (cia[get(metrics, 'I')] ?? 0)) *
      (1 - (cia[get(metrics, 'A')] ?? 0));
  const impact = changed ? 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15 : 6.42 * iss;
  const av =
    ({ N: 0.85, A: 0.62, L: 0.55, P: 0.2 } as Record<string, number>)[get(metrics, 'AV')] ?? 0;
  const ac = ({ L: 0.77, H: 0.44 } as Record<string, number>)[get(metrics, 'AC')] ?? 0;
  const prTable: Record<string, number> = changed
    ? { N: 0.85, L: 0.68, H: 0.5 }
    : { N: 0.85, L: 0.62, H: 0.27 };
  const pr = prTable[get(metrics, 'PR')] ?? 0;
  const ui = ({ N: 0.85, R: 0.62 } as Record<string, number>)[get(metrics, 'UI')] ?? 0;
  const exploitability = 8.22 * av * ac * pr * ui;
  const roundup = version === '3.1' ? roundup31 : roundup30;
  const score =
    impact <= 0 ? 0 : roundup(Math.min((changed ? 1.08 : 1) * (impact + exploitability), 10));
  return { version, score, vector };
}

// --- v2 ---------------------------------------------------------------------

const V2_SPEC: Spec = {
  AV: ['L', 'A', 'N'],
  AC: ['H', 'M', 'L'],
  Au: ['M', 'S', 'N'],
  C: ['N', 'P', 'C'],
  I: ['N', 'P', 'C'],
  A: ['N', 'P', 'C'],
  E: ['U', 'POC', 'F', 'H', 'ND'],
  RL: ['OF', 'TF', 'W', 'U', 'ND'],
  RC: ['UC', 'UR', 'C', 'ND'],
  CDP: ['N', 'L', 'LM', 'MH', 'H', 'ND'],
  TD: ['N', 'L', 'M', 'H', 'ND'],
  CR: ['L', 'M', 'H', 'ND'],
  IR: ['L', 'M', 'H', 'ND'],
  AR: ['L', 'M', 'H', 'ND'],
};
const V2_BASE = ['AV', 'AC', 'Au', 'C', 'I', 'A'];

function scoreV2(vector: string): CvssScore | null {
  const metrics = parseMetrics(vector.split('/'), V2_SPEC, V2_BASE);
  if (!metrics) return null;
  const cia: Record<string, number> = { N: 0, P: 0.275, C: 0.66 };
  const impact =
    10.41 *
    (1 -
      (1 - (cia[get(metrics, 'C')] ?? 0)) *
        (1 - (cia[get(metrics, 'I')] ?? 0)) *
        (1 - (cia[get(metrics, 'A')] ?? 0)));
  const av = ({ L: 0.395, A: 0.646, N: 1 } as Record<string, number>)[get(metrics, 'AV')] ?? 0;
  const ac = ({ H: 0.35, M: 0.61, L: 0.71 } as Record<string, number>)[get(metrics, 'AC')] ?? 0;
  const au = ({ M: 0.45, S: 0.56, N: 0.704 } as Record<string, number>)[get(metrics, 'Au')] ?? 0;
  const exploitability = 20 * av * ac * au;
  const f = impact === 0 ? 0 : 1.176;
  const raw = (0.6 * impact + 0.4 * exploitability - 1.5) * f;
  const score = Math.max(0, Math.round(raw * 10 + 1e-9) / 10);
  return { version: '2.0', score, vector };
}

// --- v4.0 (FIRST reference algorithm) ----------------------------------------

const V4_SPEC: Spec = {
  AV: ['N', 'A', 'L', 'P'],
  AC: ['L', 'H'],
  AT: ['N', 'P'],
  PR: ['N', 'L', 'H'],
  UI: ['N', 'P', 'A'],
  VC: ['H', 'L', 'N'],
  VI: ['H', 'L', 'N'],
  VA: ['H', 'L', 'N'],
  SC: ['H', 'L', 'N'],
  SI: ['H', 'L', 'N'],
  SA: ['H', 'L', 'N'],
  E: ['X', 'A', 'P', 'U'],
  CR: ['X', 'H', 'M', 'L'],
  IR: ['X', 'H', 'M', 'L'],
  AR: ['X', 'H', 'M', 'L'],
  MAV: ['X', 'N', 'A', 'L', 'P'],
  MAC: ['X', 'L', 'H'],
  MAT: ['X', 'N', 'P'],
  MPR: ['X', 'N', 'L', 'H'],
  MUI: ['X', 'N', 'P', 'A'],
  MVC: ['X', 'H', 'L', 'N'],
  MVI: ['X', 'H', 'L', 'N'],
  MVA: ['X', 'H', 'L', 'N'],
  MSC: ['X', 'H', 'L', 'N'],
  MSI: ['X', 'S', 'H', 'L', 'N'],
  MSA: ['X', 'S', 'H', 'L', 'N'],
  S: ['X', 'N', 'P'],
  AU: ['X', 'N', 'Y'],
  R: ['X', 'A', 'U', 'I'],
  V: ['X', 'D', 'C'],
  RE: ['X', 'L', 'M', 'H'],
  U: ['X', 'Clear', 'Green', 'Amber', 'Red'],
};
const V4_BASE = ['AV', 'AC', 'AT', 'PR', 'UI', 'VC', 'VI', 'VA', 'SC', 'SI', 'SA'];

/** Effective value of a metric: environmental overrides and worst-case defaults. */
function eff(m: Metrics, metric: string): string {
  const selected = get(m, metric);
  if (metric === 'E' && selected === 'X') return 'A';
  if ((metric === 'CR' || metric === 'IR' || metric === 'AR') && selected === 'X') return 'H';
  const modified = m.get(`M${metric}`);
  if (modified !== undefined && modified !== 'X') return modified;
  return selected;
}

function macroVector(m: Metrics): string {
  const e = (k: string) => eff(m, k);
  const eq1 =
    e('AV') === 'N' && e('PR') === 'N' && e('UI') === 'N'
      ? 0
      : (e('AV') === 'N' || e('PR') === 'N' || e('UI') === 'N') && e('AV') !== 'P'
        ? 1
        : 2;
  const eq2 = e('AC') === 'L' && e('AT') === 'N' ? 0 : 1;
  const eq3 =
    e('VC') === 'H' && e('VI') === 'H'
      ? 0
      : e('VC') === 'H' || e('VI') === 'H' || e('VA') === 'H'
        ? 1
        : 2;
  const eq4 =
    e('MSI') === 'S' || e('MSA') === 'S'
      ? 0
      : e('SC') === 'H' || e('SI') === 'H' || e('SA') === 'H'
        ? 1
        : 2;
  const eq5 = e('E') === 'A' ? 0 : e('E') === 'P' ? 1 : 2;
  const eq6 =
    (e('CR') === 'H' && e('VC') === 'H') ||
    (e('IR') === 'H' && e('VI') === 'H') ||
    (e('AR') === 'H' && e('VA') === 'H')
      ? 0
      : 1;
  return `${eq1}${eq2}${eq3}${eq4}${eq5}${eq6}`;
}

const LEVELS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  AV: { N: 0, A: 0.1, L: 0.2, P: 0.3 },
  PR: { N: 0, L: 0.1, H: 0.2 },
  UI: { N: 0, P: 0.1, A: 0.2 },
  AC: { L: 0, H: 0.1 },
  AT: { N: 0, P: 0.1 },
  VC: { H: 0, L: 0.1, N: 0.2 },
  VI: { H: 0, L: 0.1, N: 0.2 },
  VA: { H: 0, L: 0.1, N: 0.2 },
  SC: { H: 0.1, L: 0.2, N: 0.3 },
  SI: { S: 0, H: 0.1, L: 0.2, N: 0.3 },
  SA: { S: 0, H: 0.1, L: 0.2, N: 0.3 },
  CR: { H: 0, M: 0.1, L: 0.2 },
  IR: { H: 0, M: 0.1, L: 0.2 },
  AR: { H: 0, M: 0.1, L: 0.2 },
};

const lookup = (macro: string): number =>
  Object.hasOwn(CVSS4_LOOKUP, macro) ? (CVSS4_LOOKUP[macro] ?? NaN) : NaN;

function valueIn(metric: string, vector: string): string {
  for (const part of vector.split('/')) {
    const [k, v] = part.split(':');
    if (k === metric && v !== undefined) return v;
  }
  return 'X';
}

type MaxTable = Readonly<Record<number, readonly string[]>>;

function scoreV4(vector: string): CvssScore | null {
  const m = /^CVSS:4\.0\/(.+)$/.exec(vector);
  if (!m) return null;
  const metrics = parseMetrics((m[1] ?? '').split('/'), V4_SPEC, V4_BASE);
  if (!metrics) return null;
  const done = (score: number): CvssScore => ({ version: '4.0', score, vector });

  if (['VC', 'VI', 'VA', 'SC', 'SI', 'SA'].every((k) => eff(metrics, k) === 'N')) return done(0);

  const macro = macroVector(metrics);
  const value = lookup(macro);
  const [eq1, eq2, eq3, eq4, eq5, eq6] = [...macro].map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const at = (a: number, b: number, c: number, d: number, e: number, f: number) =>
    lookup(`${a}${b}${c}${d}${e}${f}`);

  const lowerEq1 = at(eq1 + 1, eq2, eq3, eq4, eq5, eq6);
  const lowerEq2 = at(eq1, eq2 + 1, eq3, eq4, eq5, eq6);
  let lowerEq3Eq6: number;
  if (eq3 === 0 && eq6 === 0) {
    const left = at(eq1, eq2, eq3, eq4, eq5, eq6 + 1);
    const right = at(eq1, eq2, eq3 + 1, eq4, eq5, eq6);
    lowerEq3Eq6 = left > right ? left : right;
  } else if (eq3 === 1 && eq6 === 0) {
    lowerEq3Eq6 = at(eq1, eq2, eq3, eq4, eq5, eq6 + 1);
  } else if ((eq3 === 1 || eq3 === 0) && eq6 === 1) {
    lowerEq3Eq6 = at(eq1, eq2, eq3 + 1, eq4, eq5, eq6);
  } else {
    lowerEq3Eq6 = at(eq1, eq2, eq3 + 1, eq4, eq5, eq6 + 1);
  }
  const lowerEq4 = at(eq1, eq2, eq3, eq4 + 1, eq5, eq6);
  const lowerEq5 = at(eq1, eq2, eq3, eq4, eq5 + 1, eq6);

  const mc = CVSS4_MAX_COMPOSED;
  const eq1Maxes = (mc.eq1 as MaxTable)[eq1] ?? [];
  const eq2Maxes = (mc.eq2 as MaxTable)[eq2] ?? [];
  const eq3Eq6Maxes =
    (mc.eq3 as Readonly<Record<number, Readonly<Record<string, readonly string[]>>>>)[eq3]?.[
      String(eq6)
    ] ?? [];
  const eq4Maxes = (mc.eq4 as MaxTable)[eq4] ?? [];
  const eq5Maxes = (mc.eq5 as MaxTable)[eq5] ?? [];
  const maxVectors: string[] = [];
  for (const a of eq1Maxes)
    for (const b of eq2Maxes)
      for (const c of eq3Eq6Maxes)
        for (const d of eq4Maxes) for (const e of eq5Maxes) maxVectors.push(a + b + c + d + e);

  const keys = ['AV', 'PR', 'UI', 'AC', 'AT', 'VC', 'VI', 'VA', 'SC', 'SI', 'SA', 'CR', 'IR', 'AR'];
  let dist: Record<string, number> = {};
  for (const maxVector of maxVectors) {
    dist = {};
    for (const k of keys) {
      const table = LEVELS[k] ?? {};
      dist[k] = (table[eff(metrics, k)] ?? NaN) - (table[valueIn(k, maxVector)] ?? NaN);
    }
    if (!Object.values(dist).some((d) => d < 0)) break;
  }
  const d = (k: string) => dist[k] ?? 0;
  const current = {
    eq1: d('AV') + d('PR') + d('UI'),
    eq2: d('AC') + d('AT'),
    eq3eq6: d('VC') + d('VI') + d('VA') + d('CR') + d('IR') + d('AR'),
    eq4: d('SC') + d('SI') + d('SA'),
  };
  const step = 0.1;
  const ms = CVSS4_MAX_SEVERITY;
  const maxSeverity = {
    eq1: ((ms.eq1 as Readonly<Record<number, number>>)[eq1] ?? NaN) * step,
    eq2: ((ms.eq2 as Readonly<Record<number, number>>)[eq2] ?? NaN) * step,
    eq3eq6:
      ((ms.eq3eq6 as Readonly<Record<number, Readonly<Record<number, number>>>>)[eq3]?.[eq6] ??
        NaN) * step,
    eq4: ((ms.eq4 as Readonly<Record<number, number>>)[eq4] ?? NaN) * step,
  };

  let existing = 0;
  let total = 0;
  const add = (available: number, part: number) => {
    if (Number.isNaN(available)) return;
    existing += 1;
    total += available * part;
  };
  add(value - lowerEq1, current.eq1 / maxSeverity.eq1);
  add(value - lowerEq2, current.eq2 / maxSeverity.eq2);
  add(value - lowerEq3Eq6, current.eq3eq6 / maxSeverity.eq3eq6);
  add(value - lowerEq4, current.eq4 / maxSeverity.eq4);
  add(value - lowerEq5, 0);
  const mean = existing === 0 ? 0 : total / existing;
  const score = Math.min(10, Math.max(0, value - mean));
  return done(Math.round(score * 10) / 10);
}

// --- Public API ---------------------------------------------------------------

/** null for ignored types (Ubuntu, unknown); 'unparseable' for a malformed vector. */
export function scoreVector(type: string, vector: string): CvssScore | 'unparseable' | null {
  const scorer =
    type === 'CVSS_V3'
      ? scoreV3
      : type === 'CVSS_V4'
        ? scoreV4
        : type === 'CVSS_V2'
          ? scoreV2
          : null;
  if (scorer === null) return null;
  if (vector.length > 512) return 'unparseable';
  return scorer(vector) ?? 'unparseable';
}

const PREFERENCE = ['CVSS_V3', 'CVSS_V4', 'CVSS_V2'] as const;

/**
 * The first parseable vector in v3 → v4 → v2 order (M2-AC3.2); unparseable
 * vectors are reported (M2-AC3.3) and fall through to the next type.
 */
export function pickScore(severity: readonly { type: string; score: string }[]): {
  score: CvssScore | null;
  unparseable: string[];
} {
  const unparseable: string[] = [];
  let best: CvssScore | null = null;
  for (const type of PREFERENCE) {
    for (const s of severity) {
      if (s.type !== type) continue;
      const r = scoreVector(s.type, s.score);
      if (r === 'unparseable') unparseable.push(s.score);
      else if (r !== null && best === null) best = r;
    }
  }
  return { score: best, unparseable };
}
