// Picks the changed lockfiles out of a `git diff --raw` listing (AC1.1–AC1.7).

import type { RawDiffEntry } from '../git.js';
import type { Diagnostic, LockfileFamily } from '../types.js';
import { MAX_LOCKFILES } from './limits.js';

const EXACT: Record<string, LockfileFamily> = {
  'package-lock.json': 'npm-lock',
  'npm-shrinkwrap.json': 'npm-lock',
  'pnpm-lock.yaml': 'pnpm-lock',
  'yarn.lock': 'yarn-lock',
  'poetry.lock': 'poetry-lock',
  'uv.lock': 'uv-lock',
};
const REQUIREMENTS = /^requirements.*\.txt$/;
const REGULAR = new Set(['100644', '100755']);

export interface SelectedLockfile {
  /** Path in head (or the deleted path). */
  path: string;
  /** Path to read in the diff base, or null when the base is empty. */
  basePath: string | null;
  family: LockfileFamily;
  status: 'added' | 'modified' | 'renamed' | 'deleted';
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function dirname(path: string): string {
  const i = path.lastIndexOf('/');
  return i === -1 ? '' : path.slice(0, i + 1);
}

export function familyForPath(path: string): LockfileFamily | null {
  if (path.split('/').includes('node_modules')) return null;
  const name = basename(path);
  if (Object.hasOwn(EXACT, name)) return EXACT[name] ?? null;
  return REQUIREMENTS.test(name) ? 'requirements' : null;
}

export function manifestPathFor(path: string, family: LockfileFamily): string | null {
  if (family === 'yarn-lock') return `${dirname(path)}package.json`;
  if (family === 'poetry-lock') return `${dirname(path)}pyproject.toml`;
  return null;
}

export function selectLockfiles(entries: RawDiffEntry[]): {
  selected: SelectedLockfile[];
  diagnostics: Diagnostic[];
} {
  const selected: SelectedLockfile[] = [];
  const diagnostics: Diagnostic[] = [];

  for (const e of entries) {
    const newFamily = familyForPath(e.newPath);
    const oldFamily = familyForPath(e.oldPath);

    if (e.status === 'D' || (newFamily === null && oldFamily !== null && e.status === 'R')) {
      if (oldFamily) {
        selected.push({
          path: e.oldPath,
          basePath: e.oldPath,
          family: oldFamily,
          status: 'deleted',
        });
      }
      continue;
    }
    if (newFamily === null) continue;

    if (!REGULAR.has(e.newMode)) {
      diagnostics.push({
        lockfile: e.newPath,
        side: 'head',
        code: 'not-regular-file',
        impact: 'unverified',
        message: `lockfile is not a regular file (mode ${e.newMode}); not read`,
      });
      continue;
    }

    const baseRegular = REGULAR.has(e.oldMode);
    if (e.status === 'A') {
      selected.push({ path: e.newPath, basePath: null, family: newFamily, status: 'added' });
    } else if (e.status === 'R' || e.status === 'C') {
      const sameFamily = oldFamily === newFamily && baseRegular;
      selected.push({
        path: e.newPath,
        basePath: sameFamily && e.status === 'R' ? e.oldPath : null,
        family: newFamily,
        status: e.status === 'R' ? 'renamed' : 'added',
      });
    } else {
      selected.push({
        path: e.newPath,
        basePath: baseRegular ? e.newPath : null,
        family: newFamily,
        status: 'modified',
      });
    }
  }

  selected.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if (selected.length > MAX_LOCKFILES) {
    const skipped = selected.splice(MAX_LOCKFILES);
    diagnostics.push({
      lockfile: '',
      side: 'head',
      code: 'too-many-lockfiles',
      impact: 'unverified',
      message: `${skipped.length} more changed lockfile(s) not checked (limit ${MAX_LOCKFILES}), first: ${skipped[0]?.path ?? ''}`,
    });
  }
  return { selected, diagnostics };
}
