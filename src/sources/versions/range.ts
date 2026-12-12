// OSV range walking and fix selection (design D7). Pure.
// OSV is authoritative for *whether* a version is affected; these functions only
// find the lowest version that fixes one advisory (per-advisory fix) or every
// advisory of a change (fix-all). Anything that cannot be ordered yields null.

import type { EcosystemId } from '../../types.js';
import type { OsvAffected } from '../schemas.js';
import { comparePep440, parsePep440 } from './pep440.js';
import { compareSemver, parseSemver } from './semver.js';

type Key = object;
interface Orderer {
  parse(version: string): Key | null;
  compare(a: Key, b: Key): number;
}

const ORDERERS: Record<EcosystemId, Orderer> = {
  npm: {
    parse: parseSemver,
    compare: (a, b) => compareSemver(a as never, b as never),
  },
  PyPI: {
    parse: parsePep440,
    compare: (a, b) => comparePep440(a as never, b as never),
  },
};

/** Range types used per ecosystem (M2-AC5.1): SEMVER for npm only, ECOSYSTEM for both. */
const RANGE_TYPES: Record<EcosystemId, ReadonlySet<string>> = {
  npm: new Set(['SEMVER', 'ECOSYSTEM']),
  PyPI: new Set(['ECOSYSTEM']),
};

class Unorderable extends Error {}

/** A parsed version; LOWEST stands for OSV's "0". */
const LOWEST: unique symbol = Symbol('lowest');
type Point = Key | typeof LOWEST;

interface Interval {
  start: Point;
  end: {
    at: Key;
    inclusive: boolean;
    kind: 'fixed' | 'last_affected' | 'limit';
    raw: string;
  } | null;
}

interface Ctx {
  order: Orderer;
  parse(v: string): Key;
  cmp(a: Point, b: Point): number;
}

function context(ecosystem: EcosystemId): Ctx {
  const order = ORDERERS[ecosystem];
  const parse = (v: string): Key => {
    const k = order.parse(v);
    if (k === null) throw new Unorderable(v);
    return k;
  };
  const cmp = (a: Point, b: Point): number =>
    a === LOWEST ? (b === LOWEST ? 0 : -1) : b === LOWEST ? 1 : order.compare(a, b);
  return { order, parse, cmp };
}

type Ev = { kind: 'introduced' | 'fixed' | 'last_affected' | 'limit'; at: Point; raw: string };

function intervalsOf(
  ctx: Ctx,
  ecosystem: EcosystemId,
  entries: readonly OsvAffected[],
): Interval[] {
  const out: Interval[] = [];
  for (const entry of entries) {
    for (const range of entry.ranges ?? []) {
      if (!RANGE_TYPES[ecosystem].has(range.type)) continue;
      const events: Ev[] = [];
      for (const e of range.events) {
        if (e.introduced !== undefined)
          events.push({
            kind: 'introduced',
            at: e.introduced === '0' ? LOWEST : ctx.parse(e.introduced),
            raw: e.introduced,
          });
        else if (e.fixed !== undefined)
          events.push({ kind: 'fixed', at: ctx.parse(e.fixed), raw: e.fixed });
        else if (e.last_affected !== undefined)
          events.push({
            kind: 'last_affected',
            at: ctx.parse(e.last_affected),
            raw: e.last_affected,
          });
        else if (e.limit !== undefined && e.limit !== '*')
          events.push({ kind: 'limit', at: ctx.parse(e.limit), raw: e.limit });
      }
      // Sort by version; on ties, introduced first (an introduce-and-fix at the same
      // version still marks that version affected only if nothing closes it there).
      events.sort(
        (a, b) =>
          ctx.cmp(a.at, b.at) ||
          (a.kind === 'introduced' ? -1 : 0) - (b.kind === 'introduced' ? -1 : 0),
      );
      let start: Point | null = null;
      for (const e of events) {
        if (e.kind === 'introduced') {
          start ??= e.at;
        } else if (start !== null && e.at !== LOWEST) {
          out.push({
            start,
            end: { at: e.at, inclusive: e.kind === 'last_affected', kind: e.kind, raw: e.raw },
          });
          start = null;
        }
      }
      if (start !== null) out.push({ start, end: null });
    }
  }
  return out;
}

function inside(ctx: Ctx, v: Key, iv: Interval): boolean {
  if (ctx.cmp(v, iv.start) < 0) return false;
  if (iv.end === null) return true;
  const c = ctx.cmp(v, iv.end.at);
  return iv.end.inclusive ? c <= 0 : c < 0;
}

function listed(ctx: Ctx, v: Key, entries: readonly OsvAffected[]): boolean {
  for (const entry of entries) {
    for (const raw of entry.versions ?? []) {
      const k = ctx.order.parse(raw);
      if (k !== null && ctx.cmp(v, k) === 0) return true;
    }
  }
  return false;
}

function affectedBy(
  ctx: Ctx,
  v: Key,
  intervals: Interval[],
  entries: readonly OsvAffected[],
): boolean {
  return intervals.some((iv) => inside(ctx, v, iv)) || listed(ctx, v, entries);
}

/** null when the version or any event cannot be ordered. */
export function compareVersions(ecosystem: EcosystemId, a: string, b: string): number | null {
  const order = ORDERERS[ecosystem];
  const x = order.parse(a);
  const y = order.parse(b);
  return x === null || y === null ? null : order.compare(x, y);
}

export function isAffected(
  ecosystem: EcosystemId,
  version: string,
  entries: readonly OsvAffected[],
): boolean | null {
  try {
    const ctx = context(ecosystem);
    return affectedBy(ctx, ctx.parse(version), intervalsOf(ctx, ecosystem, entries), entries);
  } catch (error) {
    if (error instanceof Unorderable) return null;
    throw error;
  }
}

export interface FixResult {
  fixed: string | null;
  unorderable: boolean;
}

/** Lowest version above `current` that fixes this advisory (M2-AC5.1, M2-AC5.2). */
export function perAdvisoryFix(
  ecosystem: EcosystemId,
  current: string,
  entries: readonly OsvAffected[],
): FixResult {
  try {
    const ctx = context(ecosystem);
    const cur = ctx.parse(current);
    const intervals = intervalsOf(ctx, ecosystem, entries);
    const containing = intervals.filter((iv) => inside(ctx, cur, iv));
    // M2-AC5.2: no fix if any interval holding the current version is closed by
    // last_affected or limit, or is open-ended.
    if (containing.some((iv) => iv.end?.kind !== 'fixed')) {
      return { fixed: null, unorderable: false };
    }
    const candidates = containing
      .map((iv) => iv.end as NonNullable<Interval['end']>)
      .filter((end) => ctx.cmp(end.at, cur) > 0)
      .sort((a, b) => ctx.cmp(a.at, b.at));
    const fix = candidates.find((end) => !affectedBy(ctx, end.at, intervals, entries));
    return { fixed: fix?.raw ?? null, unorderable: false };
  } catch (error) {
    if (error instanceof Unorderable) return { fixed: null, unorderable: true };
    throw error;
  }
}

export interface FixAllResult {
  fixAll: string | null;
  unorderable: boolean;
}

/**
 * Lowest `fixed` value (from any group) above `current` that no group affects
 * (M2-AC5.4). Each element of `groups` is one advisory group's matched entries.
 * The caller nulls the result for incomplete data.
 */
export function fixAll(
  ecosystem: EcosystemId,
  current: string,
  groups: readonly (readonly OsvAffected[])[],
): FixAllResult {
  try {
    const ctx = context(ecosystem);
    const cur = ctx.parse(current);
    const perGroup = groups.map((entries) => ({
      entries,
      intervals: intervalsOf(ctx, ecosystem, entries),
    }));
    const candidates = perGroup
      .flatMap((g) => g.intervals.map((iv) => iv.end))
      .filter((end): end is NonNullable<Interval['end']> => end?.kind === 'fixed')
      .filter((end) => ctx.cmp(end.at, cur) > 0)
      .sort((a, b) => ctx.cmp(a.at, b.at));
    const fix = candidates.find(
      (end) => !perGroup.some((g) => affectedBy(ctx, end.at, g.intervals, g.entries)),
    );
    return { fixAll: fix?.raw ?? null, unorderable: false };
  } catch (error) {
    if (error instanceof Unorderable) return { fixAll: null, unorderable: true };
    throw error;
  }
}
