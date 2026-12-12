// Test-only helper that builds throwaway git repositories for integration tests.
// The only test file allowed to import node:child_process (eslint.config.mjs).
// Fixed git subcommands, argument arrays, no shell, temp directory only.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const IDENTITY = [
  '-c',
  'user.name=depgate-test',
  '-c',
  'user.email=test@example.invalid',
  '-c',
  'commit.gpgsign=false',
  '-c',
  'tag.gpgsign=false',
  '-c',
  'core.hooksPath=/dev/null',
  '-c',
  'init.defaultBranch=main',
];

export class TempRepo {
  readonly dir: string;

  constructor() {
    this.dir = mkdtempSync(join(tmpdir(), 'depgate-git-'));
    this.git('init', '-q');
  }

  git(...args: string[]): string {
    return execFileSync('git', [...IDENTITY, ...args], {
      cwd: this.dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  }

  write(path: string, content: string): this {
    const full = join(this.dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
    return this;
  }

  symlink(target: string, path: string): this {
    const full = join(this.dir, path);
    mkdirSync(dirname(full), { recursive: true });
    symlinkSync(target, full);
    return this;
  }

  remove(path: string): this {
    this.git('rm', '-q', '--', path);
    return this;
  }

  move(from: string, to: string): this {
    mkdirSync(dirname(join(this.dir, to)), { recursive: true });
    this.git('mv', '--', from, to);
    return this;
  }

  commit(message: string): string {
    this.git('add', '-A');
    this.git('commit', '-q', '--allow-empty', '-m', message);
    return this.git('rev-parse', 'HEAD');
  }

  dispose(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }
}

/** A minimal package-lock v3 with the given name → version map (all transitive, runtime). */
export function packageLock(
  packages: Record<string, string>,
  root: Record<string, string> = {},
): string {
  const entries: Record<string, unknown> = { '': { name: 'app', dependencies: root } };
  for (const [name, version] of Object.entries(packages)) {
    entries[`node_modules/${name}`] = {
      version,
      resolved: `https://registry.npmjs.org/${name}/-/${name.split('/').pop() ?? name}-${version}.tgz`,
    };
  }
  return `${JSON.stringify({ name: 'app', lockfileVersion: 3, requires: true, packages: entries }, null, 2)}\n`;
}
