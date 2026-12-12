// Proves the transport's size cap counts *decoded* bytes against Node's real fetch
// (M2-AC1.5, design D11). Runs a local HTTP server on 127.0.0.1; needs local port
// binding (CI has it; in the Claude Code sandbox set
// sandbox.network.allowLocalBinding). Never skipped.

import { createServer, type Server } from 'node:http';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { send } from '../../src/sources/transport.js';
import { realFetch } from '../support/no-network.js';

const MiB = 1024 * 1024;
const bomb = gzipSync(Buffer.alloc(64 * MiB)); // ~64 KiB on the wire
const small = gzipSync(Buffer.from('{"ok":true}'));

let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    const body = req.url === '/bomb' ? bomb : small;
    res.writeHead(200, {
      'content-type': 'application/json',
      'content-encoding': 'gzip',
      'content-length': String(body.byteLength),
    });
    res.end(body);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${String((server.address() as { port: number }).port)}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const get = { method: 'GET' as const, headers: { Accept: 'application/json' } };

describe('transport over loopback (real fetch)', () => {
  it('M2-AC1.5 a gzip bomb is cut off at the decoded-size cap', async () => {
    expect(bomb.byteLength).toBeLessThan(MiB);
    const result = await send(realFetch(), new URL(`${base}/bomb`), get, {
      signal: new AbortController().signal,
      maxBytes: 20 * MiB,
    });
    expect(result).toEqual({ kind: 'failure', cause: 'too-large' });
  });

  it('M2-AC1.5 a small gzip body arrives decoded, and Content-Length (encoded) is not misread', async () => {
    const result = await send(realFetch(), new URL(`${base}/small`), get, {
      signal: new AbortController().signal,
      maxBytes: 20 * MiB,
    });
    expect(result.kind).toBe('response');
    if (result.kind === 'response') {
      expect(new TextDecoder().decode(result.body)).toBe('{"ok":true}');
    }
  });
});
