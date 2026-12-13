// SPEC §15 acceptance cases end to end: run() on a real temporary repository with the
// recorded API responses. Only the network and @actions/core are replaced.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFetch, json, type FakeFetch, type Handler } from '../support/fake-fetch.js';
import { TempRepo, packageLock } from '../support/git-repo.js';
import { recordedApi } from '../support/recorded-api.js';

const inputs = vi.hoisted(() => new Map<string, string>());
// Hoisted: the static imports above already load @actions/core.
const summary = vi.hoisted(() => {
  const s = {
    addHeading: vi.fn(() => s),
    addRaw: vi.fn(() => s),
    write: vi.fn(async () => s),
  };
  return s;
});
vi.mock('@actions/core', () => ({
  getInput: vi.fn((name: string) => inputs.get(name) ?? ''),
  info: vi.fn(),
  startGroup: vi.fn(),
  endGroup: vi.fn(),
  setOutput: vi.fn(),
  setFailed: vi.fn(),
  debug: vi.fn(),
  isDebug: vi.fn(() => true),
  summary,
}));
const core = await import('@actions/core');
const { run } = await import('../../src/main.js');
const { inProcessParse } = await import('../../src/lockfiles/registry.js');
const { lookupVulnerabilities } = await import('../../src/sources/lookup.js');
const { fetchRegistryFacts } = await import('../../src/trust/index.js');
const { readOverride } = await import('../../src/policy/overrides.js');
const { createHttpClient } = await import('../../src/sources/http.js');

const TOKEN = 'ghs_testTOKENvalue';
const CONFIG = '.github/depgate.yml';
const MISSING = 'this-package-does-not-exist-zz9q';
const NOW = () => Date.parse('2026-12-13T12:00:00Z');

let repo: TempRepo;
let fake: FakeFetch;
beforeEach(() => {
  inputs.clear();
  inputs.set('github-token', TOKEN);
  repo = new TempRepo();
});
afterEach(() => repo.dispose());

const listed = (head: string) => ({
  schema: 1,
  ecosystem: head === 'requests' ? 'PyPI' : 'npm',
  source: 'test',
  retrieved: '2026-12-01',
  period: 'last-week',
  packages: [
    { name: head, downloads: 1e8 },
    ...Array.from({ length: 1000 }, (_, i) => ({
      name: `zz-${String(i).padStart(4, '0')}`,
      downloads: 1,
    })),
  ],
});

function go(base: string, head: string, handler: Handler = recordedApi, env = {}) {
  const event = join(repo.dir, '.git', 'event.json');
  writeFileSync(
    event,
    JSON.stringify({
      pull_request: {
        number: 7,
        // A label in the payload must never count (M4-AC6.1).
        labels: [{ name: 'depgate:accept-risk' }],
        base: { sha: base },
        head: { sha: head },
      },
    }),
  );
  fake = createFakeFetch(handler);
  const http = createHttpClient({ fetch: fake.fetch, sleep: () => Promise.resolve() });
  return run(
    {
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_EVENT_PATH: event,
      GITHUB_WORKSPACE: repo.dir,
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_API_URL: 'https://api.github.com',
      ...env,
    },
    {
      parse: inProcessParse(),
      lookup: (changes) => lookupVulnerabilities(changes, { http, now: NOW }),
      registry: (changes, options) => fetchRegistryFacts(changes, options, { http, now: NOW }),
      override: (target) => readOverride(target, { http }),
      popular: {
        npm: listed('this-package-does-not-exist-zz9'),
        pypi: listed('requests'),
      },
      now: NOW,
    },
  );
}

const lock = (packages: Record<string, string>) =>
  repo.write('package-lock.json', packageLock(packages));
const github =
  (labels: unknown[], timeline: unknown[]): Handler =>
  (req, i) => {
    if (req.url.hostname !== 'api.github.com') return recordedApi(req, i);
    if (req.url.searchParams.get('page') !== '1') return json([]);
    return json(req.url.pathname.endsWith('/labels') ? labels : timeline);
  };
const noLabel = github([], []);
const githubRequests = () => fake.requests.filter((r) => r.url.hostname === 'api.github.com');
const logs = () => vi.mocked(core.info).mock.calls.map((c) => String(c[0]));
const output = (name: string) =>
  vi.mocked(core.setOutput).mock.calls.find((c) => c[0] === name)?.[1] as unknown;

describe('SPEC §15 through run()', () => {
  it('M4-AC8.1 M4-AC7.1 M4-AC7.2 lodash@4.17.15 is blocked with fix 4.17.21', async () => {
    inputs.set('mode', 'enforce');
    const base = lock({}).commit('base');
    const head = lock({ lodash: '4.17.15' }).commit('add lodash');
    const r = await go(base, head, noLabel);
    expect(r?.decision).toBe('block');
    expect(r?.findings.find((f) => f.severity === 'block' && f.rule === 'epss')).toMatchObject({
      fix: '4.17.21',
      reason: expect.stringContaining('CVE-2021-23337'),
    });
    expect(core.setFailed).toHaveBeenCalledOnce();
    expect(output('decision')).toBe('block');
    expect(output('blocked-count')).toBe(r?.findings.filter((f) => f.severity === 'block').length);
    expect(output('warned-count')).toBe(r?.findings.filter((f) => f.severity === 'warn').length);
  });

  it('M4-AC7.2 M4-AC7.4 warn mode reports block without failing the check', async () => {
    const base = lock({}).commit('base');
    const head = lock({ lodash: '4.17.15' }).commit('add lodash');
    await go(base, head, noLabel);
    expect(output('decision')).toBe('block');
    expect(core.setFailed).not.toHaveBeenCalled();
    const text = String((vi.mocked(summary.addRaw).mock.calls as unknown[][])[0]?.[0]);
    expect(text).toMatch(/^🛑 \d+ blocking, \d+ warning\(s\)\. See the job log for details\.$/);
  });

  it('M4-AC8.2 a nonexistent package is blocked with a suggestion', async () => {
    const base = lock({}).commit('base');
    const head = lock({ [MISSING]: '1.0.0' }).commit('hallucinate');
    const r = await go(base, head, noLabel);
    expect(r?.findings[0]).toMatchObject({
      rule: 'not-found',
      severity: 'block',
      fix: expect.stringContaining('did you mean this-package-does-not-exist-zz9?'),
    });
  });

  it('M4-AC8.3 M4-AC6.1 a vulnerable package already on base is not blocked', async () => {
    const base = lock({ lodash: '4.17.15' }).commit('base');
    const head = lock({ lodash: '4.17.15', 'left-pad': '1.3.0' }).commit('add left-pad');
    const r = await go(base, head);
    expect(r?.findings.some((f) => f.change?.pkg.name === 'lodash')).toBe(false);
    expect(r?.decision).toBe('warn');
    expect(githubRequests(), 'nothing blocks, so GitHub is not asked').toHaveLength(0);
  });

  it('M4-AC8.4 M4-AC1.8 a PR cannot ignore its own finding', async () => {
    inputs.set('mode', 'enforce');
    const base = lock({}).commit('base');
    repo.write(
      CONFIG,
      'mode: warn\nignore:\n  - {id: CVE-2021-23337, reason: trust me, expires: 2099-01-01}\n',
    );
    const head = lock({ lodash: '4.17.15' }).commit('add lodash and ignore it');
    const r = await go(base, head, noLabel);
    expect(r?.decision).toBe('block');
    expect(core.setFailed).toHaveBeenCalledOnce();
    expect(logs()).toContain(
      'depgate: this PR changes .github/depgate.yml; the version on the base branch applies.',
    );
  });

  it('M4-AC8.4 nor by branching from a commit with a looser policy', async () => {
    lock({});
    repo.write(CONFIG, 'mode: warn\nthresholds: {epss-block: 1, cvss-block: 10}\n').commit('loose');
    repo.git('branch', 'pr');
    const base = repo.write(CONFIG, 'mode: enforce\n').commit('tighten');
    repo.git('checkout', '-q', 'pr');
    const head = lock({ lodash: '4.17.15' }).commit('add lodash');
    expect((await go(base, head, noLabel))?.decision).toBe('block');
    expect(core.setFailed).toHaveBeenCalledOnce();
  });

  const osvDown: Handler = (req, i) =>
    req.url.hostname === 'api.osv.dev' ? new TypeError('fetch failed') : noLabel(req, i);

  it.each([
    ['', 'warn', false],
    ['fail-closed: true\n', 'block', true],
  ])('M4-AC8.5 OSV unreachable with config %j → %s', async (extra, decision, fails) => {
    lock({});
    const base = repo.write(CONFIG, `mode: enforce\n${extra}`).commit('base');
    const head = lock({ 'left-pad': '1.3.0' }).commit('add left-pad');
    const r = await go(base, head, osvDown);
    expect(r?.decision).toBe(decision);
    expect(r?.findings.some((f) => f.rule === 'could-not-verify')).toBe(true);
    expect(vi.mocked(core.setFailed).mock.calls.length > 0).toBe(fails);
  });

  it('M4-AC8.6 M4-AC6.2 the label turns a failing check into a pass and records who added it', async () => {
    inputs.set('mode', 'enforce');
    const base = lock({}).commit('base');
    const head = lock({ lodash: '4.17.15' }).commit('add lodash');
    const event = {
      id: 1,
      event: 'labeled',
      actor: { login: 'ana' },
      created_at: '2026-12-13T10:00:00Z',
      label: { name: 'depgate:accept-risk' },
    };
    const r = await go(base, head, github([{ name: 'depgate:accept-risk' }], [event]));
    expect(r).toMatchObject({
      decision: 'warn',
      override: { actor: 'ana', at: '2026-12-13T10:00:00Z' },
    });
    expect(core.setFailed).not.toHaveBeenCalled();
    expect(logs().some((l) => l.includes('label by ana at 2026-12-13T10:00:00Z'))).toBe(true);
  });

  it('M4-AC6.1 M4-AC6.6 the payload label does not count and the token stays on GitHub', async () => {
    const base = lock({}).commit('base');
    const head = lock({ lodash: '4.17.15' }).commit('add lodash');
    expect((await go(base, head, noLabel))?.decision).toBe('block');
    expect(githubRequests().length).toBeGreaterThan(0);
    for (const r of fake.requests) {
      const toGitHub = r.url.hostname === 'api.github.com';
      expect(r.headers.authorization).toBe(toGitHub ? `Bearer ${TOKEN}` : undefined);
      expect(r.url.href + (r.body ?? '')).not.toContain(TOKEN);
    }
    const printed = [core.info, core.debug, core.setOutput, core.setFailed]
      .flatMap((f) => vi.mocked(f as (...a: unknown[]) => void).mock.calls)
      .flat()
      .join('\n');
    expect(printed).not.toContain(TOKEN);
  });

  it('M4-AC6.5 GitHub Enterprise Server: no request, the block stays', async () => {
    const base = lock({}).commit('base');
    const head = lock({ lodash: '4.17.15' }).commit('add lodash');
    const r = await go(base, head, noLabel, { GITHUB_API_URL: 'https://ghe.example/api/v3' });
    expect(r?.decision).toBe('block');
    expect(r?.findings.some((f) => f.rule === 'override-unverified')).toBe(true);
    expect(githubRequests()).toHaveLength(0);
  });
});

describe('run() and the policy', () => {
  it.each([
    ['invalid', () => repo.write(CONFIG, 'mode: nope\n').commit('bad'), '"mode"'],
    ['missing base commit', () => 'a'.repeat(40), 'fetch-depth: 0'],
  ])(
    'M4-AC1.3 M4-AC1.7 M4-AC1.10 M4-AC4.8 %s config: fails, no outputs, no network',
    async (_label, makeBase, message) => {
      lock({}).commit('first');
      const base = makeBase();
      const head = lock({ lodash: '4.17.15' }).commit('add lodash');
      expect(await go(base, head)).toBeNull();
      expect(core.setFailed).toHaveBeenCalledWith(expect.stringContaining(message));
      expect(core.setOutput).not.toHaveBeenCalled();
      expect(fake.requests).toHaveLength(0);
    },
  );

  it('M4-AC1.10 the config reaches the trust checks', async () => {
    lock({});
    const base = repo.write(CONFIG, 'trust: {allow-packages: [left-pad]}\n').commit('base');
    const head = lock({ 'left-pad': '1.3.0' }).commit('add');
    const r = await go(base, head);
    expect(r?.findings.map((f) => f.rule)).toContain('deprecated');
    expect(fake.requests.some((q) => q.url.hostname === 'api.npmjs.org')).toBe(false);
  });

  it('M4-AC1.2 an explicit input beats the config', async () => {
    inputs.set('mode', 'warn');
    lock({});
    const base = repo.write(CONFIG, 'mode: enforce\n').commit('base');
    const head = lock({ lodash: '4.17.15' }).commit('add');
    expect((await go(base, head, noLabel))?.decision).toBe('block');
    expect(core.setFailed).not.toHaveBeenCalled();
  });

  it('M4-AC7.5 no lockfile change: allow, no network, no group', async () => {
    const base = repo.write('a', '1').commit('base');
    const head = repo.write('a', '2').commit('head');
    expect((await go(base, head))?.decision).toBe('allow');
    expect(fake.requests).toHaveLength(0);
    expect(core.startGroup).not.toHaveBeenCalled();
    expect(logs()).toContain('depgate: decision: allow (0 blocking, 0 warning(s), 0 ignored)');
  });

  it('M4-AC7.5 M4-AC1.9 M4-AC5.5 policy warnings appear without a lockfile change', async () => {
    const entry = '{id: CVE-1, reason: r, expires: 2026-01-01}';
    const base = repo.write(CONFIG, `ignore: [${entry}]\n`).commit('base');
    const head = repo.write(CONFIG, 'mode: nope\n').commit('break');
    const r = await go(base, head);
    expect(r?.findings.map((f) => f.rule)).toEqual(['config', 'ignore-expired']);
    expect(r?.decision).toBe('warn');
    expect(fake.requests).toHaveLength(0);
  });

  it('M4-AC7.6 a non-PR event allows; M4-AC4.9 an unreadable PR does not pass silently', async () => {
    expect((await run({ GITHUB_EVENT_NAME: 'push' }))?.decision).toBe('allow');
    expect((await run({ GITHUB_EVENT_NAME: 'pull_request' }))?.decision).toBe('warn');
    inputs.set('mode', 'enforce');
    inputs.set('fail-closed', 'true');
    expect((await run({ GITHUB_EVENT_NAME: 'pull_request' }))?.decision).toBe('block');
    expect(core.setFailed).toHaveBeenCalledOnce();
  });
});
