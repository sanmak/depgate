import { describe, expect, it } from 'vitest';
import { readPullRequest, type EventFiles } from '../src/context.js';

const BASE = '1'.repeat(40);
const HEAD = '2'.repeat(40);

function files(content: string, size = content.length): EventFiles {
  return { size: () => size, read: () => content };
}

const prEvent = JSON.stringify({
  pull_request: { number: 7, base: { sha: BASE }, head: { sha: HEAD } },
});

describe('readPullRequest', () => {
  it('AC2.4 returns base and head SHAs for a pull_request event', () => {
    expect(
      readPullRequest(
        { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: '/e.json' },
        files(prEvent),
      ),
    ).toEqual({ kind: 'pr', baseSha: BASE, headSha: HEAD, repository: null, number: 7 });
  });

  it('AC2.4 skips pull_request_target with a safety explanation', () => {
    const result = readPullRequest(
      { GITHUB_EVENT_NAME: 'pull_request_target', GITHUB_EVENT_PATH: '/e.json' },
      files(prEvent),
    );
    expect(result.kind).toBe('skip');
    expect(result.kind === 'skip' && result.reason).toMatch(/pull_request_target.*not supported/);
  });

  it.each(['push', 'workflow_dispatch', '', undefined])('AC2.4 skips event %j', (name) => {
    expect(
      readPullRequest({ GITHUB_EVENT_NAME: name, GITHUB_EVENT_PATH: '/e.json' }, files(prEvent))
        .kind,
    ).toBe('skip');
  });

  it.each([
    ['missing event path', { GITHUB_EVENT_NAME: 'pull_request' }, files(prEvent)],
    [
      'oversized event file',
      { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: '/e' },
      files(prEvent, 6 * 1024 * 1024),
    ],
    ['invalid JSON', { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: '/e' }, files('{')],
    [
      'no pull_request',
      { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: '/e' },
      files('{}'),
    ],
    [
      'bad base sha',
      { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: '/e' },
      files(JSON.stringify({ pull_request: { base: { sha: '--output=x' }, head: { sha: HEAD } } })),
    ],
    [
      'missing head sha',
      { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: '/e' },
      files(JSON.stringify({ pull_request: { base: { sha: BASE }, head: {} } })),
    ],
  ])('AC2.4 M4-AC4.9 reports an unreadable pull_request payload: %s', (_label, env, f) => {
    expect(readPullRequest(env, f).kind).toBe('unreadable');
  });

  it('AC2.4 M4-AC4.9 an event file that cannot be read is unreadable, not a skip', () => {
    const broken: EventFiles = {
      size: () => {
        throw new Error('ENOENT');
      },
      read: () => '',
    };
    expect(
      readPullRequest({ GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: '/e' }, broken).kind,
    ).toBe('unreadable');
  });

  it.each([
    ['owner/repo', 'owner/repo'],
    ['o-w.n_er/re.po', 'o-w.n_er/re.po'],
    ['owner/..', null],
    ['owner/.', null],
    ['../repo', null],
    ['owner', null],
    ['a/b/c', null],
    ['owner/re po', null],
    ['owner/repo?x=1', null],
    ['owner/repo\n', null],
    ['', null],
    [undefined, null],
  ])('M4-AC6.5 repository %j → %j', (value, expected) => {
    const result = readPullRequest(
      { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: '/e', GITHUB_REPOSITORY: value },
      files(prEvent),
    );
    expect(result).toMatchObject({ kind: 'pr', repository: expected });
  });

  it.each([0, -1, 1.5, '7', '7/../8', null, 1e300])(
    'M4-AC6.5 PR number %j is refused',
    (number) => {
      const event = JSON.stringify({
        pull_request: { number, base: { sha: BASE }, head: { sha: HEAD } },
      });
      expect(
        readPullRequest(
          { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: '/e' },
          files(event),
        ),
      ).toMatchObject({ kind: 'pr', number: null });
    },
  );
});
