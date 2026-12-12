import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TempRepo, packageLock } from './support/git-repo.js';

const inputs = new Map<string, string>();

const summary = {
  addHeading: vi.fn(() => summary),
  addRaw: vi.fn(() => summary),
  write: vi.fn(async () => summary),
};

vi.mock('@actions/core', () => ({
  getInput: vi.fn((name: string) => inputs.get(name) ?? ''),
  info: vi.fn(),
  startGroup: vi.fn(),
  endGroup: vi.fn(),
  setOutput: vi.fn(),
  setFailed: vi.fn(),
  debug: vi.fn(),
  isDebug: vi.fn(() => false),
  summary,
}));

const core = await import('@actions/core');
const { run } = await import('../src/main.js');
const { inProcessParse } = await import('../src/lockfiles/registry.js');
const { lookupVulnerabilities } = await import('../src/sources/lookup.js');
const { createHttpClient } = await import('../src/sources/http.js');
const { createFakeFetch, json } = await import('./support/fake-fetch.js');
type Report = Awaited<ReturnType<typeof lookupVulnerabilities>>;
const emptyLookup = vi.fn(async (): Promise<Report> => ({
  changes: [],
  diagnostics: [],
  kevCatalogVersion: null,
  epssDate: null,
}));
const deps = { parse: inProcessParse(), lookup: emptyLookup };

const repos: TempRepo[] = [];
afterEach(() => {
  for (const r of repos.splice(0)) r.dispose();
});

function prEnv(r: TempRepo, baseSha: string, headSha: string): Record<string, string> {
  const eventPath = join(r.dir, '.git', 'event.json');
  writeFileSync(
    eventPath,
    JSON.stringify({ pull_request: { base: { sha: baseSha }, head: { sha: headSha } } }),
  );
  return {
    GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_EVENT_PATH: eventPath,
    GITHUB_WORKSPACE: r.dir,
  };
}

function logLines(): string[] {
  return vi.mocked(core.info).mock.calls.map((c) => String(c[0]));
}

describe('run', () => {
  beforeEach(() => {
    inputs.clear();
  });

  it('AC7.1 AC6.4 defaults to warn mode, allows, and sets all three outputs', async () => {
    const result = await run({ GITHUB_EVENT_NAME: 'push' });
    expect(result.decision).toBe('allow');
    expect(core.setOutput).toHaveBeenCalledWith('decision', 'allow');
    expect(core.setOutput).toHaveBeenCalledWith('blocked-count', 0);
    expect(core.setOutput).toHaveBeenCalledWith('warned-count', 0);
    expect(core.setFailed).not.toHaveBeenCalled();
    expect(summary.write).toHaveBeenCalledOnce();
  });

  it('accepts enforce mode', async () => {
    inputs.set('mode', 'enforce');
    await run({ GITHUB_EVENT_NAME: 'push' });
    expect(core.info).toHaveBeenCalledWith(expect.stringContaining('"enforce" mode'));
    expect(core.setFailed).not.toHaveBeenCalled();
  });

  it('fails clearly on an invalid mode', async () => {
    inputs.set('mode', 'strict');
    await run({});
    expect(core.setFailed).toHaveBeenCalledWith(
      'Input "mode" must be "warn" or "enforce", got "strict".',
    );
  });

  it('fails clearly on an invalid fail-closed value', async () => {
    inputs.set('fail-closed', 'yes');
    await run({});
    expect(core.setFailed).toHaveBeenCalledWith(
      'Input "fail-closed" must be "true" or "false", got "yes".',
    );
  });

  it('AC2.4 a non-PR event logs one line and allows without touching git', async () => {
    await run({ GITHUB_EVENT_NAME: 'push', GITHUB_WORKSPACE: '/nonexistent' });
    expect(logLines()).toContain('depgate: event "push" is not a pull request; nothing to check.');
    expect(core.setFailed).not.toHaveBeenCalled();
  });

  it('AC2.4 pull_request_target is refused with an explanation', async () => {
    await run({ GITHUB_EVENT_NAME: 'pull_request_target' });
    expect(logLines().some((l) => l.includes('pull_request_target is not supported'))).toBe(true);
  });

  it('AC6.1 no lockfile change on a real repo: allow, nothing grouped, under 1.5 s', async () => {
    const r = new TempRepo();
    repos.push(r);
    r.write('README.md', 'a');
    const base = r.commit('base');
    r.write('README.md', 'b');
    const head = r.commit('docs');
    const started = performance.now();
    // Default lookup (no stub): with no change it must not touch the network
    // (the global fetch throws in tests, which would surface as a diagnostic).
    const result = await run(prEnv(r, base, head), { parse: inProcessParse() });
    const elapsed = performance.now() - started;
    expect(result.decision).toBe('allow');
    expect(core.startGroup).not.toHaveBeenCalled();
    expect(logLines()).toContain('depgate: no supported lockfile changed.');
    expect(elapsed).toBeLessThan(1500);
  });

  it('AC6.2 caps per-change log lines at 500 and says how many were left out', async () => {
    const r = new TempRepo();
    repos.push(r);
    const base = r.commit('empty');
    const many = Object.fromEntries(Array.from({ length: 620 }, (_, i) => [`pkg-${i}`, '1.0.0']));
    r.write('package-lock.json', packageLock(many));
    const head = r.commit('many');
    await run(prEnv(r, base, head), deps);
    const lines = logLines();
    expect(lines.filter((l) => l.includes(' added pkg-'))).toHaveLength(500);
    expect(lines).toContain('depgate: … 120 more change(s) not shown');
  });

  it('AC6.2 AC6.3 changes are logged in one group, every line prefixed and sanitised', async () => {
    const r = new TempRepo();
    repos.push(r);
    const base = r.commit('empty');
    const hostile = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        'node_modules/left-pad': { version: '1.1.0' },
        'node_modules/x\n::error::pwned': { version: '1.0.0' },
        'node_modules/y': { version: '##[warning]1.0.0' },
      },
    });
    r.write('apps/::error::x/package-lock.json', hostile);
    r.write('svc/package-lock.json', packageLock({ ms: '2.1.3' }));
    const head = r.commit('add lockfiles');

    await run(prEnv(r, base, head), deps);

    expect(core.startGroup).toHaveBeenCalledOnce(); // the stub lookup returns no data
    expect(core.startGroup).toHaveBeenCalledWith('depgate: lockfile changes');
    expect(core.endGroup).toHaveBeenCalledOnce();
    const lines = logLines();
    expect(
      lines.some((l) =>
        l.startsWith('depgate: 2 lockfile(s), 3 added, 0 changed, 1 diagnostic(s)'),
      ),
    ).toBe(true);
    expect(lines.some((l) => l.includes('added left-pad@1.1.0'))).toBe(true);
    expect(lines.some((l) => l.includes('invalid-entry'))).toBe(true);
    for (const line of lines) {
      expect(line.startsWith('depgate: ')).toBe(true);
      expect(
        [...line].some((ch) => [0x0a, 0x0d, 0x2028, 0x2029].includes(ch.codePointAt(0) ?? 0)),
      ).toBe(false);
    }
  });

  it('M2-AC2.4 M2-AC6.5 no lockfile change: no vulnerability lookup output, still allow', async () => {
    const r = new TempRepo();
    repos.push(r);
    r.write('README.md', 'a');
    const base = r.commit('base');
    r.write('README.md', 'b');
    const head = r.commit('docs');
    await run(prEnv(r, base, head), { parse: inProcessParse() });
    expect(logLines().some((l) => l.includes('vulnerability') || l.includes('osv-'))).toBe(false);
    expect(core.setOutput).toHaveBeenCalledWith('decision', 'allow');
  });

  it('M2-AC6.4 M2-AC6.5 logs vulnerability data in its own group, sanitised, never the advisory text', async () => {
    const r = new TempRepo();
    repos.push(r);
    const base = r.commit('empty');
    r.write('package-lock.json', packageLock({ lodash: '4.17.15' }));
    const head = r.commit('add lodash');
    const hostileSummary = '\u202eevil\r\n::set-output name=x::1 ##[group]x @org/team #123';
    const fake = createFakeFetch((req) => {
      if (req.url.pathname === '/v1/querybatch')
        return json({
          results: [{ vulns: [{ id: 'GHSA-35jh-r3h4-6jhm', modified: '2026-10-17T02:55:38Z' }] }],
        });
      if (req.url.pathname.startsWith('/v1/vulns/'))
        return json({
          id: 'GHSA-35jh-r3h4-6jhm',
          modified: '2026-10-17T02:55:38Z',
          aliases: ['CVE-2021-23337'],
          summary: hostileSummary,
          details: hostileSummary,
          severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:H/UI:N/S:U/C:H/I:H/A:H' }],
          affected: [
            {
              package: { ecosystem: 'npm', name: 'lodash' },
              ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '4.17.21' }] }],
            },
          ],
        });
      if (req.url.hostname === 'www.cisa.gov')
        return json({ catalogVersion: '1', dateReleased: 'x', count: 0, vulnerabilities: [] });
      return json({ status: 'OK', total: 0, offset: 0, limit: 100, data: [] });
    });
    const http = createHttpClient({
      fetch: fake.fetch,
      debug: null,
      sleep: () => Promise.resolve(),
    });
    const result = await run(prEnv(r, base, head), {
      parse: inProcessParse(),
      lookup: (changes) => lookupVulnerabilities(changes, { http }),
    });

    expect(result.decision).toBe('allow');
    expect(core.setOutput).toHaveBeenCalledWith('blocked-count', 0);
    expect(core.setOutput).toHaveBeenCalledWith('warned-count', 0);
    expect(core.startGroup).toHaveBeenCalledWith('depgate: vulnerability data');
    const lines = logLines();
    expect(lines).toContain(
      'depgate: 1 package(s) checked, 0 unknown, 1 advisory group(s), 0 malicious, 0 KEV-listed, 0 diagnostic(s)',
    );
    expect(lines).toContain(
      'depgate: GHSA-35jh-r3h4-6jhm lodash@4.17.15 in package-lock.json: CVSS 7.2 (v3.1), KEV not-listed, EPSS not-scored, fix 4.17.21',
    );
    const all = lines.join('\n');
    for (const fragment of ['evil', 'set-output', '##[group]', '@org/team', '#123', '\u202e']) {
      expect(all).not.toContain(fragment);
    }
    for (const line of lines) expect(line.startsWith('depgate: ')).toBe(true);
  });

  it('M2-AC6.4 diagnostics are logged when OSV is unreachable, and the run still allows', async () => {
    const r = new TempRepo();
    repos.push(r);
    const base = r.commit('empty');
    r.write('package-lock.json', packageLock({ lodash: '4.17.15' }));
    const head = r.commit('add lodash');
    const fake = createFakeFetch(() => new TypeError('fetch failed'));
    const http = createHttpClient({
      fetch: fake.fetch,
      debug: null,
      sleep: () => Promise.resolve(),
    });
    const result = await run(prEnv(r, base, head), {
      parse: inProcessParse(),
      lookup: (changes) => lookupVulnerabilities(changes, { http }),
    });
    expect(result.decision).toBe('allow');
    expect(logLines()).toContain(
      'depgate: osv-unavailable (osv, unverified, network): OSV lookup failed for 1 package (network); vulnerabilities could not be verified',
    );
  });
});
