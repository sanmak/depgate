import { afterEach, describe, expect, it } from 'vitest';
import { createGit } from '../src/git.js';
import { collectChanges } from '../src/lockfiles/index.js';
import { inProcessParse } from '../src/lockfiles/registry.js';
import { fixture } from './helpers.js';
import { TempRepo, packageLock } from './support/git-repo.js';

const repos: TempRepo[] = [];
function repo(): TempRepo {
  const r = new TempRepo();
  repos.push(r);
  return r;
}
afterEach(() => {
  for (const r of repos.splice(0)) r.dispose();
});

async function collect(r: TempRepo, baseSha: string, headSha: string) {
  return collectChanges(createGit(r.dir), { baseSha, headSha }, { parse: inProcessParse() });
}

const names = (changes: { kind: string; pkg: { name: string; version: string } }[]) =>
  changes.map((c) => `${c.kind} ${c.pkg.name}@${c.pkg.version}`);

describe('collectChanges against real git repositories', () => {
  it('AC4.3 lodash 4.17.15 already on base is not reported when the PR changes another package', async () => {
    const r = repo();
    r.write('package-lock.json', packageLock({ lodash: '4.17.15', 'left-pad': '1.0.0' }));
    const base = r.commit('base');
    r.git('checkout', '-q', '-b', 'feature');
    r.write('package-lock.json', packageLock({ lodash: '4.17.15', 'left-pad': '1.1.0' }));
    const head = r.commit('bump left-pad');
    const result = await collect(r, base, head);
    expect(names(result.changes)).toEqual(['changed left-pad@1.1.0']);
    expect(result.diagnostics).toEqual([]);
  });

  it('AC2.1 diffs against the merge base: a package main removed after branching is not blamed on the PR', async () => {
    const r = repo();
    r.write('package-lock.json', packageLock({ 'old-pkg': '1.0.0', 'left-pad': '1.0.0' }));
    r.commit('fork point');
    r.git('checkout', '-q', '-b', 'feature');
    r.write('package-lock.json', packageLock({ 'old-pkg': '1.0.0', 'left-pad': '1.1.0' }));
    const head = r.commit('pr change');
    r.git('checkout', '-q', 'main');
    r.write('package-lock.json', packageLock({ 'left-pad': '1.0.0' }));
    const baseTip = r.commit('main drops old-pkg');
    const result = await collect(r, baseTip, head);
    expect(names(result.changes)).toEqual(['changed left-pad@1.1.0']);
  });

  it('AC1.4 a same-family rename diffs against the old path', async () => {
    const r = repo();
    r.write('a/package-lock.json', packageLock({ ms: '2.1.3' }));
    const base = r.commit('base');
    r.move('a/package-lock.json', 'b/package-lock.json');
    const head = r.commit('move');
    const result = await collect(r, base, head);
    expect(result.lockfiles).toEqual([
      { path: 'b/package-lock.json', format: 'package-lock', status: 'renamed' },
    ]);
    expect(result.changes).toEqual([]);
  });

  it('AC1.4 a rename from a non-lockfile uses an empty base', async () => {
    const r = repo();
    r.write('notes.json.bak', packageLock({ evil: '1.0.0' }));
    const base = r.commit('base');
    r.move('notes.json.bak', 'package-lock.json');
    const head = r.commit('rename into a lockfile');
    const result = await collect(r, base, head);
    expect(names(result.changes)).toEqual(['added evil@1.0.0']);
    expect(result.changes[0]).not.toHaveProperty('baselineUnavailable');
  });

  it('AC1.5 AC1.6 added and deleted lockfiles', async () => {
    const r = repo();
    r.write('old/yarn.lock', fixture('yarn/v1-multi-range.lock'));
    const base = r.commit('base');
    r.remove('old/yarn.lock');
    r.write('new/package-lock.json', packageLock({ ms: '2.1.3' }));
    const head = r.commit('swap');
    const result = await collect(r, base, head);
    expect(result.lockfiles).toEqual([
      { path: 'new/package-lock.json', format: 'package-lock', status: 'added' },
      { path: 'old/yarn.lock', format: null, status: 'deleted' },
    ]);
    expect(names(result.changes)).toEqual(['added ms@2.1.3']);
  });

  it('AC1.3 a symlink named package-lock.json is never read', async () => {
    const r = repo();
    const base = r.commit('empty');
    r.symlink('/etc/passwd', 'package-lock.json');
    const head = r.commit('symlink');
    const result = await collect(r, base, head);
    expect(result.changes).toEqual([]);
    expect(result.diagnostics.map((d) => d.code)).toEqual(['not-regular-file']);
  });

  it('AC4.6 a package-lock v1 → v3 migration reports every package as added with baselineUnavailable', async () => {
    const r = repo();
    r.write('package-lock.json', fixture('npm/v1-legacy.json'));
    const base = r.commit('v1');
    r.write('package-lock.json', packageLock({ ms: '2.1.3', 'sneaky-new': '0.0.1' }));
    const head = r.commit('migrate to v3');
    const result = await collect(r, base, head);
    expect(result.changes.map((c) => [c.pkg.name, c.kind, c.baselineUnavailable])).toEqual([
      ['ms', 'added', true],
      ['sneaky-new', 'added', true],
    ]);
    expect(result.diagnostics.map((d) => d.code)).toEqual([
      'unsupported-version',
      'baseline-unavailable',
    ]);
  });

  it('AC2.5 an unknown base commit produces git-error with the fetch-depth hint', async () => {
    const r = repo();
    const head = r.commit('only commit');
    const result = await collect(r, 'f'.repeat(40), head);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'git-error', side: 'both' }),
    ]);
    expect(result.diagnostics[0]?.message).toContain('fetch-depth: 0');
  });

  it('AC2.2 paths with spaces and unicode survive the -z round trip', async () => {
    const r = repo();
    const base = r.commit('empty');
    r.write('apps/wéb app/package-lock.json', packageLock({ ms: '2.1.3' }));
    const head = r.commit('add');
    const result = await collect(r, base, head);
    expect(result.lockfiles[0]?.path).toBe('apps/wéb app/package-lock.json');
    expect(names(result.changes)).toEqual(['added ms@2.1.3']);
  });

  it('AC3.6 AC4.1 Python lockfiles end to end: poetry (with pyproject) and requirements in one PR', async () => {
    const r = repo();
    r.write('svc/poetry.lock', fixture('poetry/v2-basic.lock'));
    r.write('svc/pyproject.toml', fixture('poetry/v2-basic.pyproject.toml'));
    r.write('tools/requirements-dev.txt', 'black==23.11.0\n');
    const base = r.commit('base');
    r.write(
      'svc/poetry.lock',
      fixture('poetry/v2-basic.lock').replace('version = "7.4.3"', 'version = "8.0.0"'),
    );
    r.write('tools/requirements-dev.txt', 'black==23.11.0\nruff==0.1.6\n');
    const head = r.commit('bump');
    const result = await collect(r, base, head);
    expect(names(result.changes)).toEqual(['changed pytest@8.0.0', 'added ruff@0.1.6']);
    expect(result.changes[0]).toMatchObject({
      direct: true,
      scope: 'development',
      pkg: { ecosystem: 'PyPI' },
    });
    expect(result.diagnostics).toEqual([]);
  });
});
