// FIRST EPSS (SPEC §4; M2-AC3.5). Only CVE ids are sent, in batches of at most
// 100 CVEs and 2 000 characters (the documented `cve` limit). A response whose
// `total` exceeds its rows is truncated: the missing CVEs are unknown, never "none".

import type { SourceCause } from '../types.js';
import type { Cache } from './cache.js';
import type { HttpClient } from './http.js';
import {
  epssCacheItemSchema,
  epssEnvelopeSchema,
  epssRowSchema,
  validate,
  type EpssRow,
} from './schemas.js';

const EPSS_URL = 'https://api.first.org/data/v1/epss?cve=';
const MAX_BATCH = 100;
const MAX_PARAM_CHARS = 2000;

export type EpssOutcome =
  | { status: 'scored'; row: EpssRow }
  | { status: 'none' }
  | { status: 'unknown'; code: 'epss-unavailable' | 'epss-incomplete'; cause: SourceCause };

/** Splits sorted CVEs into batches of ≤ 100 ids and ≤ 2 000 characters. */
export function batchCves(cves: readonly string[]): string[][] {
  const batches: string[][] = [];
  let current: string[] = [];
  let length = 0;
  for (const cve of cves) {
    const extra = (current.length === 0 ? 0 : 1) + cve.length;
    if (current.length > 0 && (current.length >= MAX_BATCH || length + extra > MAX_PARAM_CHARS)) {
      batches.push(current);
      current = [];
      length = 0;
    }
    length += (current.length === 0 ? 0 : 1) + cve.length;
    current.push(cve);
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

export async function loadEpss(
  http: HttpClient,
  cache: Cache,
  cves: readonly string[],
): Promise<{ results: Map<string, EpssOutcome>; date: string | null }> {
  const results = new Map<string, EpssOutcome>();
  let date: string | null = null;
  const misses: string[] = [];
  for (const cve of [...new Set(cves)].sort()) {
    const cached = await cache.get('epss', cve, epssCacheItemSchema);
    if (cached === null) misses.push(cve);
    else if ('none' in cached) results.set(cve, { status: 'none' });
    else {
      results.set(cve, { status: 'scored', row: cached });
      date ??= cached.date;
    }
  }

  await Promise.all(
    batchCves(misses).map(async (batch) => {
      const fail = (code: 'epss-unavailable' | 'epss-incomplete', cause: SourceCause) => {
        for (const cve of batch)
          if (!results.has(cve)) results.set(cve, { status: 'unknown', code, cause });
      };
      const res = await http.getJson(`${EPSS_URL}${batch.join(',')}`, epssEnvelopeSchema);
      if (!res.ok) return fail('epss-unavailable', res.cause);
      const wanted = new Set(batch);
      const rows: { raw: unknown; row: EpssRow }[] = [];
      for (const raw of res.value.data) {
        const r = validate(epssRowSchema, raw);
        if (!r.ok || !wanted.has(r.value.cve)) return fail('epss-unavailable', 'schema');
        rows.push({ raw, row: r.value });
      }
      for (const { raw, row } of rows) {
        results.set(row.cve, { status: 'scored', row });
        date ??= row.date;
        await cache.set('epss', row.cve, epssCacheItemSchema, raw);
      }
      const complete = res.value.total <= res.value.data.length;
      for (const cve of batch) {
        if (results.has(cve)) continue;
        if (complete) {
          results.set(cve, { status: 'none' });
          await cache.set('epss', cve, epssCacheItemSchema, { none: true });
        } else {
          results.set(cve, { status: 'unknown', code: 'epss-incomplete', cause: 'limit' });
        }
      }
    }),
  );
  return { results, date };
}
