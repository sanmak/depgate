import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALLOWED_HOSTS } from '../src/sources/http.js';

const readme = readFileSync(join(import.meta.dirname, '..', 'README.md'), 'utf8');

function egressBlock(): string {
  const start = readme.indexOf('<!-- egress-hosts:start -->');
  const end = readme.indexOf('<!-- egress-hosts:end -->');
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return readme.slice(start, end);
}

describe('README (M2-AC7.2)', () => {
  it('M2-AC7.2 the egress host list equals the client allowlist', () => {
    const hosts = [...egressBlock().matchAll(/^\| `([a-z0-9.-]+)` +\|/gm)].map((m) => m[1]);
    expect(hosts.sort()).toEqual([...ALLOWED_HOSTS].sort());
  });

  it('M2-AC7.2 says what is sent, that private package names reach OSV, caching, and no telemetry', () => {
    const block = egressBlock();
    expect(block).toMatch(/package names? and versions?/i);
    expect(block).toMatch(/private/i);
    expect(block).toMatch(/CVE ids?/i);
    expect(block).toMatch(/cach/i);
    expect(block).toMatch(/no telemetry/i);
  });

  it('M2-AC7.2 the status line is current and the supported lockfiles are listed', () => {
    expect(readme).not.toContain('M0 scaffold');
    for (const name of [
      'package-lock.json',
      'npm-shrinkwrap.json',
      'pnpm-lock.yaml',
      'yarn.lock',
      'requirements*.txt',
      'poetry.lock',
      'uv.lock',
    ]) {
      expect(readme).toContain(name);
    }
  });
});

describe('README (M3-AC8.7, M3-AC6.8)', () => {
  it('M3-AC8.7 the status line names M1, M2 and M3 and says the action still only logs', () => {
    const status = readme.split('\n').find((l) => l.startsWith('> **Status')) ?? '';
    for (const m of ['M1', 'M2', 'M3']) expect(status).toContain(m);
    expect(status).toMatch(/only logs/);
    expect(readme).not.toContain('Planned for M3');
  });

  it('M3-AC8.7 lists every trust check and the provenance caveat', () => {
    for (const rule of [
      'not-found',
      'malicious',
      'typosquat',
      'new-package',
      'fresh-version',
      'provenance-regression',
      'install-scripts',
      'low-adoption',
      'deprecated',
    ])
      expect(readme).toContain(`\`${rule}\``);
    expect(readme).toMatch(/provenance proves where a package was built, not that it is safe/i);
  });

  it('M3-AC8.7 says what each registry host receives and the private-package rule', () => {
    const block = egressBlock();
    expect(block).toMatch(/registry\.npmjs\.org.*Names and versions/);
    expect(block).toMatch(/api\.npmjs\.org.*Names of the npm packages/);
    expect(block).toMatch(/pypi\.org.*file names taken from PyPI/);
    expect(block).toMatch(
      /private registries, git or URL sources are \*\*never\*\* sent to `registry\.npmjs\.org`, `api\.npmjs\.org` or `pypi\.org`/,
    );
  });

  it('M3-AC6.8 the popular-list hosts are contacted only by a maintainer', () => {
    const block = egressBlock();
    expect(block).toMatch(/npm run update-popular/);
    expect(block).toMatch(/never contacts the list sources/);
  });
});
