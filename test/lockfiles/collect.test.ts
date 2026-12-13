import { describe, expect, it } from 'vitest';
import { GitError, type Git, type RawDiffEntry } from '../../src/git.js';
import { collectChanges, type ParseFn } from '../../src/lockfiles/index.js';
import { inProcessParse } from '../../src/lockfiles/registry.js';
import type { ParsedLockfile } from '../../src/types.js';
import { fixture } from '../helpers.js';
import { packageLock } from '../support/git-repo.js';

const BASE = '1'.repeat(40);
const HEAD = '2'.repeat(40);
const MB = '3'.repeat(40);

interface StubOptions {
  diff: RawDiffEntry[];
  files: Record<string, string>; // `${sha}:${path}` → content
  sizes?: Record<string, number>;
  failOn?: string; // method name that throws
}

function stubGit(opts: StubOptions) {
  const calls: string[] = [];
  const git: Git = {
    assertCommit: () => Promise.resolve(),
    async mergeBase(a, b) {
      calls.push(`merge-base ${a.slice(0, 1)} ${b.slice(0, 1)}`);
      if (opts.failOn === 'mergeBase') throw new GitError('fatal: no merge base');
      return MB;
    },
    async diffRaw(from, to) {
      calls.push(`diff ${from.slice(0, 1)} ${to.slice(0, 1)}`);
      return opts.diff;
    },
    async blobSize(sha, path) {
      const key = `${sha}:${path}`;
      calls.push(`size ${key.slice(0, 1)}:${path}`);
      if (opts.sizes && key in opts.sizes) return opts.sizes[key] ?? null;
      return key in opts.files ? Buffer.byteLength(opts.files[key] ?? '') : null;
    },
    async show(sha, path) {
      const key = `${sha}:${path}`;
      calls.push(`show ${key.slice(0, 1)}:${path}`);
      if (opts.failOn === 'show') throw new GitError('fatal: bad object');
      const content = opts.files[key];
      if (content === undefined) throw new GitError(`fatal: path '${path}' does not exist`);
      return content;
    },
  };
  return { git, calls };
}

const modified = (path: string): RawDiffEntry => ({
  status: 'M',
  oldMode: '100644',
  newMode: '100644',
  oldPath: path,
  newPath: path,
});
const added = (path: string): RawDiffEntry => ({
  ...modified(path),
  status: 'A',
  oldMode: '000000',
});
const pr = { baseSha: BASE, headSha: HEAD };
const local = { parse: inProcessParse() };
const empty: ParsedLockfile = { format: 'package-lock', packages: [], diagnostics: [] };

describe('collectChanges', () => {
  it('AC6.1 no lockfile changed: two git calls, no blob reads, no changes', async () => {
    const { git, calls } = stubGit({ diff: [modified('src/a.ts')], files: {} });
    const result = await collectChanges(git, pr, local);
    expect(result).toEqual({ lockfiles: [], changes: [], diagnostics: [] });
    expect(calls).toEqual(['merge-base 1 2', 'diff 3 2']);
  });

  it('AC2.1 AC4.3 reads base at the merge base and head at head; base packages are not reported', async () => {
    const { git, calls } = stubGit({
      diff: [modified('package-lock.json')],
      files: {
        [`${MB}:package-lock.json`]: packageLock({ lodash: '4.17.15', 'left-pad': '1.0.0' }),
        [`${HEAD}:package-lock.json`]: packageLock({ lodash: '4.17.15', 'left-pad': '1.1.0' }),
      },
    });
    const result = await collectChanges(git, pr, local);
    expect(result.changes.map((c) => `${c.kind} ${c.pkg.name}@${c.pkg.version}`)).toEqual([
      'changed left-pad@1.1.0',
    ]);
    expect(result.lockfiles).toEqual([
      { path: 'package-lock.json', format: 'package-lock', status: 'modified' },
    ]);
    expect(calls).toContain('show 3:package-lock.json');
    expect(calls).toContain('show 2:package-lock.json');
    expect(calls.some((c) => c.startsWith('show 1:'))).toBe(false);
  });

  it('AC3.10 reads the sibling manifest at the same commit as each side', async () => {
    const lock = fixture('yarn/v1-basic.lock');
    const { git, calls } = stubGit({
      diff: [modified('web/yarn.lock')],
      files: {
        [`${MB}:web/yarn.lock`]: lock,
        [`${HEAD}:web/yarn.lock`]: lock.replaceAll('4.18.2', '4.19.0'),
        [`${HEAD}:web/package.json`]: fixture('yarn/v1-basic.package.json'),
      },
    });
    const result = await collectChanges(git, pr, local);
    expect(calls).toContain('show 2:web/package.json');
    expect(result.changes).toEqual([
      expect.objectContaining({
        kind: 'changed',
        direct: true,
        scope: 'runtime',
        pkg: expect.objectContaining({ name: 'express' }) as unknown,
      }),
    ]);
    // Base manifest missing: degraded only, never reported for the base side.
    expect(result.diagnostics).toEqual([]);
  });

  it('AC3.10 a missing head manifest is reported as degraded', async () => {
    const lock = fixture('yarn/v1-basic.lock');
    const { git } = stubGit({
      diff: [added('yarn.lock')],
      files: { [`${HEAD}:yarn.lock`]: lock },
    });
    const result = await collectChanges(git, pr, local);
    expect(result.changes).toHaveLength(4);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'manifest-unavailable', side: 'head', impact: 'degraded' }),
    ]);
  });

  it('AC2.3 a head lockfile over 50 MiB is not read', async () => {
    const { git, calls } = stubGit({
      diff: [modified('package-lock.json')],
      files: { [`${MB}:package-lock.json`]: packageLock({}) },
      sizes: { [`${HEAD}:package-lock.json`]: 50 * 1024 * 1024 + 1 },
    });
    const result = await collectChanges(git, pr, local);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'too-large',
        side: 'head',
        impact: 'unverified',
        lockfile: 'package-lock.json',
      }),
    ]);
    expect(calls).not.toContain('show 2:package-lock.json');
  });

  it('AC2.3 a manifest over 5 MiB is not read (manifest-unavailable)', async () => {
    const { git, calls } = stubGit({
      diff: [added('yarn.lock')],
      files: {
        [`${HEAD}:yarn.lock`]: fixture('yarn/v1-basic.lock'),
        [`${HEAD}:package.json`]: '{}',
      },
      sizes: { [`${HEAD}:package.json`]: 5 * 1024 * 1024 + 1 },
    });
    const result = await collectChanges(git, pr, local);
    expect(calls).not.toContain('show 2:package.json');
    expect(result.diagnostics[0]).toMatchObject({
      code: 'manifest-unavailable',
      impact: 'degraded',
    });
    expect(result.diagnostics[0]?.message).toContain('5 MiB');
  });

  it('AC4.6 an unparseable base reports every head package as added with baselineUnavailable', async () => {
    const { git } = stubGit({
      diff: [modified('package-lock.json')],
      files: {
        [`${MB}:package-lock.json`]: fixture('npm/v1-legacy.json'),
        [`${HEAD}:package-lock.json`]: packageLock({ ms: '2.1.3', evil: '1.0.0' }),
      },
    });
    const result = await collectChanges(git, pr, local);
    expect(result.changes.map((c) => [c.pkg.name, c.kind, c.baselineUnavailable])).toEqual([
      ['evil', 'added', true],
      ['ms', 'added', true],
    ]);
    expect(result.diagnostics.map((d) => [d.code, d.side, d.impact])).toEqual([
      ['unsupported-version', 'base', 'degraded'],
      ['baseline-unavailable', 'base', 'degraded'],
    ]);
  });

  it('AC4.6 an oversized base is treated as unavailable', async () => {
    const { git } = stubGit({
      diff: [modified('package-lock.json')],
      files: { [`${HEAD}:package-lock.json`]: packageLock({ ms: '2.1.3' }) },
      sizes: { [`${MB}:package-lock.json`]: 60 * 1024 * 1024 },
    });
    const result = await collectChanges(git, pr, local);
    expect(result.changes[0]).toMatchObject({ baselineUnavailable: true });
    expect(result.diagnostics.map((d) => d.code)).toEqual(['too-large', 'baseline-unavailable']);
  });

  it('AC4.7 a malformed head yields no packages and a head diagnostic', async () => {
    const { git } = stubGit({
      diff: [modified('package-lock.json')],
      files: {
        [`${MB}:package-lock.json`]: packageLock({ ms: '2.1.3' }),
        [`${HEAD}:package-lock.json`]: '{"lockfileVersion": 3, "packages": ',
      },
    });
    const result = await collectChanges(git, pr, local);
    expect(result.changes).toEqual([]);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'malformed', side: 'head', impact: 'unverified' }),
    ]);
  });

  it('AC4.7 entry-level head diagnostics keep the valid packages', async () => {
    const head = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        'node_modules/ok': { version: '1.0.0' },
        'node_modules/bаd': { version: '1.0.0' },
      },
    });
    const { git } = stubGit({
      diff: [added('package-lock.json')],
      files: { [`${HEAD}:package-lock.json`]: head },
    });
    const result = await collectChanges(git, pr, local);
    expect(result.changes.map((c) => c.pkg.name)).toEqual(['ok']);
    expect(result.diagnostics.map((d) => [d.code, d.side])).toEqual([['invalid-entry', 'head']]);
  });

  it('AC2.5 a merge-base failure becomes git-error with a hint', async () => {
    const { git } = stubGit({ diff: [], files: {}, failOn: 'mergeBase' });
    const result = await collectChanges(git, pr, local);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'git-error',
        side: 'both',
        impact: 'unverified',
        lockfile: '',
      }),
    ]);
    expect(result.diagnostics[0]?.message).toContain('fetch-depth: 0');
  });

  it('AC2.5 a read failure for one lockfile is a git-error for that lockfile only', async () => {
    const { git } = stubGit({
      diff: [added('package-lock.json')],
      files: { [`${HEAD}:package-lock.json`]: '{}' },
      failOn: 'show',
    });
    const result = await collectChanges(git, pr, local);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'git-error', side: 'head', lockfile: 'package-lock.json' }),
    ]);
  });

  it('AC5.5 a per-file parse timeout is reported and other lockfiles still process', async () => {
    const budgets: number[] = [];
    const parse: ParseFn = async (_family, input, budgetMs) => {
      budgets.push(budgetMs);
      if (input.path !== 'a/package-lock.json') return empty;
      return {
        format: null,
        packages: [],
        diagnostics: [
          {
            lockfile: input.path,
            side: 'head',
            code: 'parse-timeout',
            impact: 'unverified',
            message: 'x',
          },
        ],
      };
    };
    const { git } = stubGit({
      diff: [added('a/package-lock.json'), added('b/package-lock.json')],
      files: { [`${HEAD}:a/package-lock.json`]: '{}', [`${HEAD}:b/package-lock.json`]: '{}' },
    });
    const result = await collectChanges(git, pr, { parse });
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'parse-timeout',
        lockfile: 'a/package-lock.json',
        side: 'head',
      }),
    ]);
    expect(result.lockfiles.map((l) => [l.path, l.format])).toEqual([
      ['a/package-lock.json', null],
      ['b/package-lock.json', 'package-lock'],
    ]);
    expect(budgets.every((ms) => ms <= 10_000)).toBe(true);
  });

  it('AC5.9 stops after the aggregate time budget and reports the rest', async () => {
    let now = 0;
    const clock = () => now;
    const budgets: number[] = [];
    const parse: ParseFn = async (_family, _input, budgetMs) => {
      budgets.push(budgetMs);
      now += 9_000;
      return empty;
    };
    const paths = ['a', 'b', 'c', 'd', 'e'].map((d) => `${d}/package-lock.json`);
    const { git } = stubGit({
      diff: paths.map(added),
      files: Object.fromEntries(paths.map((p) => [`${HEAD}:${p}`, '{}'])),
    });
    const result = await collectChanges(git, pr, { parse, clock });
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'budget-exhausted', side: 'head', impact: 'unverified' }),
    ]);
    expect(result.diagnostics[0]?.message).toMatch(/^1 lockfile/);
    // Each file gets min(10 s, what is left of the 30 s aggregate).
    expect(budgets).toEqual([10_000, 10_000, 10_000, 3_000]);
  });

  it('AC5.9 stops after the aggregate byte budget', async () => {
    const paths = ['a', 'b', 'c', 'd', 'e'].map((d) => `${d}/package-lock.json`);
    const { git } = stubGit({
      diff: paths.map(added),
      files: Object.fromEntries(paths.map((p) => [`${HEAD}:${p}`, packageLock({})])),
      sizes: Object.fromEntries(paths.map((p) => [`${HEAD}:${p}`, 45 * 1024 * 1024])),
    });
    // Sizes are faked; contents are tiny, so parsing is instant.
    const result = await collectChanges(git, pr, local);
    expect(result.diagnostics.map((d) => d.code)).toEqual(['budget-exhausted']);
    expect(result.diagnostics[0]?.message).toMatch(/^1 lockfile/);
  });

  it('AC1.6 a deleted lockfile is listed and produces no changes or reads', async () => {
    const { git, calls } = stubGit({
      diff: [{ ...modified('yarn.lock'), status: 'D', newMode: '000000' }],
      files: {},
    });
    const result = await collectChanges(git, pr, local);
    expect(result.lockfiles).toEqual([{ path: 'yarn.lock', format: null, status: 'deleted' }]);
    expect(calls.filter((c) => c.startsWith('show'))).toEqual([]);
  });

  it('AC3.6 AC3.10 poetry reads pyproject.toml at the same commit as each side', async () => {
    const lock = fixture('poetry/v2-basic.lock');
    const { git, calls } = stubGit({
      diff: [modified('svc/poetry.lock')],
      files: {
        [`${MB}:svc/poetry.lock`]: lock,
        [`${MB}:svc/pyproject.toml`]: fixture('poetry/v2-basic.pyproject.toml'),
        [`${HEAD}:svc/poetry.lock`]: lock.replace('version = "2.31.0"', 'version = "2.32.0"'),
        [`${HEAD}:svc/pyproject.toml`]: fixture('poetry/v2-basic.pyproject.toml'),
      },
    });
    const result = await collectChanges(git, pr, local);
    expect(calls).toContain('show 3:svc/pyproject.toml');
    expect(calls).toContain('show 2:svc/pyproject.toml');
    expect(result.changes).toEqual([
      expect.objectContaining({
        kind: 'changed',
        previousVersion: '2.31.0',
        direct: true,
        scope: 'runtime',
        pkg: { ecosystem: 'PyPI', name: 'requests', version: '2.32.0' },
      }),
    ]);
    expect(result.diagnostics).toEqual([]);
  });

  it('AC4.3 PyPI names compare after PEP 503 normalisation (Django vs django is not a change)', async () => {
    const { git } = stubGit({
      diff: [modified('requirements.txt')],
      files: {
        [`${MB}:requirements.txt`]: 'Django==4.2.7\nZope.Interface==6.1\n',
        [`${HEAD}:requirements.txt`]: 'django==4.2.7\nzope-interface==6.1\nevil-pkg==0.0.1\n',
      },
    });
    const result = await collectChanges(git, pr, local);
    expect(
      result.changes.map((c) => `${c.kind} ${c.pkg.ecosystem}/${c.pkg.name}@${c.pkg.version}`),
    ).toEqual(['added PyPI/evil-pkg@0.0.1']);
  });

  it('AC3.7 a uv.lock change is parsed and diffed', async () => {
    const lock = fixture('uv/basic.lock');
    const { git } = stubGit({
      diff: [modified('uv.lock')],
      files: {
        [`${MB}:uv.lock`]: lock,
        [`${HEAD}:uv.lock`]: lock.replace('version = "2.31.0"', 'version = "2.32.0"'),
      },
    });
    const result = await collectChanges(git, pr, local);
    expect(result.lockfiles).toEqual([{ path: 'uv.lock', format: 'uv-lock', status: 'modified' }]);
    expect(result.changes.map((c) => `${c.kind} ${c.pkg.name}@${c.pkg.version}`)).toEqual([
      'changed requests@2.32.0',
    ]);
  });
});
