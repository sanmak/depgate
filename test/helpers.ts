import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runParser } from '../src/lockfiles/collector.js';
import { ParseBudget } from '../src/lockfiles/limits.js';
import type { LockfileParser, ParsedLockfile, ResolvedPackage } from '../src/types.js';

export const fixturesDir = join(import.meta.dirname, 'fixtures');
export const hostileDir = join(import.meta.dirname, 'hostile');

export function fixture(rel: string): string {
  return readFileSync(join(fixturesDir, rel), 'utf8');
}

export function hostile(rel: string): string {
  return readFileSync(join(hostileDir, rel), 'utf8');
}

const BOM = String.fromCharCode(0xfeff);

export function toCrlf(text: string): string {
  return `${BOM}${text.replace(/\r?\n/g, '\r\n')}`;
}

export function parse(
  parser: LockfileParser,
  content: string,
  opts: { path?: string; manifest?: string; manifestProblem?: string; budgetMs?: number } = {},
): ParsedLockfile {
  return runParser(
    parser,
    {
      path: opts.path ?? 'lockfile',
      content,
      manifest: opts.manifest,
      manifestProblem: opts.manifestProblem,
    },
    new ParseBudget(opts.budgetMs ?? 60_000),
  );
}

/** Compact `name@version` view with flags, sorted, for readable assertions. */
export function summary(result: ParsedLockfile): string[] {
  return result.packages
    .map((p: ResolvedPackage) => {
      const flags = [p.direct ? 'direct' : 'transitive', p.scope, p.origin];
      if (p.registry) flags.push(p.registry);
      return `${p.name}@${p.version} ${flags.join(' ')}`;
    })
    .sort();
}

export function codes(result: ParsedLockfile): string[] {
  return result.diagnostics.map((d) => d.code);
}
