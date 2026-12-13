// The single HTTP client for data sources (SPEC §4, §9; M2 design D1). Every
// request: allowlisted HTTPS host, fixed headers, manual redirects re-checked,
// 10 s per attempt, 20 MiB decoded cap, 2 retries with backoff, 8 at a time,
// a per-host circuit breaker, a run-wide abort (deadline), strict JSON + zod.
// Failures are typed causes; nothing partially trusted is ever returned. M3 adds
// getJsonOrNotFound: the only way to learn "this does not exist", and only from a
// clean 404 (M3 design D5), because `not-found` blocks in M4. M4 adds getGitHubJson,
// the only method that sends a token: to api.github.com, refusing every redirect.

import * as core from '@actions/core';
import type { z } from 'zod';
import { sanitizeForLog } from '../report/sanitize.js';
import type { SourceCause } from '../types.js';
import { platformFetch, send, type SendInit } from './transport.js';

/** Every host depgate may contact (M2 to M4). README "Network access" lists the same set (test-enforced). */
export const ALLOWED_HOSTS: ReadonlySet<string> = Object.freeze(
  new Set([
    'api.osv.dev',
    'api.first.org',
    'www.cisa.gov',
    'registry.npmjs.org',
    'api.npmjs.org',
    'pypi.org',
    'api.github.com',
  ]),
);

/**
 * The exact body a registry endpoint returns for "does not exist" (M3 design D5),
 * confirmed from recorded responses: a JSON object with one key and one exact
 * string value, or (npm's missing-version answer) one exact JSON string. null = no
 * confirmed signature, so the endpoint can never produce notFound (safe default).
 */
export type NotFoundSignature = { key: string; value: string } | { string: string } | null;

/** Largest 404 body considered for a not-found signature match. */
const MAX_NOT_FOUND_BYTES = 4096;

const ATTEMPT_TIMEOUT_MS = 10_000;
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_RETRIES = 2;
const BASE_BACKOFF_MS = 500;
const MAX_RETRY_AFTER_MS = 10_000;
const MAX_CONCURRENT = 8;
const MAX_REDIRECTS = 3;
const BREAKER_THRESHOLD = 5;
const GITHUB_ORIGIN = 'https://api.github.com';
const GITHUB_API_VERSION = '2026-03-10';
const FIXED_HEADERS = { Accept: 'application/json', 'User-Agent': 'depgate' } as const;

export type HttpResult<T> = { ok: true; value: T } | { ok: false; cause: SourceCause };
export type HttpLookupResult<T> = HttpResult<T> | { ok: false; notFound: true };

export interface HttpDeps {
  fetch: typeof fetch;
  now: () => number;
  random: () => number;
  sleep: (ms: number) => Promise<void>;
  /** Debug line sink; null disables. Default: core.debug when core.isDebug(). */
  debug: ((line: string) => void) | null;
}

export interface HttpClient {
  getJson<S extends z.ZodType>(url: string, schema: S): Promise<HttpResult<z.output<S>>>;
  postJson<S extends z.ZodType>(
    url: string,
    body: unknown,
    schema: S,
  ): Promise<HttpResult<z.output<S>>>;
  /** GET that may answer notFound, only for a clean 404 matching `notFound` (M3 D5). */
  getJsonOrNotFound<S extends z.ZodType>(
    url: string,
    schema: S,
    notFound: NotFoundSignature,
  ): Promise<HttpLookupResult<z.output<S>>>;
  /**
   * Authenticated GET on api.github.com (M4 design D11). `path` starts with `/`. Any
   * redirect is refused, because the redirect loop would carry the token along.
   */
  getGitHubJson<S extends z.ZodType>(
    path: string,
    token: string,
    schema: S,
  ): Promise<HttpResult<z.output<S>>>;
  /** Aborts in-flight requests and fails all later ones with cause `deadline`. */
  abortAll(): void;
}

type UrlCheck = { ok: true; url: URL } | { ok: false; cause: 'not-https' | 'host-refused' };

/** M2-AC1.2: HTTPS, allowlisted host, no credentials, default port. */
export function checkUrl(raw: string | URL, base?: URL): UrlCheck {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return { ok: false, cause: 'host-refused' };
  }
  if (url.protocol !== 'https:') return { ok: false, cause: 'not-https' };
  if (
    url.username !== '' ||
    url.password !== '' ||
    url.port !== '' ||
    !ALLOWED_HOSTS.has(url.hostname)
  ) {
    return { ok: false, cause: 'host-refused' };
  }
  return { ok: true, url };
}

const JSON_TYPE = /^application\/json\s*(;|$)/i;
const httpCause = (status: number): SourceCause => `http-${status}`;
const RETRYABLE_STATUS = (s: number) => s === 408 || s === 429 || s >= 500;

function retryAfterMs(header: string | null, now: number): number | null {
  if (header === null) return null;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const at = Date.parse(trimmed);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

class Semaphore {
  private active = 0;
  private readonly waiting: (() => void)[] = [];
  constructor(private readonly limit: number) {}
  async acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active += 1;
      return;
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve));
  }
  release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.active -= 1;
  }
}

type Attempt =
  | { ok: true; value: unknown; status: number; bytes: number }
  | {
      ok: false;
      cause: SourceCause;
      retryable: boolean;
      retryAfter: number | null;
      countsForBreaker: boolean;
      /** Set only for a 404 answered at hop 0 with a body of at most 4 KiB. */
      notFoundBody?: { contentType: string | null; body: Uint8Array };
    };

/** M3 design D5 conditions 3–4: JSON content type and a body that is exactly the signature. */
export function matchesNotFound(
  signature: NotFoundSignature,
  contentType: string | null,
  body: Uint8Array,
): boolean {
  if (signature === null || body.byteLength > MAX_NOT_FOUND_BYTES) return false;
  if (!JSON_TYPE.test(contentType ?? '')) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
  } catch {
    return false;
  }
  if ('string' in signature) return parsed === signature.string;
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false;
  const keys = Object.keys(parsed);
  return (
    keys.length === 1 &&
    keys[0] === signature.key &&
    (parsed as Record<string, unknown>)[signature.key] === signature.value
  );
}

export function createHttpClient(partial: Partial<HttpDeps> = {}): HttpClient {
  const deps: HttpDeps = {
    fetch: partial.fetch ?? platformFetch,
    now: partial.now ?? Date.now,
    random: partial.random ?? Math.random,
    sleep:
      partial.sleep ??
      ((ms) =>
        new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(t);
            run.signal.removeEventListener('abort', done);
            resolve();
          };
          const t = setTimeout(done, ms);
          run.signal.addEventListener('abort', done, { once: true });
        })),
    debug:
      partial.debug === undefined ? (core.isDebug() ? (l) => core.debug(l) : null) : partial.debug,
  };
  const run = new AbortController();
  const slots = new Semaphore(MAX_CONCURRENT);
  const failures = new Map<string, number>();

  function log(
    method: string,
    url: URL,
    outcome: string,
    started: number,
    bytes: number,
    attempt: number,
  ): void {
    deps.debug?.(
      `depgate: http ${method} ${url.hostname} ${sanitizeForLog(url.pathname)} ${outcome} ${String(Math.round(deps.now() - started))}ms ${String(bytes)}B attempt ${String(attempt)}`,
    );
  }

  async function attemptOnce<S extends z.ZodType>(
    url: URL,
    init: SendInit,
    schema: S,
    attempt: number,
  ): Promise<Attempt> {
    await slots.acquire();
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, ATTEMPT_TIMEOUT_MS);
    const onRunAbort = () => controller.abort();
    run.signal.addEventListener('abort', onRunAbort, { once: true });
    if (run.signal.aborted) controller.abort();
    const started = deps.now();
    let current = url;
    let request = init;
    try {
      for (let hop = 0; ; hop++) {
        const res = await send(deps.fetch, current, request, {
          signal: controller.signal,
          maxBytes: MAX_BYTES,
        });
        if (res.kind === 'failure') {
          const cause: SourceCause =
            res.cause === 'aborted'
              ? run.signal.aborted
                ? 'deadline'
                : timedOut
                  ? 'timeout'
                  : 'network'
              : res.cause;
          log(init.method, current, cause, started, 0, attempt);
          const retryable = cause === 'network' || cause === 'timeout';
          return { ok: false, cause, retryable, retryAfter: null, countsForBreaker: retryable };
        }
        const { status } = res;
        if ([301, 302, 303, 307, 308].includes(status)) {
          log(init.method, current, String(status), started, 0, attempt);
          const location = res.headers.get('location');
          const next =
            location === null || 'Authorization' in request.headers
              ? null
              : checkUrl(location, current);
          if (next === null || !next.ok || hop + 1 > MAX_REDIRECTS) {
            return {
              ok: false,
              cause: 'redirect-refused',
              retryable: false,
              retryAfter: null,
              countsForBreaker: false,
            };
          }
          current = next.url;
          if (status === 301 || status === 302 || status === 303) {
            request = { method: 'GET', headers: { ...FIXED_HEADERS } };
          }
          continue;
        }
        log(init.method, current, String(status), started, res.body.byteLength, attempt);
        if (status < 200 || status >= 300) {
          const retryable = RETRYABLE_STATUS(status);
          return {
            ok: false,
            cause: httpCause(status),
            retryable,
            retryAfter: retryable ? retryAfterMs(res.headers.get('retry-after'), deps.now()) : null,
            countsForBreaker: retryable,
            ...(status === 404 && hop === 0 && res.body.byteLength <= MAX_NOT_FOUND_BYTES
              ? { notFoundBody: { contentType: res.headers.get('content-type'), body: res.body } }
              : {}),
          };
        }
        if (!JSON_TYPE.test(res.headers.get('content-type') ?? '')) {
          return {
            ok: false,
            cause: 'content-type',
            retryable: false,
            retryAfter: null,
            countsForBreaker: false,
          };
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(res.body));
        } catch {
          return {
            ok: false,
            cause: 'invalid-json',
            retryable: false,
            retryAfter: null,
            countsForBreaker: false,
          };
        }
        const checked = schema.safeParse(parsed);
        if (!checked.success) {
          return {
            ok: false,
            cause: 'schema',
            retryable: false,
            retryAfter: null,
            countsForBreaker: false,
          };
        }
        return { ok: true, value: checked.data, status, bytes: res.body.byteLength };
      }
    } finally {
      clearTimeout(timer);
      run.signal.removeEventListener('abort', onRunAbort);
      slots.release();
    }
  }

  async function request<S extends z.ZodType>(
    raw: string,
    init: SendInit,
    schema: S,
    notFound: NotFoundSignature = null,
  ): Promise<HttpLookupResult<z.output<S>>> {
    const checked = checkUrl(raw);
    if (!checked.ok) return { ok: false, cause: checked.cause };
    const host = checked.url.hostname;
    let last: SourceCause | null = null;
    for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt++) {
      if (run.signal.aborted) return { ok: false, cause: 'deadline' };
      if ((failures.get(host) ?? 0) >= BREAKER_THRESHOLD)
        return { ok: false, cause: last ?? 'circuit-open' };
      const result = await attemptOnce(checked.url, init, schema, attempt);
      if (result.ok) {
        failures.set(host, 0);
        return { ok: true, value: result.value as z.output<S> };
      }
      last = result.cause;
      if (
        result.notFoundBody !== undefined &&
        matchesNotFound(notFound, result.notFoundBody.contentType, result.notFoundBody.body)
      ) {
        return { ok: false, notFound: true };
      }
      if (result.countsForBreaker) failures.set(host, (failures.get(host) ?? 0) + 1);
      if (!result.retryable || attempt > MAX_RETRIES) break;
      let delay = BASE_BACKOFF_MS * 2 ** (attempt - 1) * (0.8 + 0.4 * deps.random());
      if (result.retryAfter !== null) {
        if (result.retryAfter > MAX_RETRY_AFTER_MS) break;
        delay = result.retryAfter;
      }
      await deps.sleep(Math.round(delay));
    }
    return { ok: false, cause: run.signal.aborted ? 'deadline' : (last ?? 'network') };
  }

  /** getJson/postJson pass no signature, so request() can only return HttpResult. */
  const plain = <T>(r: HttpLookupResult<T>): HttpResult<T> =>
    'notFound' in r ? { ok: false, cause: 'internal' } : r;

  return {
    getJson: async (url, schema) =>
      plain(await request(url, { method: 'GET', headers: { ...FIXED_HEADERS } }, schema)),
    getJsonOrNotFound: (url, schema, notFound) =>
      request(url, { method: 'GET', headers: { ...FIXED_HEADERS } }, schema, notFound),
    postJson: async (url, body, schema) =>
      plain(
        await request(
          url,
          {
            method: 'POST',
            headers: { ...FIXED_HEADERS, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          },
          schema,
        ),
      ),
    getGitHubJson: async (path, token, schema) => {
      const url = URL.parse(path, GITHUB_ORIGIN);
      if (!path.startsWith('/') || url?.origin !== GITHUB_ORIGIN)
        return { ok: false, cause: 'host-refused' };
      return plain(
        await request(
          url.href,
          {
            method: 'GET',
            headers: {
              ...FIXED_HEADERS,
              Accept: 'application/vnd.github+json',
              'X-GitHub-Api-Version': GITHUB_API_VERSION,
              Authorization: `Bearer ${token}`,
            },
          },
          schema,
        ),
      );
    },
    abortAll: () => run.abort(),
  };
}
