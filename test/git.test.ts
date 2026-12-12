import { describe, expect, it, vi } from 'vitest';

import {
  GitError,
  assertSha,
  createGit,
  hintFor,
  parseRawDiff,
  type ExecFn,
  type ExecOptions,
  type ExecOutput,
} from '../src/git.js';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const Z = '0'.repeat(40);

function header(oldMode: string, newMode: string, status: string) {
  return `:${oldMode} ${newMode} ${A} ${B} ${status}`;
}

describe('parseRawDiff', () => {
  it('AC1.1 parses add, modify, delete, type-change and rename entries', () => {
    const out = [
      header('000000', '100644', 'A'),
      'apps/web/package-lock.json',
      header('100644', '100644', 'M'),
      'pnpm-lock.yaml',
      header('100644', '000000', 'D'),
      'old/yarn.lock',
      header('120000', '100644', 'T'),
      'svc/uv.lock',
      header('100644', '100644', 'R087'),
      'a/package-lock.json',
      'b/package-lock.json',
      '',
    ].join('\0');
    expect(parseRawDiff(out)).toEqual([
      {
        status: 'A',
        oldMode: '000000',
        newMode: '100644',
        oldPath: 'apps/web/package-lock.json',
        newPath: 'apps/web/package-lock.json',
      },
      {
        status: 'M',
        oldMode: '100644',
        newMode: '100644',
        oldPath: 'pnpm-lock.yaml',
        newPath: 'pnpm-lock.yaml',
      },
      {
        status: 'D',
        oldMode: '100644',
        newMode: '000000',
        oldPath: 'old/yarn.lock',
        newPath: 'old/yarn.lock',
      },
      {
        status: 'T',
        oldMode: '120000',
        newMode: '100644',
        oldPath: 'svc/uv.lock',
        newPath: 'svc/uv.lock',
      },
      {
        status: 'R',
        oldMode: '100644',
        newMode: '100644',
        oldPath: 'a/package-lock.json',
        newPath: 'b/package-lock.json',
      },
    ]);
  });

  it('AC1.3 keeps symlink and submodule modes so detection can reject them', () => {
    const out = [
      header('000000', '120000', 'A'),
      'package-lock.json',
      header('000000', '160000', 'A'),
      'vendor/yarn.lock',
      '',
    ].join('\0');
    expect(parseRawDiff(out).map((e) => e.newMode)).toEqual(['120000', '160000']);
  });

  it('AC2.2 keeps paths with newlines, quotes and spaces intact (-z output)', () => {
    const path = 'we ird/"x"\n::error::/package-lock.json';
    expect(parseRawDiff([header('000000', '100644', 'A'), path, ''].join('\0'))[0]?.newPath).toBe(
      path,
    );
  });

  it('returns no entries for empty output', () => {
    expect(parseRawDiff('')).toEqual([]);
  });

  it('AC2.5 throws GitError on output it does not understand', () => {
    expect(() => parseRawDiff('garbage\0')).toThrow(GitError);
  });
});

describe('assertSha', () => {
  it.each([A, 'f'.repeat(64)])('AC2.2 accepts %s', (sha) => {
    expect(() => assertSha(sha)).not.toThrow();
  });

  it.each(['', 'HEAD', 'main', A.toUpperCase(), `${A}x`, '--output=/tmp/x', 'a'.repeat(39)])(
    'AC2.2 rejects %j',
    (sha) => {
      expect(() => assertSha(sha)).toThrow(GitError);
    },
  );
});

describe('hintFor', () => {
  it.each([
    ['fatal: bad object 1234', 'fetch-depth: 0'],
    [
      "fatal: ambiguous argument 'abc': unknown revision or path not in the working tree.",
      'fetch-depth: 0',
    ],
    ['fatal: Not a valid commit name 1234', 'fetch-depth: 0'],
    ["fatal: detected dubious ownership in repository at '/github/workspace'", 'safe.directory'],
    ['fatal: something else', 'git'],
  ])('AC2.5 %j → hint mentions %s', (stderr, needle) => {
    expect(hintFor(stderr)).toContain(needle);
  });
});

function stubExec(responses: Partial<ExecOutput>[]) {
  const calls: { cmd: string; args: string[]; opts: ExecOptions | undefined }[] = [];
  const exec = vi.fn<ExecFn>(async (cmd, args = [], opts) => {
    calls.push({ cmd, args, opts });
    const r = responses.shift() ?? {};
    return { exitCode: r.exitCode ?? 0, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  });
  return { exec, calls };
}

describe('createGit', () => {
  it('AC2.2 runs git with argument arrays, silent output and no thrown exit codes', async () => {
    const { exec, calls } = stubExec([{ stdout: `${Z}\n` }]);
    const git = createGit('/repo', exec);
    await expect(git.mergeBase(A, B)).resolves.toBe(Z);
    expect(calls[0]).toEqual({
      cmd: 'git',
      args: ['merge-base', A, B],
      opts: expect.objectContaining({
        cwd: '/repo',
        silent: true,
        ignoreReturnCode: true,
      }) as ExecOptions,
    });
  });

  it('AC2.1 show uses --no-textconv and <sha>:<path>', async () => {
    const { exec, calls } = stubExec([{ stdout: '{}' }]);
    await createGit('/repo', exec).show(A, 'apps/package-lock.json');
    expect(calls[0]?.args).toEqual([
      '--no-pager',
      'show',
      '--no-textconv',
      '--no-color',
      `${A}:apps/package-lock.json`,
    ]);
  });

  it('AC2.1 diffRaw uses -z, rename detection, full ids and no external diff or textconv', async () => {
    const { exec, calls } = stubExec([{ stdout: '' }]);
    await createGit('/repo', exec).diffRaw(A, B);
    expect(calls[0]?.args).toEqual([
      '--no-pager',
      'diff',
      '--raw',
      '-z',
      '-M',
      '--no-abbrev',
      '--no-ext-diff',
      '--no-textconv',
      '--no-color',
      A,
      B,
    ]);
  });

  it('AC2.3 blobSize parses the size and returns null for a missing path', async () => {
    const { exec } = stubExec([
      { stdout: '1234\n' },
      { exitCode: 128, stderr: "fatal: path 'x' does not exist in 'aaaa'" },
    ]);
    const git = createGit('/repo', exec);
    await expect(git.blobSize(A, 'package-lock.json')).resolves.toBe(1234);
    await expect(git.blobSize(A, 'x')).resolves.toBeNull();
  });

  it('AC2.5 blobSize: other git failures are errors, not "missing"', async () => {
    const { exec } = stubExec([{ exitCode: 128, stderr: 'fatal: bad object aaaa' }]);
    await expect(createGit('/repo', exec).blobSize(A, 'x')).rejects.toThrow(GitError);
  });

  it('AC2.5 blobSize: non-numeric output is an error', async () => {
    const { exec } = stubExec([{ stdout: 'lots\n' }]);
    await expect(createGit('/repo', exec).blobSize(A, 'x')).rejects.toThrow(GitError);
  });

  it('AC2.5 show: a non-zero exit is an error', async () => {
    const { exec } = stubExec([{ exitCode: 128, stderr: '' }]);
    const error = await createGit('/repo', exec)
      .show(A, 'package-lock.json')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GitError);
    expect((error as GitError).message).toBe('git exited with 128');
  });

  it('AC2.5 diffRaw: a non-zero exit is an error', async () => {
    const { exec } = stubExec([{ exitCode: 128, stderr: 'fatal: bad revision' }]);
    await expect(createGit('/repo', exec).diffRaw(A, B)).rejects.toThrow(GitError);
  });

  it('AC2.2 rejects an invalid SHA before running anything', async () => {
    const { exec } = stubExec([]);
    await expect(createGit('/repo', exec).show('HEAD', 'x')).rejects.toThrow(GitError);
    expect(exec).not.toHaveBeenCalled();
  });

  it('AC2.2 rejects paths containing NUL', async () => {
    const { exec } = stubExec([]);
    await expect(createGit('/repo', exec).show(A, 'a\0b')).rejects.toThrow(GitError);
    expect(exec).not.toHaveBeenCalled();
  });

  it('AC2.5 a non-zero exit becomes a GitError with a hint', async () => {
    const { exec } = stubExec([{ exitCode: 128, stderr: 'fatal: bad object deadbeef\nmore' }]);
    const error = await createGit('/repo', exec)
      .mergeBase(A, B)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GitError);
    expect((error as GitError).message).toContain('bad object deadbeef');
    expect((error as GitError).hint).toContain('fetch-depth: 0');
  });

  it('AC2.5 merge-base output that is not a SHA is an error', async () => {
    const { exec } = stubExec([{ stdout: 'nope\n' }]);
    await expect(createGit('/repo', exec).mergeBase(A, B)).rejects.toThrow(GitError);
  });
});
