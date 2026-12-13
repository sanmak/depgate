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
  it('M3-AC8.7 the status line names the milestones and says what the action does today', () => {
    const status = readme.split('\n').find((l) => l.startsWith('> **Status')) ?? '';
    for (const m of ['M1', 'M2', 'M3', 'M4']) expect(status).toContain(m);
    expect(status).toMatch(/comment is not built yet/);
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

describe('README (M4-AC8.10)', () => {
  it('M4-AC8.10 the documented config is valid and shows the real defaults', async () => {
    const { parseConfig, resolvePolicy } = await import('../src/policy/config.js');
    const yaml = /```yaml\n(mode: warn[\s\S]*?)```/.exec(readme)?.[1] ?? '';
    const unset = { mode: undefined, failClosed: undefined };
    const documented = resolvePolicy(unset, parseConfig(yaml));
    const defaults = resolvePolicy(unset, null);
    expect(documented.ignore).toHaveLength(1);
    expect({
      ...documented,
      source: 'default',
      ignore: [],
      trust: { ...documented.trust, allowScopes: [], allowPackages: [] },
    }).toEqual(defaults);
  });

  it('M4-AC8.10 says what GitHub receives and that only GitHub does', () => {
    const block = egressBlock();
    expect(block).toMatch(/api\.github\.com.*Repository name, pull request number and.*token/);
    expect(block).toMatch(/token is sent only to `api\.github\.com`/);
    expect(block).not.toContain('Nothing about your repository is sent');
  });

  it('M4-AC8.10 documents the base-branch rule and the two label caveats', () => {
    expect(readme).toMatch(/read from the tip of your base branch, never from the pull request/);
    expect(readme).toMatch(/Adding the label does not start a run/);
    expect(readme).toMatch(/stays in force after new pushes/);
  });
});
