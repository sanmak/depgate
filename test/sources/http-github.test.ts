import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createHttpClient } from '../../src/sources/http.js';
import { createFakeFetch, json, type FakeFetch, type Handler } from '../support/fake-fetch.js';

const TOKEN = 'ghs_secretSECRETsecret';
const PATH = '/repos/o/r/issues/7/labels?per_page=100&page=1';
const any = z.array(z.unknown());
let fake: FakeFetch;
const debug: string[] = [];
afterEach(() => debug.splice(0));

function client(handler: Handler) {
  fake = createFakeFetch(handler);
  return createHttpClient({
    fetch: fake.fetch,
    random: () => 0.5,
    sleep: () => Promise.resolve(),
    debug: (l) => debug.push(l),
  });
}

describe('getGitHubJson', () => {
  it('M4-AC6.6 sends the token to api.github.com as an Authorization header only', async () => {
    const http = client(() => json([]));
    expect(await http.getGitHubJson(PATH, TOKEN, any)).toEqual({ ok: true, value: [] });
    const [req] = fake.requests;
    expect(req?.url.href).toBe(`https://api.github.com${PATH}`);
    expect(req?.headers).toEqual({
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${TOKEN}`,
      'user-agent': 'depgate',
      'x-github-api-version': '2026-03-10',
    });
    expect(debug.length).toBeGreaterThan(0);
    expect(debug.join('\n')).not.toContain(TOKEN);
  });

  it.each([301, 302, 303, 307, 308])(
    'M4-AC6.6 M4-AC8.7 refuses a %i redirect, even to an allowlisted host',
    async (status) => {
      for (const location of [
        'https://evil.example/x',
        'https://api.osv.dev/x',
        'https://api.github.com/repositories/1/issues/7/labels',
      ]) {
        const http = client(() => new Response(null, { status, headers: { location } }));
        expect(await http.getGitHubJson(PATH, TOKEN, any)).toEqual({
          ok: false,
          cause: 'redirect-refused',
        });
        expect(fake.requests).toHaveLength(1);
      }
    },
  );

  it.each([
    '//evil.example/x',
    'https://evil.example/x',
    '@evil.example/x',
    '.evil.example/x',
    '/\\evil.example/x',
  ])('M4-AC6.6 a path cannot change the host: %s', async (path) => {
    const http = client(() => json([]));
    const result = await http.getGitHubJson(path, TOKEN, any);
    for (const r of fake.requests) expect(r.url.hostname).toBe('api.github.com');
    if (fake.requests.length === 0) expect(result.ok).toBe(false);
  });

  it('M4-AC6.6 other methods never send the token or the GitHub headers', async () => {
    const http = client((r) => (r.url.hostname === 'api.github.com' ? json([]) : json({})));
    await http.getGitHubJson(PATH, TOKEN, any);
    await http.getJson('https://api.osv.dev/v1/vulns/x', z.object({}));
    await http.postJson('https://api.osv.dev/v1/querybatch', {}, z.object({}));
    for (const r of fake.requests.slice(1)) expect(r.headers.authorization).toBeUndefined();
  });

  it('M4-AC6.7 keeps the client limits: retries 5xx, not 403, and validates the schema', async () => {
    let http = client((_r, i) => (i < 2 ? new Response('', { status: 502 }) : json([1])));
    expect(await http.getGitHubJson(PATH, TOKEN, any)).toEqual({ ok: true, value: [1] });
    http = client(() => json({ message: 'Forbidden' }, { status: 403 }));
    expect(await http.getGitHubJson(PATH, TOKEN, any)).toEqual({ ok: false, cause: 'http-403' });
    expect(fake.requests).toHaveLength(1);
    http = client(() => json({ not: 'an array' }));
    expect(await http.getGitHubJson(PATH, TOKEN, any)).toEqual({ ok: false, cause: 'schema' });
  });
});
