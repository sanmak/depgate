// Injected fake fetch for source tests (M2 design D11). Routes requests to a
// handler that returns native Response objects (so streaming, headers and 3xx
// Location behave as in production), records every request, honours abort
// signals, and checks the egress rules (D9) for every recorded request.

import { expect } from 'vitest';
import { ALLOWED_HOSTS } from '../../src/sources/http.js';

export interface RecordedRequest {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: string | null;
}

export type Handler = (
  req: RecordedRequest,
  index: number,
) => Response | Error | Promise<Response | Error>;

export interface FakeFetch {
  fetch: typeof fetch;
  requests: RecordedRequest[];
}

function abortError(): Error {
  return new DOMException('The operation was aborted.', 'AbortError');
}

export function createFakeFetch(handler: Handler): FakeFetch {
  const requests: RecordedRequest[] = [];
  const fake = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const body =
      typeof init.body === 'string' ? init.body : init.body == null ? null : '[non-string]';
    const req: RecordedRequest = { method: init.method ?? 'GET', url, headers, body };
    requests.push(req);
    expect(init.redirect, 'redirects must be manual').toBe('manual');
    const signal = init.signal ?? undefined;
    if (signal?.aborted) throw abortError();
    const result = await new Promise<Response | Error>((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(abortError()), { once: true });
      Promise.resolve(handler(req, requests.length - 1)).then(resolve, reject);
    });
    if (result instanceof Error) throw result;
    return result;
  };
  return { fetch: fake as typeof fetch, requests };
}

export function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string>) },
  });
}

/** A stream of `chunks` chunks of `size` bytes; `Infinity` never ends. */
export function streamOf(
  size: number,
  chunks: number,
  opts: { errorAfter?: number } = {},
): ReadableStream<Uint8Array> {
  let sent = 0;
  return new ReadableStream({
    pull(controller) {
      if (opts.errorAfter !== undefined && sent >= opts.errorAfter) {
        controller.error(new Error('connection reset'));
        return;
      }
      if (sent >= chunks) {
        controller.close();
        return;
      }
      sent += 1;
      controller.enqueue(new Uint8Array(size).fill(0x20));
    },
  });
}

/** A body that sends one chunk and then never sends anything again. */
export function stalledStream(): ReadableStream<Uint8Array> {
  let sent = false;
  return new ReadableStream({
    pull(controller) {
      if (!sent) {
        sent = true;
        controller.enqueue(new TextEncoder().encode('{"results":'));
      }
      return new Promise(() => undefined);
    },
  });
}

const ALLOWED_HEADERS = new Set(['accept', 'user-agent', 'content-type']);
const QUERY_SHAPE =
  /^\{"queries":\[(\{"package":\{"ecosystem":"(npm|PyPI)","name":"[^"]*"\},"version":"[^"]*"(,"page_token":"[^"]*")?\},?)*\]\}$/;

/** Egress rules for every recorded request (M2-AC1.9, M2-AC3.6, design D9). */
export function assertEgress(requests: readonly RecordedRequest[]): void {
  for (const r of requests) {
    expect(ALLOWED_HOSTS.has(r.url.hostname), `host ${r.url.hostname}`).toBe(true);
    expect(r.url.protocol).toBe('https:');
    for (const name of Object.keys(r.headers))
      expect(ALLOWED_HEADERS.has(name), `header ${name}`).toBe(true);
    expect(r.headers['user-agent']).toBe('depgate');
    expect(r.headers.accept).toBe('application/json');
    if (r.method === 'POST') {
      expect(r.headers['content-type']).toBe('application/json');
      expect(r.body ?? '', 'POST body holds only package queries').toMatch(QUERY_SHAPE);
    } else {
      expect(r.body).toBeNull();
      expect(r.headers['content-type']).toBeUndefined();
      const params = [...r.url.searchParams.keys()];
      expect(
        params.every((k) => k === 'cve'),
        `query params ${params.join(',')}`,
      ).toBe(true);
    }
  }
}
