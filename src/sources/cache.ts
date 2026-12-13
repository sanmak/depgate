// Cache for public API responses (SPEC §4 TTLs, §9 cache integrity; design D3).
// Entries are keyed per source, UTC date and the SHA-256 of a canonical request
// identity, and every read is revalidated with the same zod schema as the live
// response. M2 ships only an in-run memory store: a persistent store needs its
// own trust boundary (M6), because other steps in a PR workflow run PR code and
// could write a well-formed lie that validation cannot detect.

import { createHash } from 'node:crypto';
import type { z } from 'zod';
import type { SourceCause, SourceDiagnostic } from '../types.js';
import { sourceDiagnostic } from './diagnostics.js';

/** M2: osvq, osvr, kev, epss. M3 (24 h, SPEC §4): npm packument projection, npm version
 * manifest, npm downloads, PyPI project projection, PyPI release, PyPI provenance. */
export type CacheSource =
  | 'osvq'
  | 'osvr'
  | 'kev'
  | 'epss'
  | 'npm'
  | 'npmv'
  | 'npmdl'
  | 'pypi'
  | 'pypiv'
  | 'pypiprov';

const HOUR = 3_600_000;
export const TTL_MS: Readonly<Record<CacheSource, number>> = Object.freeze({
  osvq: 6 * HOUR,
  osvr: 6 * HOUR,
  kev: 24 * HOUR,
  epss: 24 * HOUR,
  npm: 24 * HOUR,
  npmv: 24 * HOUR,
  npmdl: 24 * HOUR,
  pypi: 24 * HOUR,
  pypiv: 24 * HOUR,
  pypiprov: 24 * HOUR,
});

export interface CacheStore {
  get(key: string): Promise<string | null>;
  set(key: string, text: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export class MemoryStore implements CacheStore {
  private readonly map = new Map<string, string>();
  get(key: string): Promise<string | null> {
    return Promise.resolve(this.map.get(key) ?? null);
  }
  set(key: string, text: string): Promise<void> {
    this.map.set(key, text);
    return Promise.resolve();
  }
  delete(key: string): Promise<void> {
    this.map.delete(key);
    return Promise.resolve();
  }
}

/** `<source>-<YYYY-MM-DD UTC>-<sha256 hex>`; never contains request text (M2-AC4.2). */
export function cacheKey(source: CacheSource, identity: string, now: number): string {
  const day = new Date(now).toISOString().slice(0, 10);
  const hash = createHash('sha256').update(`${source}\u0000${identity}`).digest('hex');
  return `${source}-${day}-${hash}`;
}

const ENVELOPE_VERSION = 1;

export class Cache {
  constructor(
    private readonly store: CacheStore,
    private readonly now: () => number,
    private readonly onRejected: (d: SourceDiagnostic) => void,
    /** Debug line sink (M2-AC1.10); null disables. Lines never carry the identity. */
    private readonly debug: ((line: string) => void) | null = null,
  ) {}

  /** The validated payload, or null on a miss or a rejected entry (M2-AC4.3). */
  async get<S extends z.ZodType>(
    source: CacheSource,
    identity: string,
    schema: S,
  ): Promise<z.output<S> | null> {
    const now = this.now();
    const key = cacheKey(source, identity, now);
    const text = await this.store.get(key);
    if (text === null) {
      this.debug?.(`depgate: cache miss ${source}`);
      return null;
    }
    const reject = async (cause: SourceCause): Promise<null> => {
      this.debug?.(`depgate: cache miss ${source} (rejected: ${cause})`);
      await this.store.delete(key);
      this.onRejected(
        sourceDiagnostic(
          'cache-rejected',
          cause,
          [],
          `cached ${source} entry rejected (${cause}); refetched`,
        ),
      );
      return null;
    };
    let envelope: unknown;
    try {
      envelope = JSON.parse(text);
    } catch {
      return reject('schema');
    }
    if (typeof envelope !== 'object' || envelope === null) return reject('schema');
    const e = envelope as { v?: unknown; key?: unknown; storedAt?: unknown; payload?: unknown };
    if (e.v !== ENVELOPE_VERSION || typeof e.storedAt !== 'number' || typeof e.key !== 'string') {
      return reject('schema');
    }
    if (e.key !== key) return reject('key-mismatch');
    if (e.storedAt > now || now - e.storedAt > TTL_MS[source]) return reject('stale');
    const checked = schema.safeParse(e.payload);
    if (!checked.success) return reject('schema');
    this.debug?.(`depgate: cache hit ${source}`);
    return checked.data;
  }

  /** Stores the raw live payload, only if it passes the same schema (M2-AC4.5). */
  async set<S extends z.ZodType>(
    source: CacheSource,
    identity: string,
    schema: S,
    payload: unknown,
  ): Promise<void> {
    if (!schema.safeParse(payload).success) return;
    const now = this.now();
    const key = cacheKey(source, identity, now);
    await this.store.set(key, JSON.stringify({ v: ENVELOPE_VERSION, key, storedAt: now, payload }));
  }
}
