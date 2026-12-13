// The only process boundary in depgate (design D1). Runs a fixed set of read-only
// git subcommands with argument arrays (no shell), silent output, and validated
// SHAs. Nothing from the PR is ever executed. ESLint forbids @actions/exec elsewhere.

import { getExecOutput, type ExecOptions, type ExecOutput } from '@actions/exec';

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const HEADER = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([ACDMRTUX])(\d*)$/;

export type RawStatus = 'A' | 'C' | 'D' | 'M' | 'R' | 'T' | 'U' | 'X';

export interface RawDiffEntry {
  status: RawStatus;
  oldMode: string;
  newMode: string;
  oldPath: string;
  newPath: string;
}

export interface Git {
  mergeBase(a: string, b: string): Promise<string>;
  /** Throws GitError when the commit is not in the checkout (e.g. a shallow clone). */
  assertCommit(sha: string): Promise<void>;
  diffRaw(from: string, to: string): Promise<RawDiffEntry[]>;
  /** Blob size in bytes, or null if the path does not exist at that commit. */
  blobSize(sha: string, path: string): Promise<number | null>;
  show(sha: string, path: string): Promise<string>;
}

export class GitError extends Error {
  override name = 'GitError';
  constructor(
    message: string,
    readonly hint: string = hintFor(message),
  ) {
    super(message);
  }
}

export function assertSha(sha: string): void {
  if (!SHA.test(sha))
    throw new GitError(
      'invalid commit SHA',
      'The event payload did not contain a valid commit SHA.',
    );
}

function assertPath(path: string): void {
  if (path === '' || path.includes('\0'))
    throw new GitError('invalid path', 'Paths must be non-empty and contain no NUL.');
}

export function hintFor(stderr: string): string {
  if (/dubious ownership/i.test(stderr)) {
    return 'git refused the checkout as unsafe (dubious ownership). Run actions/checkout in the same job, or add the workspace to safe.directory.';
  }
  if (
    /bad object|unknown revision|not a valid (?:commit|object) name|no merge base|bad revision/i.test(
      stderr,
    )
  ) {
    return 'The base or head commit is missing. Use actions/checkout with fetch-depth: 0.';
  }
  return 'git failed; see the debug log for details.';
}

/** Parses `git diff --raw -z` output. Paths are kept byte-for-byte (decoded as UTF-8). */
export function parseRawDiff(stdout: string): RawDiffEntry[] {
  const tokens = stdout.split('\0');
  const entries: RawDiffEntry[] = [];
  let i = 0;
  while (i < tokens.length) {
    const head = tokens[i++];
    if (head === undefined || head === '') continue;
    const match = HEADER.exec(head);
    if (!match) throw new GitError('unexpected git diff output');
    const [, oldMode = '', newMode = '', status = 'X'] = match;
    const first = tokens[i++];
    if (first === undefined) throw new GitError('truncated git diff output');
    let second = first;
    if (status === 'R' || status === 'C') {
      const next = tokens[i++];
      if (next === undefined) throw new GitError('truncated git diff output');
      second = next;
    }
    entries.push({
      status: status as RawStatus,
      oldMode,
      newMode,
      oldPath: first,
      newPath: second,
    });
  }
  return entries;
}

export type ExecFn = (cmd: string, args?: string[], options?: ExecOptions) => Promise<ExecOutput>;
export type { ExecOptions, ExecOutput };

export function createGit(cwd: string, exec: ExecFn = getExecOutput): Git {
  async function run(args: string[]): Promise<ExecOutput> {
    return exec('git', args, { cwd, silent: true, ignoreReturnCode: true });
  }

  function fail(out: ExecOutput): never {
    const firstLine =
      out.stderr.split('\n').find((l) => l.trim() !== '') ?? `git exited with ${out.exitCode}`;
    throw new GitError(firstLine.slice(0, 200));
  }

  return {
    async mergeBase(a, b) {
      assertSha(a);
      assertSha(b);
      const out = await run(['merge-base', a, b]);
      if (out.exitCode !== 0) fail(out);
      const sha = out.stdout.trim();
      assertSha(sha);
      return sha;
    },

    async assertCommit(sha) {
      assertSha(sha);
      const out = await run(['cat-file', '-e', `${sha}^{commit}`]);
      if (out.exitCode !== 0)
        throw new GitError(
          `commit ${sha} is not available`,
          'The base or head commit is missing. Use actions/checkout with fetch-depth: 0.',
        );
    },

    async diffRaw(from, to) {
      assertSha(from);
      assertSha(to);
      const out = await run([
        '--no-pager',
        'diff',
        '--raw',
        '-z',
        '-M',
        '--no-abbrev',
        '--no-ext-diff',
        '--no-textconv',
        '--no-color',
        from,
        to,
      ]);
      if (out.exitCode !== 0) fail(out);
      return parseRawDiff(out.stdout);
    },

    async blobSize(sha, path) {
      assertSha(sha);
      assertPath(path);
      const out = await run(['cat-file', '-s', `${sha}:${path}`]);
      if (out.exitCode !== 0) {
        if (/does not exist|exists on disk, but not in|not a valid object name/i.test(out.stderr))
          return null;
        fail(out);
      }
      const size = Number.parseInt(out.stdout.trim(), 10);
      if (!Number.isSafeInteger(size) || size < 0)
        throw new GitError('unexpected git cat-file output');
      return size;
    },

    async show(sha, path) {
      assertSha(sha);
      assertPath(path);
      const out = await run([
        '--no-pager',
        'show',
        '--no-textconv',
        '--no-color',
        `${sha}:${path}`,
      ]);
      if (out.exitCode !== 0) fail(out);
      return out.stdout;
    },
  };
}
