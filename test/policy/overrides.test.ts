import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACCEPT_RISK_LABEL, readOverride } from '../../src/policy/overrides.js';
import { createHttpClient } from '../../src/sources/http.js';
import { createFakeFetch, json, type Handler } from '../support/fake-fetch.js';

const TARGET = { repository: 'o/r', number: 7, token: 'tok', apiUrl: 'https://api.github.com' };
let id = 0;
const event = (
  kind: 'labeled' | 'unlabeled',
  login: string,
  at: string,
  name = ACCEPT_RISK_LABEL,
  eventId = ++id,
) => ({ id: eventId, event: kind, actor: { login }, created_at: at, label: { name, color: 'f' } });
const noise = { event: 'committed', sha: 'x', author: { name: 'n' } };

async function read(
  handler: Handler,
  target: Parameters<typeof readOverride>[0] = TARGET,
): Promise<{ result: Awaited<ReturnType<typeof readOverride>>; requests: URL[] }> {
  const fake = createFakeFetch(handler);
  const http = createHttpClient({
    fetch: fake.fetch,
    sleep: () => Promise.resolve(),
    debug: null,
  });
  return {
    result: await readOverride(target, { http }),
    requests: fake.requests.map((r) => r.url),
  };
}

/** Serves labels and a timeline split into pages. */
const api =
  (labels: unknown[], ...pages: unknown[][]): Handler =>
  ({ url }) => {
    const page = Number(url.searchParams.get('page'));
    if (url.pathname === '/repos/o/r/issues/7/labels') return json(page === 1 ? labels : []);
    if (url.pathname === '/repos/o/r/issues/7/timeline') return json(pages[page - 1] ?? []);
    return json({}, { status: 404 });
  };
const LABEL = { id: 1, name: ACCEPT_RISK_LABEL };

describe('readOverride', () => {
  it('M4-AC6.2 applies the label and names who added it', async () => {
    const { result } = await read(
      api([{ name: 'bug' }, LABEL], [noise, event('labeled', 'ana', '2026-12-13T10:00:00Z')]),
    );
    expect(result).toEqual({ status: 'applied', actor: 'ana', at: '2026-12-13T10:00:00Z' });
  });

  it('M4-AC6.2 M4-AC6.3 reads the recorded GitHub responses (label added, removed, added)', async () => {
    const load = (name: string) =>
      JSON.parse(
        readFileSync(
          join(import.meta.dirname, '../fixtures/sources/2026-12-13/github', `${name}.json`),
          'utf8',
        ),
      ) as unknown[];
    const { result } = await read(api(load('labels'), load('timeline')));
    expect(result).toEqual({ status: 'applied', actor: 'sanmak', at: '2026-12-13T13:40:08Z' });
  });

  it('M4-AC6.1 without the label the timeline is not requested', async () => {
    const { result, requests } = await read(api([{ name: 'bug' }], []));
    expect(result).toEqual({ status: 'absent' });
    expect(requests.some((u) => u.pathname.endsWith('/timeline'))).toBe(false);
  });

  it('M4-AC6.3 uses the latest labeled event whatever the order and page', async () => {
    const { result } = await read(
      api(
        [LABEL],
        [event('labeled', 'newest', '2026-12-13T12:00:00Z'), noise],
        [
          event('unlabeled', 'bob', '2026-12-13T11:00:00Z'),
          event('labeled', 'oldest', '2026-12-13T10:00:00Z'),
          event('labeled', 'other', '2026-12-13T13:00:00Z', 'bug'),
        ],
      ),
    );
    expect(result).toMatchObject({ status: 'applied', actor: 'newest' });
  });

  it('M4-AC6.3 breaks equal timestamps by the highest id', async () => {
    const at = '2026-12-13T10:00:00Z';
    const { result } = await read(
      api(
        [LABEL],
        [
          event('labeled', 'second', at, ACCEPT_RISK_LABEL, 902),
          event('unlabeled', 'x', at, ACCEPT_RISK_LABEL, 901),
          event('labeled', 'first', at, ACCEPT_RISK_LABEL, 900),
        ],
      ),
    );
    expect(result).toMatchObject({ status: 'applied', actor: 'second' });
  });

  it('M4-AC6.3 a newer unlabeled event means the override does not apply', async () => {
    const { result } = await read(
      api(
        [LABEL],
        [
          event('labeled', 'ana', '2026-12-13T10:00:00Z'),
          event('unlabeled', 'bob', '2026-12-13T11:00:00Z'),
        ],
      ),
    );
    expect(result.status).toBe('unverified');
  });

  it('M4-AC6.4 a short page does not end the timeline early', async () => {
    const { result } = await read(
      api(
        [LABEL],
        [event('labeled', 'ana', '2026-12-13T10:00:00Z')],
        [event('unlabeled', 'bob', '2026-12-13T11:00:00Z')],
      ),
    );
    expect(result.status).toBe('unverified');
  });

  it.each([403, 404, 500])('M4-AC6.4 HTTP %i on either endpoint is unverified', async (status) => {
    for (const failing of ['labels', 'timeline']) {
      const { result } = await read((req, i) =>
        req.url.pathname.endsWith(failing)
          ? json({ message: 'no' }, { status })
          : (api([LABEL], [])(req, i) as Response),
      );
      expect(result).toEqual({ status: 'unverified', cause: `http-${String(status)}` });
    }
  });

  it('M4-AC6.4 a label without a matching event is unverified', async () => {
    const { result } = await read(api([LABEL], [noise]));
    expect(result.status).toBe('unverified');
  });

  it('M4-AC6.4 M4-AC8.7 endless pages stop at ten and are unverified', async () => {
    const endless = await read(({ url }) =>
      json(
        url.pathname.endsWith('labels')
          ? [LABEL]
          : [event('labeled', 'ana', '2026-12-13T10:00:00Z')],
      ),
    );
    expect(endless.result.status).toBe('unverified');
    expect(endless.requests.filter((u) => u.pathname.endsWith('timeline'))).toHaveLength(10);
    const labels = await read(() => json(Array(100).fill({ name: 'bug' })));
    expect(labels.result.status).toBe('unverified');
    expect(labels.requests).toHaveLength(10);
  });

  it.each([
    ['null actor', { actor: null }],
    ['no actor', { actor: undefined }],
    ['empty login', { actor: { login: '' } }],
    ['object login', { actor: { login: { toString: 'x' } } }],
    ['overlong login', { actor: { login: 'a'.repeat(101) } }],
    ['bad date', { created_at: 'yesterday' }],
    ['string id', { id: '9' }],
  ])('M4-AC6.4 M4-AC8.7 a matching event with %s is unverified', async (_label, patch) => {
    const bad = { ...event('labeled', 'ana', '2026-12-13T10:00:00Z'), ...patch };
    expect((await read(api([LABEL], [bad]))).result.status).toBe('unverified');
  });

  it('M4-AC6.4 M4-AC8.7 a non-array body is unverified', async () => {
    expect((await read(() => json({ labels: [] }))).result).toEqual({
      status: 'unverified',
      cause: 'schema',
    });
  });

  it.each([
    ['no token', { token: '' }],
    ['a token with a line break', { token: 'a\nb' }],
    ['no repository', { repository: null }],
    ['no PR number', { number: null }],
    ['GitHub Enterprise Server', { apiUrl: 'https://ghe.example/api/v3' }],
  ])('M4-AC6.5 %s sends nothing and is unverified', async (_label, patch) => {
    const { result, requests } = await read(api([LABEL]), { ...TARGET, ...patch });
    expect(result.status).toBe('unverified');
    expect(requests).toHaveLength(0);
  });

  it('M4-AC6.5 an unset API URL means github.com', async () => {
    const { result } = await read(api([]), { ...TARGET, apiUrl: undefined });
    expect(result.status).toBe('absent');
  });
});
