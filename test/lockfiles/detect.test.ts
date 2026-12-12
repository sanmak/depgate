import { describe, expect, it } from 'vitest';
import type { RawDiffEntry } from '../../src/git.js';
import { familyForPath, manifestPathFor, selectLockfiles } from '../../src/lockfiles/detect.js';

function entry(
  status: RawDiffEntry['status'],
  newPath: string,
  opts: Partial<RawDiffEntry> = {},
): RawDiffEntry {
  return {
    status,
    oldMode: status === 'A' ? '000000' : '100644',
    newMode: status === 'D' ? '000000' : '100644',
    oldPath: newPath,
    newPath,
    ...opts,
  };
}

describe('familyForPath', () => {
  it.each([
    ['package-lock.json', 'npm-lock'],
    ['npm-shrinkwrap.json', 'npm-lock'],
    ['apps/web/package-lock.json', 'npm-lock'],
    ['pnpm-lock.yaml', 'pnpm-lock'],
    ['a/b/c/yarn.lock', 'yarn-lock'],
    ['requirements.txt', 'requirements'],
    ['svc/requirements-dev.txt', 'requirements'],
    ['requirements_test.txt', 'requirements'],
    ['poetry.lock', 'poetry-lock'],
    ['py/uv.lock', 'uv-lock'],
  ])('AC1.1 %s → %s', (path, family) => {
    expect(familyForPath(path)).toBe(family);
  });

  it.each([
    'package-lock.json.bak',
    'my-yarn.lock',
    'Requirements.txt.orig',
    'requirements.in',
    'yarn.lock/x',
    'node_modules/foo/package-lock.json',
    'apps/web/node_modules/yarn.lock',
    'package.json',
    'pnpm-lock.yml',
    'Pipfile.lock',
    'bun.lock',
  ])('AC1.2 ignores %s', (path) => {
    expect(familyForPath(path)).toBeNull();
  });
});

describe('selectLockfiles', () => {
  it('AC1.1 selects changed lockfiles at any depth and ignores other files', () => {
    const { selected, diagnostics } = selectLockfiles([
      entry('M', 'src/index.ts'),
      entry('M', 'apps/web/package-lock.json'),
      entry('M', 'pnpm-lock.yaml'),
    ]);
    expect(selected.map((s) => s.path)).toEqual(['apps/web/package-lock.json', 'pnpm-lock.yaml']);
    expect(diagnostics).toEqual([]);
  });

  it('AC1.5 an added lockfile has no base path', () => {
    const { selected } = selectLockfiles([entry('A', 'package-lock.json')]);
    expect(selected).toEqual([
      { path: 'package-lock.json', basePath: null, family: 'npm-lock', status: 'added' },
    ]);
  });

  it('AC1.6 a deleted lockfile is listed with status deleted', () => {
    const { selected } = selectLockfiles([entry('D', 'yarn.lock')]);
    expect(selected).toEqual([
      { path: 'yarn.lock', basePath: 'yarn.lock', family: 'yarn-lock', status: 'deleted' },
    ]);
  });

  it('AC1.4 a same-family rename borrows the old path as base', () => {
    const { selected } = selectLockfiles([
      entry('R', 'b/package-lock.json', { oldPath: 'a/package-lock.json' }),
    ]);
    expect(selected[0]).toEqual({
      path: 'b/package-lock.json',
      basePath: 'a/package-lock.json',
      family: 'npm-lock',
      status: 'renamed',
    });
  });

  it.each([
    ['notes.json.bak', 'non-lockfile'],
    ['pnpm-lock.yaml', 'different family'],
    ['npm-shrinkwrap.json', 'same family, different file'],
  ])('AC1.4 rename from %s (%s)', (oldPath) => {
    const { selected } = selectLockfiles([entry('R', 'package-lock.json', { oldPath })]);
    const expectedBase = oldPath === 'npm-shrinkwrap.json' ? oldPath : null;
    expect(selected[0]?.basePath).toBe(expectedBase);
  });

  it('AC1.4 a rename away from a lockfile name counts as deleting the lockfile', () => {
    const { selected } = selectLockfiles([entry('R', 'old.lock.bak', { oldPath: 'yarn.lock' })]);
    expect(selected).toEqual([
      { path: 'yarn.lock', basePath: 'yarn.lock', family: 'yarn-lock', status: 'deleted' },
    ]);
  });

  it('AC1.3 a symlinked or submodule lockfile in head is not read and is reported', () => {
    const { selected, diagnostics } = selectLockfiles([
      entry('A', 'package-lock.json', { newMode: '120000' }),
      entry('M', 'vendor/yarn.lock', { newMode: '160000' }),
    ]);
    expect(selected).toEqual([]);
    expect(diagnostics.map((d) => [d.lockfile, d.code, d.side, d.impact])).toEqual([
      ['package-lock.json', 'not-regular-file', 'head', 'unverified'],
      ['vendor/yarn.lock', 'not-regular-file', 'head', 'unverified'],
    ]);
  });

  it('AC1.3 a base that was a symlink is treated as empty', () => {
    const { selected } = selectLockfiles([entry('T', 'package-lock.json', { oldMode: '120000' })]);
    expect(selected[0]?.basePath).toBeNull();
  });

  it('AC1.1 executable lockfiles (100755) are regular files', () => {
    const { selected } = selectLockfiles([
      entry('M', 'yarn.lock', { newMode: '100755', oldMode: '100755' }),
    ]);
    expect(selected[0]?.basePath).toBe('yarn.lock');
  });

  it('AC1.7 caps at 100 lockfiles in code-unit order and reports the rest', () => {
    const entries = Array.from({ length: 101 }, (_, i) =>
      entry('M', `p${String(i).padStart(3, '0')}/yarn.lock`),
    );
    entries.reverse();
    const { selected, diagnostics } = selectLockfiles(entries);
    expect(selected).toHaveLength(100);
    expect(selected[0]?.path).toBe('p000/yarn.lock');
    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: 'too-many-lockfiles',
        side: 'head',
        impact: 'unverified',
        lockfile: '',
      }),
    ]);
    expect(diagnostics[0]?.message).toContain('p100/yarn.lock');
  });

  it('AC1.7 sorts by UTF-16 code units, not locale', () => {
    const { selected } = selectLockfiles([
      entry('M', 'b/yarn.lock'),
      entry('M', 'B/yarn.lock'),
      entry('M', 'a/yarn.lock'),
    ]);
    expect(selected.map((s) => s.path)).toEqual(['B/yarn.lock', 'a/yarn.lock', 'b/yarn.lock']);
  });
});

describe('manifestPathFor', () => {
  it.each([
    ['yarn.lock', 'yarn-lock', 'package.json'],
    ['apps/web/yarn.lock', 'yarn-lock', 'apps/web/package.json'],
    ['svc/poetry.lock', 'poetry-lock', 'svc/pyproject.toml'],
    ['package-lock.json', 'npm-lock', null],
    ['uv.lock', 'uv-lock', null],
  ] as const)('%s → %s', (path, family, expected) => {
    expect(manifestPathFor(path, family)).toBe(expected);
  });
});
