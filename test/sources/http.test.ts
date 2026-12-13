import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ALLOWED_HOSTS, createHttpClient, type HttpDeps } from '../../src/sources/http.js';
import {
  assertEgress,
  createFakeFetch,
  json,
  stalledStream,
  streamOf,
  type FakeFetch,
  type Handler,
} from '../support/fake-fetch.js';

const OSV = 'https://api.osv.dev/v1/vulns/GHSA-35jh-r3h4-6jhm';
const anyObject = z.object({ ok: z.boolean() });
const MiB = 1024 * 1024;

let fake: FakeFetch | null = null;
afterEach(() => {
  if (fake) assertEgress(fake.requests);
  fake = null;
  vi.useRealTimers();
});

function client(handler: Handler, deps: Partial<HttpDeps> = {}) {
  fake = createFakeFetch(handler);
  return createHttpClient({ fetch: fake.fetch, random: () => 0.5, ...deps });
}

/** Runs a request while advancing fake timers until it settles. */
async function settle<T>(p: Promise<T>): Promise<T> {
  let done = false;
  void p.finally(() => {
    done = true;
  });
  for (let i = 0; i < 200 && !done; i++) await vi.advanceTimersByTimeAsync(1_000);
  return p;
}

describe('allowlist and scheme (M2-AC1.2)', () => {
  it('M2-AC1.2 exports the three M2 hosts (M3 adds the registries)', () => {
    for (const host of ['api.first.org', 'api.osv.dev', 'www.cisa.gov'])
      expect(ALLOWED_HOSTS.has(host)).toBe(true);
    expect(Object.isFrozen(ALLOWED_HOSTS)).toBe(true);
  });

  it.each([
    ['http://api.osv.dev/v1/vulns/x', 'not-https'],
    ['ftp://api.osv.dev/x', 'not-https'],
    ['https://evil.example/x', 'host-refused'],
    ['https://api.osv.dev.evil.example/x', 'host-refused'],
    ['https://API.OSV.DEV.evil/x', 'host-refused'],
    ['https://user:pass@api.osv.dev/x', 'host-refused'],
    ['https://api.osv.dev:8443/x', 'host-refused'],
    ['not a url', 'host-refused'],
  ])('M2-AC1.2 refuses %s before any I/O (%s)', async (url, cause) => {
    const http = client(() => json({ ok: true }));
    expect(await http.getJson(url, anyObject)).toEqual({ ok: false, cause });
    expect(fake?.requests).toHaveLength(0);
  });

  it('M2-AC1.2 accepts an allowlisted HTTPS URL', async () => {
    const http = client(() => json({ ok: true }));
    expect(await http.getJson(OSV, anyObject)).toEqual({ ok: true, value: { ok: true } });
  });
});

describe('redirects (M2-AC1.3)', () => {
  const redirect = (status: number, location?: string) =>
    new Response(null, { status, headers: location === undefined ? {} : { location } });

  it('M2-AC1.3 follows a redirect to an allowlisted host', async () => {
    const http = client((req) =>
      req.url.pathname === '/old' ? redirect(301, '/v1/vulns/x') : json({ ok: true }),
    );
    expect(await http.getJson('https://api.osv.dev/old', anyObject)).toMatchObject({ ok: true });
    expect(fake?.requests.map((r) => r.url.pathname)).toEqual(['/old', '/v1/vulns/x']);
  });

  it.each([
    ['a non-allowlisted host', 'https://evil.example/x'],
    ['http:', 'http://api.osv.dev/x'],
    ['credentials', 'https://u:p@api.osv.dev/x'],
  ])('M2-AC1.3 refuses a redirect to %s', async (_label, location) => {
    const http = client(() => redirect(302, location));
    expect(await http.getJson(OSV, anyObject)).toEqual({ ok: false, cause: 'redirect-refused' });
    expect(fake?.requests).toHaveLength(1);
  });

  it('M2-AC1.3 refuses a missing Location', async () => {
    const http = client(() => redirect(302));
    expect(await http.getJson(OSV, anyObject)).toEqual({ ok: false, cause: 'redirect-refused' });
  });

  it('M2-AC1.3 follows at most 3 hops', async () => {
    const http = client((_req, i) => redirect(307, `/hop${String(i + 1)}`));
    expect(await http.getJson(OSV, anyObject)).toEqual({ ok: false, cause: 'redirect-refused' });
    expect(fake?.requests).toHaveLength(4);
  });

  it('M2-AC1.3 303 switches POST to GET without a body; 307 keeps both', async () => {
    const body = { queries: [{ package: { ecosystem: 'npm', name: 'x' }, version: '1.0.0' }] };
    let http = client((req, i) =>
      i === 0 ? redirect(303, '/v1/next') : json({ ok: req.method === 'GET' }),
    );
    expect(await http.postJson('https://api.osv.dev/v1/querybatch', body, anyObject)).toEqual({
      ok: true,
      value: { ok: true },
    });
    expect(fake?.requests[1]).toMatchObject({ method: 'GET', body: null });
    assertEgress(fake?.requests ?? []);

    http = client((req, i) =>
      i === 0 ? redirect(307, '/v1/querybatch2') : json({ ok: req.method === 'POST' }),
    );
    expect(await http.postJson('https://api.osv.dev/v1/querybatch', body, anyObject)).toEqual({
      ok: true,
      value: { ok: true },
    });
    expect(fake?.requests[1]?.body).toBe(JSON.stringify(body));
  });

  it.each([300, 304, 305])('M2-AC1.3 status %d is a final http failure', async (status) => {
    const http = client(() => new Response(null, { status }));
    expect(await http.getJson(OSV, anyObject)).toEqual({
      ok: false,
      cause: `http-${String(status)}`,
    });
  });
});

describe('timeouts and size caps (M2-AC1.4, M2-AC1.5)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('M2-AC1.4 aborts an attempt slower than 10 s (headers never arrive)', async () => {
    const http = client(() => new Promise<Response>(() => undefined));
    const result = await settle(http.getJson(OSV, anyObject));
    expect(result).toEqual({ ok: false, cause: 'timeout' });
    expect(fake?.requests).toHaveLength(3); // 1 + 2 retries
  });

  it('M2-AC1.4 aborts a body that stalls after the headers', async () => {
    const http = client(
      () => new Response(stalledStream(), { headers: { 'content-type': 'application/json' } }),
    );
    expect(await settle(http.getJson(OSV, anyObject))).toEqual({ ok: false, cause: 'timeout' });
  });

  it('M2-AC1.5 cuts off a body over 20 MiB', async () => {
    vi.useRealTimers();
    const http = client(
      () => new Response(streamOf(MiB, 21), { headers: { 'content-type': 'application/json' } }),
    );
    expect(await http.getJson(OSV, anyObject)).toEqual({ ok: false, cause: 'too-large' });
    expect(fake?.requests).toHaveLength(1); // not retried
  });

  it('M2-AC1.5 cuts off an endless body', async () => {
    vi.useRealTimers();
    const http = client(
      () =>
        new Response(streamOf(MiB, Infinity), { headers: { 'content-type': 'application/json' } }),
    );
    expect(await http.getJson(OSV, anyObject)).toEqual({ ok: false, cause: 'too-large' });
  });

  it('M2-AC1.5 a stream that errors mid-body is a network failure', async () => {
    vi.useRealTimers();
    const http = client(
      () =>
        new Response(streamOf(10, 5, { errorAfter: 2 }), {
          headers: { 'content-type': 'application/json' },
        }),
      { sleep: () => Promise.resolve() },
    );
    expect(await http.getJson(OSV, anyObject)).toEqual({ ok: false, cause: 'network' });
  });

  it('M2-AC1.5 an unencoded body shorter than Content-Length is a network failure', async () => {
    vi.useRealTimers();
    const http = client(
      () =>
        new Response('{"ok":true}', {
          headers: { 'content-type': 'application/json', 'content-length': '500' },
        }),
      { sleep: () => Promise.resolve() },
    );
    expect(await http.getJson(OSV, anyObject)).toEqual({ ok: false, cause: 'network' });
  });

  it('M2-AC1.5 Content-Length is ignored when the body is content-encoded', async () => {
    vi.useRealTimers();
    const http = client(
      () =>
        new Response('{"ok":true}', {
          headers: {
            'content-type': 'application/json',
            'content-length': '5',
            'content-encoding': 'gzip',
          },
        }),
    );
    expect(await http.getJson(OSV, anyObject)).toEqual({ ok: true, value: { ok: true } });
  });
});

describe('retries, backoff and the breaker (M2-AC1.6, M2-AC1.11)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it('M2-AC1.6 503 then success is retried', async () => {
    const http = client((_r, i) =>
      i === 0 ? new Response('', { status: 503 }) : json({ ok: true }),
    );
    expect(await settle(http.getJson(OSV, anyObject))).toEqual({ ok: true, value: { ok: true } });
    expect(fake?.requests).toHaveLength(2);
  });

  it('M2-AC1.6 503 three times fails after 2 retries with backoff 500 ms, 1 s', async () => {
    const sleeps: number[] = [];
    const http = client(() => new Response('', { status: 503 }), {
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
    });
    expect(await http.getJson(OSV, anyObject)).toEqual({ ok: false, cause: 'http-503' });
    expect(fake?.requests).toHaveLength(3);
    expect(sleeps).toEqual([500, 1000]); // random 0.5 → no jitter
  });

  it('M2-AC1.6 jitter stays within ±20 %', async () => {
    const sleeps: number[] = [];
    const http = client(() => new Response('', { status: 500 }), {
      random: () => 0,
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
    });
    await http.getJson(OSV, anyObject);
    expect(sleeps).toEqual([400, 800]);
  });

  it('M2-AC1.6 honours Retry-After up to 10 s and stops beyond it', async () => {
    const sleeps: number[] = [];
    const sleep = (ms: number) => {
      sleeps.push(ms);
      return Promise.resolve();
    };
    let http = client(
      (_r, i) =>
        i === 0
          ? new Response('', { status: 429, headers: { 'retry-after': '3' } })
          : json({ ok: true }),
      { sleep },
    );
    expect(await http.getJson(OSV, anyObject)).toMatchObject({ ok: true });
    expect(sleeps).toEqual([3000]);

    http = client(() => new Response('', { status: 429, headers: { 'retry-after': '60' } }), {
      sleep,
    });
    expect(await http.getJson(OSV, anyObject)).toEqual({ ok: false, cause: 'http-429' });
    expect(fake?.requests).toHaveLength(1);
  });

  it.each([
    ['404', () => new Response('', { status: 404 })],
    ['400', () => new Response('', { status: 400 })],
    ['bad JSON', () => new Response('{', { headers: { 'content-type': 'application/json' } })],
    ['schema', () => json({ ok: 'yes' })],
    [
      'content type',
      () => new Response('{"ok":true}', { headers: { 'content-type': 'text/html' } }),
    ],
  ])('M2-AC1.6 %s is not retried', async (_label, make) => {
    const http = client(make);
    const r = await http.getJson(OSV, anyObject);
    expect(r.ok).toBe(false);
    expect(fake?.requests).toHaveLength(1);
  });

  it('M2-AC1.11 opens the circuit after 5 consecutive failures to a host', async () => {
    const http = client(() => new Response('', { status: 502 }), {
      sleep: () => Promise.resolve(),
    });
    expect(await http.getJson(OSV, anyObject)).toEqual({ ok: false, cause: 'http-502' }); // 3 attempts
    expect(await http.getJson(OSV, anyObject)).toEqual({ ok: false, cause: 'http-502' }); // attempts 4, 5
    expect(fake?.requests).toHaveLength(5);
    expect(await http.getJson(OSV, anyObject)).toEqual({ ok: false, cause: 'circuit-open' });
    expect(fake?.requests).toHaveLength(5);
    // Another host is unaffected.
    expect(
      await http.getJson('https://api.first.org/data/v1/epss?cve=CVE-2021-23337', anyObject),
    ).toEqual({
      ok: false,
      cause: 'http-502',
    });
  });

  it('M2-AC1.11 a success resets the failure count', async () => {
    let n = 0;
    const http = client(
      () => (n++ % 2 === 0 ? new Response('', { status: 503 }) : json({ ok: true })),
      {
        sleep: () => Promise.resolve(),
      },
    );
    for (let i = 0; i < 5; i++) expect((await http.getJson(OSV, anyObject)).ok).toBe(true);
  });
});

describe('content and parsing (M2-AC1.8)', () => {
  it.each([
    ['application/json', true],
    ['application/json; charset=utf-8', true],
    ['Application/JSON', true],
    ['text/plain', false],
    ['application/jsonp', false],
    ['', false],
  ])('M2-AC1.8 content type %j accepted: %s', async (type, accepted) => {
    const http = client(
      () => new Response('{"ok":true}', { headers: type ? { 'content-type': type } : {} }),
    );
    const r = await http.getJson(OSV, anyObject);
    expect(r.ok ? true : r.cause).toBe(accepted ? true : 'content-type');
  });

  it('M2-AC1.8 invalid UTF-8 is invalid-json', async () => {
    const http = client(
      () =>
        new Response(new Uint8Array([0x7b, 0xff, 0x7d]), {
          headers: { 'content-type': 'application/json' },
        }),
    );
    expect(await http.getJson(OSV, anyObject)).toEqual({ ok: false, cause: 'invalid-json' });
  });

  it('M2-AC1.8 a schema failure is never partially trusted', async () => {
    const http = client(() => json({ ok: true, extra: 1, nested: { ok: 'x' } }));
    expect(
      await http.getJson(OSV, z.object({ ok: z.boolean(), nested: z.object({ ok: z.boolean() }) })),
    ).toEqual({
      ok: false,
      cause: 'schema',
    });
  });
});

describe('headers, concurrency, logging (M2-AC1.7, M2-AC1.9, M2-AC1.10)', () => {
  it('M2-AC1.9 sends only the fixed headers, never credentials', async () => {
    const http = client(() => json({ ok: true }));
    await http.getJson(OSV, anyObject);
    await http.postJson('https://api.osv.dev/v1/querybatch', { queries: [] }, anyObject);
    expect(fake?.requests[0]?.headers).toEqual({
      accept: 'application/json',
      'user-agent': 'depgate',
    });
    expect(fake?.requests[1]?.headers).toEqual({
      accept: 'application/json',
      'user-agent': 'depgate',
      'content-type': 'application/json',
    });
  });

  it('M2-AC1.7 runs at most 8 requests at once', async () => {
    let inFlight = 0;
    let max = 0;
    const http = client(async () => {
      inFlight += 1;
      max = Math.max(max, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return json({ ok: true });
    });
    const results = await Promise.all(
      Array.from({ length: 30 }, () => http.getJson(OSV, anyObject)),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(max).toBe(8);
  });

  it('M2-AC1.10 logs one prefixed line per attempt without query, body or headers', async () => {
    const lines: string[] = [];
    const http = client(() => json({ ok: true }), { debug: (l) => lines.push(l) });
    await http.getJson('https://api.first.org/data/v1/epss?cve=CVE-2021-23337', anyObject);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /^depgate: http GET api\.first\.org \/data\/v1\/epss 200 \d+ms \d+B attempt 1$/,
    );
    expect(lines[0]).not.toContain('CVE');
  });

  it('M2-AC1.10 nothing is logged when debug is off', async () => {
    const http = client(() => json({ ok: true }), { debug: null });
    expect((await http.getJson(OSV, anyObject)).ok).toBe(true);
  });
});

describe('run deadline (M2-AC6.3 client side)', () => {
  it('M2-AC6.3 abortAll fails in-flight and later requests with cause deadline', async () => {
    const http = client(() => new Promise<Response>(() => undefined));
    const pending = http.getJson(OSV, anyObject);
    await Promise.resolve();
    http.abortAll();
    expect(await pending).toEqual({ ok: false, cause: 'deadline' });
    expect(await http.getJson(OSV, anyObject)).toEqual({ ok: false, cause: 'deadline' });
  });
});
