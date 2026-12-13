// M3 design D5: only a clean 404 from a registry may produce `notFound`, because
// `not-found` blocks in M4. Every other failure must stay a typed cause.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  ALLOWED_HOSTS,
  createHttpClient,
  type HttpDeps,
  type NotFoundSignature,
} from '../../src/sources/http.js';
import {
  assertEgress,
  createFakeFetch,
  json,
  streamOf,
  type FakeFetch,
  type Handler,
} from '../support/fake-fetch.js';

const URL_NPM = 'https://registry.npmjs.org/left-pad';
const schema = z.object({ name: z.string() });
/** Test-local signature; the real constants live in src/sources/registry/schemas.ts. */
const SIG: NotFoundSignature = { key: 'error', value: 'Not found' };
const MiB = 1024 * 1024;

let fake: FakeFetch | null = null;
afterEach(() => {
  if (fake) assertEgress(fake.requests);
  fake = null;
  vi.useRealTimers();
});

function client(handler: Handler, deps: Partial<HttpDeps> = {}) {
  fake = createFakeFetch(handler);
  return createHttpClient({
    fetch: fake.fetch,
    random: () => 0.5,
    sleep: () => Promise.resolve(),
    debug: null,
    ...deps,
  });
}

const notFound = (body: string, contentType = 'application/json') =>
  new Response(body, { status: 404, headers: { 'content-type': contentType } });

describe('allowlist (M3-AC1.1)', () => {
  it('M3-AC1.1 M4-AC6.6 the allowlist is the M2 hosts, the three registries and the GitHub API', () => {
    expect([...ALLOWED_HOSTS].sort()).toEqual([
      'api.first.org',
      'api.github.com',
      'api.npmjs.org',
      'api.osv.dev',
      'pypi.org',
      'registry.npmjs.org',
      'www.cisa.gov',
    ]);
    expect(Object.isFrozen(ALLOWED_HOSTS)).toBe(true);
  });

  it.each([
    'https://registry.npmjs.org.evil.example/x',
    'https://npmjs.org/x',
    'https://registry.yarnpkg.com/x',
    'https://test.pypi.org/pypi/x/json',
    'https://files.pythonhosted.org/x',
  ])('M3-AC1.1 still refuses %s', async (url) => {
    const http = client(() => json({ name: 'x' }));
    expect(await http.getJsonOrNotFound(url, schema, SIG)).toEqual({
      ok: false,
      cause: 'host-refused',
    });
    expect(fake?.requests).toHaveLength(0);
  });
});

describe('clean 404 (M3-AC1.3)', () => {
  it('M3-AC1.3 a hop-0 404 whose JSON body is exactly the signature is notFound', async () => {
    const http = client(() => notFound('{"error":"Not found"}'));
    expect(await http.getJsonOrNotFound(URL_NPM, schema, SIG)).toEqual({
      ok: false,
      notFound: true,
    });
    expect(fake?.requests).toHaveLength(1); // 404 is not retried
  });

  it('M3-AC1.3 content-type parameters and whitespace are allowed', async () => {
    const http = client(() =>
      notFound('{ "error" : "Not found" }\n', 'application/json; charset=utf-8'),
    );
    expect(await http.getJsonOrNotFound(URL_NPM, schema, SIG)).toEqual({
      ok: false,
      notFound: true,
    });
  });

  it('M3-AC1.3 a 200 is still validated and returned', async () => {
    const http = client(() => json({ name: 'left-pad' }));
    expect(await http.getJsonOrNotFound(URL_NPM, schema, SIG)).toEqual({
      ok: true,
      value: { name: 'left-pad' },
    });
  });

  it('M3-AC1.3 a 503 then a clean 404 is notFound (the registry answered)', async () => {
    const http = client((_req, i) =>
      i === 0 ? new Response('', { status: 503 }) : notFound('{"error":"Not found"}'),
    );
    expect(await http.getJsonOrNotFound(URL_NPM, schema, SIG)).toEqual({
      ok: false,
      notFound: true,
    });
  });

  it.each([
    ['an extra key', '{"error":"Not found","x":1}', 'application/json'],
    ['another value', '{"error":"Rate limited"}', 'application/json'],
    ['a different case', '{"error":"not found"}', 'application/json'],
    ['a non-string value', '{"error":404}', 'application/json'],
    ['another key', '{"message":"Not found"}', 'application/json'],
    ['an array', '[{"error":"Not found"}]', 'application/json'],
    ['a JSON string', '"Not found"', 'application/json'],
    ['an empty body', '', 'application/json'],
    ['invalid JSON', '{"error":', 'application/json'],
    ['invalid UTF-8', '�', 'application/json'],
    ['an HTML page', '<html><h1>404 Not Found</h1></html>', 'text/html'],
    ['JSON served as text/plain', '{"error":"Not found"}', 'text/plain'],
    ['no content type', '{"error":"Not found"}', ''],
    ['a __proto__ key', '{"__proto__":{"error":"Not found"}}', 'application/json'],
  ])('M3-AC1.3 a 404 with %s is http-404, not notFound', async (_what, body, type) => {
    const http = client(() =>
      type === ''
        ? new Response(new TextEncoder().encode(body), { status: 404 })
        : body === '�'
          ? new Response(new Uint8Array([0x7b, 0xff, 0x7d]), {
              status: 404,
              headers: { 'content-type': type },
            })
          : notFound(body, type),
    );
    expect(await http.getJsonOrNotFound(URL_NPM, schema, SIG)).toEqual({
      ok: false,
      cause: 'http-404',
    });
  });

  it('M3-AC1.3 a 404 body over 4 KiB is http-404 even if it parses to the signature', async () => {
    const padded = `{"error":"Not found"}${' '.repeat(4097)}`;
    const http = client(() => notFound(padded));
    expect(await http.getJsonOrNotFound(URL_NPM, schema, SIG)).toEqual({
      ok: false,
      cause: 'http-404',
    });
  });

  it('M3-AC1.3 a 404 reached through an allowlisted redirect is http-404', async () => {
    const http = client((req) =>
      req.url.pathname === '/left-pad'
        ? new Response(null, { status: 302, headers: { location: '/other' } })
        : notFound('{"error":"Not found"}'),
    );
    expect(await http.getJsonOrNotFound(URL_NPM, schema, SIG)).toEqual({
      ok: false,
      cause: 'http-404',
    });
  });

  it('M3-AC1.3 a string signature matches only that exact JSON string', async () => {
    const STR: NotFoundSignature = { string: 'version not found: 9.9.9' };
    const ok = client(() => notFound('"version not found: 9.9.9"'));
    expect(await ok.getJsonOrNotFound(URL_NPM, schema, STR)).toEqual({ ok: false, notFound: true });
    for (const body of [
      '"version not found: 9.9.8"',
      '{"string":"version not found: 9.9.9"}',
      '"version not found: 9.9.9 "',
    ]) {
      const http = client(() => notFound(body));
      expect(await http.getJsonOrNotFound(URL_NPM, schema, STR), body).toEqual({
        ok: false,
        cause: 'http-404',
      });
    }
  });

  it('M3-AC1.3 a null signature never matches', async () => {
    const http = client(() => notFound('{"error":"Not found"}'));
    expect(await http.getJsonOrNotFound(URL_NPM, schema, null)).toEqual({
      ok: false,
      cause: 'http-404',
    });
  });

  it('M3-AC1.3 getJson never returns notFound', async () => {
    const http = client(() => notFound('{"error":"Not found"}'));
    expect(await http.getJson(URL_NPM, schema)).toEqual({ ok: false, cause: 'http-404' });
  });

  it('M3-AC1.3 a clean 404 does not count toward the circuit breaker', async () => {
    const http = client(() => notFound('{"error":"Not found"}'));
    for (let i = 0; i < 7; i++) {
      expect(await http.getJsonOrNotFound(URL_NPM, schema, SIG)).toEqual({
        ok: false,
        notFound: true,
      });
    }
    expect(fake?.requests).toHaveLength(7);
  });
});

describe('every other failure is a typed cause, never notFound (M3-AC1.4)', () => {
  const cases: [string, Handler, string][] = [
    ['a 500 after retries', () => new Response('', { status: 500 }), 'http-500'],
    ['a 502 after retries', () => new Response('', { status: 502 }), 'http-502'],
    ['a 429 after retries', () => new Response('', { status: 429 }), 'http-429'],
    ['a 408 after retries', () => new Response('', { status: 408 }), 'http-408'],
    [
      'a 403 with the signature body',
      () =>
        new Response('{"error":"Not found"}', {
          status: 403,
          headers: { 'content-type': 'application/json' },
        }),
      'http-403',
    ],
    ['a 410', () => new Response('{"error":"Not found"}', { status: 410 }), 'http-410'],
    ['a network error', () => new TypeError('fetch failed'), 'network'],
    [
      'a redirect off the allowlist',
      () => new Response(null, { status: 301, headers: { location: 'https://evil.example/x' } }),
      'redirect-refused',
    ],
    [
      'a body over 20 MiB',
      () => new Response(streamOf(MiB, 21), { headers: { 'content-type': 'application/json' } }),
      'too-large',
    ],
    [
      'a 404 body over 20 MiB',
      () =>
        new Response(streamOf(MiB, 21), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        }),
      'too-large',
    ],
    ['a 200 HTML page', () => new Response('<html></html>', { status: 200 }), 'content-type'],
    [
      'invalid JSON',
      () => new Response('{', { headers: { 'content-type': 'application/json' } }),
      'invalid-json',
    ],
    ['a schema failure', () => json({ name: 42 }), 'schema'],
  ];

  it.each(cases)('M3-AC1.4 %s', async (_what, handler, cause) => {
    const http = client(handler);
    const result = await http.getJsonOrNotFound(URL_NPM, schema, SIG);
    expect(result).toEqual({ ok: false, cause });
    expect('notFound' in result).toBe(false);
  });

  it('M3-AC1.4 a timeout', async () => {
    vi.useFakeTimers();
    const http = client(() => new Promise<Response>(() => undefined), {
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    });
    const pending = http.getJsonOrNotFound(URL_NPM, schema, SIG);
    for (let i = 0; i < 60; i++) await vi.advanceTimersByTimeAsync(1_000);
    expect(await pending).toEqual({ ok: false, cause: 'timeout' });
  });

  it('M3-AC1.4 an open circuit', async () => {
    const http = client(() => new Response('', { status: 503 }));
    await http.getJsonOrNotFound(URL_NPM, schema, SIG);
    await http.getJsonOrNotFound(URL_NPM, schema, SIG);
    expect(await http.getJsonOrNotFound(URL_NPM, schema, SIG)).toEqual({
      ok: false,
      cause: 'circuit-open',
    });
  });

  it('M3-AC1.4 the run deadline', async () => {
    const http = client(() => new Promise<Response>(() => undefined));
    const pending = http.getJsonOrNotFound(URL_NPM, schema, SIG);
    await Promise.resolve();
    http.abortAll();
    expect(await pending).toEqual({ ok: false, cause: 'deadline' });
  });
});
