// OSV.dev source (SPEC §4; design D4). querybatch for every (ecosystem, name,
// version) triple — whatever the lockfile says about origin or registry — then one
// GET /v1/vulns/{id} per distinct advisory id. Returns raw outcomes; lookup.ts
// turns failures into diagnostics with change keys. Nothing is dropped silently.

import { normalisePypiName } from '../lockfiles/names.js';
import type { EcosystemId, SourceCause } from '../types.js';
import type { Cache } from './cache.js';
import type { HttpClient } from './http.js';
import {
  ADVISORY_ID,
  osvQueryBatchSchema,
  osvQueryResultSchema,
  osvRecordSchema,
  type OsvAffected,
  type OsvRecord,
} from './schemas.js';

const QUERYBATCH_URL = 'https://api.osv.dev/v1/querybatch';
const VULN_URL = 'https://api.osv.dev/v1/vulns/';
const MAX_QUERIES = 1000;
const MAX_PAGES = 10;
export const MAX_ADVISORIES = 2000;

export interface Triple {
  ecosystem: EcosystemId;
  name: string;
  version: string;
}

export interface VulnRef {
  id: string;
  modified: string;
}

export interface QueryOutcome {
  ids: VulnRef[];
  complete: boolean;
  failure?: { code: 'osv-unavailable' | 'osv-incomplete'; cause: SourceCause };
}

export type RecordOutcome = OsvRecord | { failed: SourceCause | 'mismatch' };

export const tripleKey = (t: Triple): string => `${t.ecosystem}\u0000${t.name}\u0000${t.version}`;

interface Pending {
  triple: Triple;
  ids: Map<string, VulnRef>;
  token?: string;
  pages: number;
}

function addIds(p: Pending, vulns: readonly VulnRef[] | undefined): void {
  for (const v of vulns ?? [])
    if (!p.ids.has(v.id)) p.ids.set(v.id, { id: v.id, modified: v.modified });
}

/** Queries every distinct triple (M2-AC2.1 – M2-AC2.4). */
export async function queryAll(
  http: HttpClient,
  cache: Cache,
  triples: readonly Triple[],
): Promise<Map<string, QueryOutcome>> {
  const out = new Map<string, QueryOutcome>();
  const misses: Pending[] = [];
  const seen = new Set<string>();
  for (const triple of triples) {
    const key = tripleKey(triple);
    if (seen.has(key)) continue;
    seen.add(key);
    const cached = await cache.get('osvq', key, osvQueryResultSchema);
    if (cached !== null && cached.next_page_token === undefined) {
      out.set(key, {
        ids: (cached.vulns ?? []).map((v) => ({ id: v.id, modified: v.modified })),
        complete: true,
      });
    } else {
      misses.push({ triple, ids: new Map(), pages: 0 });
    }
  }

  let round = misses;
  while (round.length > 0) {
    const chunks: Pending[][] = [];
    for (let i = 0; i < round.length; i += MAX_QUERIES)
      chunks.push(round.slice(i, i + MAX_QUERIES));
    const next: Pending[] = [];
    await Promise.all(
      chunks.map(async (chunk) => {
        const body = {
          queries: chunk.map((p) => ({
            package: { ecosystem: p.triple.ecosystem, name: p.triple.name },
            version: p.triple.version,
            ...(p.token === undefined ? {} : { page_token: p.token }),
          })),
        };
        const res = await http.postJson(QUERYBATCH_URL, body, osvQueryBatchSchema);
        const fail = (code: 'osv-unavailable' | 'osv-incomplete', cause: SourceCause) => {
          for (const p of chunk)
            out.set(tripleKey(p.triple), {
              ids: [...p.ids.values()],
              complete: false,
              failure: { code, cause },
            });
        };
        if (!res.ok) return fail('osv-unavailable', res.cause);
        if (res.value.results.length !== chunk.length) return fail('osv-incomplete', 'schema');
        for (const [i, p] of chunk.entries()) {
          const result = res.value.results[i] ?? {};
          addIds(p, result.vulns);
          p.pages += 1;
          const key = tripleKey(p.triple);
          if (result.next_page_token === undefined) {
            const ids = [...p.ids.values()];
            out.set(key, { ids, complete: true });
            await cache.set('osvq', key, osvQueryResultSchema, { vulns: ids });
          } else if (p.pages >= MAX_PAGES) {
            out.set(key, {
              ids: [...p.ids.values()],
              complete: false,
              failure: { code: 'osv-incomplete', cause: 'limit' },
            });
          } else {
            p.token = result.next_page_token;
            next.push(p);
          }
        }
      }),
    );
    round = next;
  }
  return out;
}

/**
 * Fetches each distinct advisory record once (M2-AC2.5, M2-AC2.9, M2-AC4.4). Ids
 * failing the pattern are never requested; past MAX_ADVISORIES (code-unit order)
 * ids are not fetched. Every id gets an outcome.
 */
export async function fetchRecords(
  http: HttpClient,
  cache: Cache,
  refs: readonly VulnRef[],
): Promise<Map<string, RecordOutcome>> {
  const out = new Map<string, RecordOutcome>();
  const latest = new Map<string, string>();
  for (const r of refs) if (!latest.has(r.id)) latest.set(r.id, r.modified);
  const ids = [...latest.keys()].sort();
  const valid: string[] = [];
  for (const id of ids) {
    if (!ADVISORY_ID.test(id)) out.set(id, { failed: 'invalid-id' });
    else if (valid.length >= MAX_ADVISORIES) out.set(id, { failed: 'limit' });
    else valid.push(id);
  }
  await Promise.all(
    valid.map(async (id) => {
      const modified = latest.get(id);
      const cached = await cache.get('osvr', id, osvRecordSchema);
      if (cached !== null && cached.id === id && cached.modified === modified) {
        out.set(id, cached);
        return;
      }
      const res = await http.getJson(`${VULN_URL}${encodeURIComponent(id)}`, osvRecordSchema);
      if (!res.ok) {
        out.set(id, { failed: res.cause });
      } else if (res.value.id !== id) {
        out.set(id, { failed: 'mismatch' });
      } else {
        out.set(id, res.value);
        await cache.set('osvr', id, osvRecordSchema, res.value);
      }
    }),
  );
  return out;
}

/** M2-AC2.6: withdrawn at a time not after now. */
export function isWithdrawn(record: OsvRecord, now: number): boolean {
  if (record.withdrawn === undefined) return false;
  const at = Date.parse(record.withdrawn);
  return !Number.isNaN(at) && at <= now;
}

/** M2-AC2.10: affected entries for this package (exact npm name, PEP 503 PyPI name). */
export function matchAffected(
  record: OsvRecord,
  ecosystem: EcosystemId,
  name: string,
): OsvAffected[] {
  const want = ecosystem === 'PyPI' ? normalisePypiName(name) : name;
  return (record.affected ?? []).filter((a) => {
    const pkg = a.package;
    if (pkg?.ecosystem !== ecosystem) return false;
    return (ecosystem === 'PyPI' ? normalisePypiName(pkg.name) : pkg.name) === want;
  });
}
