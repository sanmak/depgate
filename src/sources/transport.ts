// The only network call site in depgate (M2 design D1). It has no allowlist of
// its own: only src/sources/http.ts may import it (ESLint), and http.ts validates
// every URL first. The body is read as a stream and cut off once more than
// `maxBytes` arrive; Node's fetch decodes Content-Encoding before the stream, so
// the cap counts decoded bytes (a gzip bomb stops at the cap; proven by
// test/sources/transport.loopback.test.ts).

/** The platform fetch: the only reference to the global in src/ (lint-enforced). */
export const platformFetch: typeof fetch = (input, init) => fetch(input, init);

export interface SendInit {
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
}

export type TransportResult =
  | { kind: 'response'; status: number; headers: Headers; body: Uint8Array }
  | { kind: 'failure'; cause: 'network' | 'too-large' | 'aborted' };

const failure = (cause: 'network' | 'too-large' | 'aborted'): TransportResult => ({
  kind: 'failure',
  cause,
});

export async function send(
  fetchImpl: typeof fetch,
  url: URL,
  init: SendInit,
  opts: { signal: AbortSignal; maxBytes: number },
): Promise<TransportResult> {
  const { signal, maxBytes } = opts;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: init.method,
      headers: init.headers,
      ...(init.body === undefined ? {} : { body: init.body }),
      redirect: 'manual',
      signal,
    });
  } catch {
    return failure(signal.aborted ? 'aborted' : 'network');
  }

  // Redirects are handled by the client; their bodies are never read.
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => undefined);
    return {
      kind: 'response',
      status: response.status,
      headers: response.headers,
      body: new Uint8Array(),
    };
  }

  const reader = response.body?.getReader();
  if (reader === undefined) {
    return {
      kind: 'response',
      status: response.status,
      headers: response.headers,
      body: new Uint8Array(),
    };
  }
  const onAbort = (): void => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', onAbort, { once: true });
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) return failure('aborted');
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return failure('too-large');
      }
      chunks.push(value);
    }
  } catch {
    return failure(signal.aborted ? 'aborted' : 'network');
  } finally {
    signal.removeEventListener('abort', onAbort);
  }

  // Without a content encoding, a body shorter than Content-Length was truncated.
  const encoding = response.headers.get('content-encoding');
  const declared = response.headers.get('content-length');
  if ((encoding === null || encoding.toLowerCase() === 'identity') && declared !== null) {
    const expected = Number(declared);
    if (Number.isFinite(expected) && total < expected) return failure('network');
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { kind: 'response', status: response.status, headers: response.headers, body };
}
