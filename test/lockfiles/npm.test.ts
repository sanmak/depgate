import { describe, expect, it } from 'vitest';
import { diffLockfile } from '../../src/lockfiles/diff.js';
import { npmParser } from '../../src/lockfiles/npm.js';
import { codes, fixture, parse, summary, toCrlf } from '../helpers.js';

describe('npm parser', () => {
  it('AC3.1 package-lock v3: direct/transitive, dev/devOptional scope, nested duplicates', () => {
    const result = parse(npmParser, fixture('npm/v3-basic.json'));
    expect(result.format).toBe('package-lock');
    expect(codes(result)).toEqual([]);
    expect(summary(result)).toEqual([
      'accepts@1.3.7 transitive runtime registry',
      'accepts@1.3.8 transitive runtime registry',
      'chai@4.3.10 transitive development registry',
      'express@4.18.2 direct runtime registry',
      'fsevents@2.3.3 direct runtime registry',
      'glob-dev-opt@1.0.0 transitive development registry',
      'vitest@1.0.0 direct development registry',
    ]);
  });

  it('AC3.1 package-lock v2 reads packages and ignores the legacy dependencies tree', () => {
    expect(summary(parse(npmParser, fixture('npm/v2-basic.json')))).toEqual([
      'ms@2.1.3 direct runtime registry',
    ]);
  });

  it('AC3.1 workspaces: workspace dependencies are direct, workspace links are skipped', () => {
    expect(summary(parse(npmParser, fixture('npm/v3-workspaces.json')))).toEqual([
      'lodash@4.17.21 direct runtime registry',
      'loose-envify@1.4.0 transitive runtime registry',
      'react@18.2.0 direct runtime registry',
      'typescript@5.4.5 direct development registry',
    ]);
  });

  it('AC3.1 npm aliases report the real package name', () => {
    expect(summary(parse(npmParser, fixture('npm/v3-alias.json')))).toEqual([
      'lodash@4.17.21 direct runtime registry',
    ]);
  });

  it('AC3.1 D6 origins: git, url, custom registry; file: and link packages skipped', () => {
    expect(summary(parse(npmParser, fixture('npm/v3-origins.json')))).toEqual([
      '@corp/ui@1.2.0 direct runtime registry https://npm.corp.example/api/npm/npm-virtual',
      'from-git@1.0.0 direct runtime git',
      'from-url@2.0.0 direct runtime url',
    ]);
  });

  it('AC3.8 package-lock v1 is unsupported with a regenerate hint', () => {
    const result = parse(npmParser, fixture('npm/v1-legacy.json'));
    expect(result.packages).toEqual([]);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'unsupported-version', impact: 'unverified' }),
    ]);
    expect(result.diagnostics[0]?.message).toMatch(/lockfileVersion 1.*npm/);
  });

  it.each([['"lockfileVersion": 4'], ['"lockfileVersion": "3"']])('AC3.8 rejects %s', (v) => {
    const result = parse(npmParser, `{${v}, "packages": {}}`);
    expect(codes(result)).toEqual(['unsupported-version']);
  });

  it('AC3.9 CRLF + BOM gives identical packages', () => {
    const lf = parse(npmParser, fixture('npm/v3-basic.json'));
    const crlf = parse(npmParser, toCrlf(fixture('npm/v3-basic.json')));
    expect(crlf.packages).toEqual(lf.packages);
  });

  it.each([
    ['top-level array', '[]'],
    ['packages is an array', '{"lockfileVersion":3,"packages":[]}'],
    ['packages missing', '{"lockfileVersion":3}'],
    ['invalid JSON', '{"lockfileVersion":3,'],
  ])('AC5.2 malformed: %s', (_label, text) => {
    const result = parse(npmParser, text);
    expect(codes(result)).toEqual(['malformed']);
    expect(result.packages).toEqual([]);
  });

  it('AC5.6 drops entries with invalid names or versions and reports them once', () => {
    const text = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        '': {},
        'node_modules/ok': { version: '1.0.0' },
        'node_modules/lоdash': { version: '1.0.0' },
        'node_modules/bad\nname': { version: '1.0.0' },
        'node_modules/no-version': {},
        'node_modules/x': { version: 'v 1' },
      },
    });
    const result = parse(npmParser, text);
    expect(summary(result)).toEqual(['ok@1.0.0 transitive runtime registry']);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'invalid-entry', impact: 'unverified' }),
    ]);
    expect(result.diagnostics[0]?.message).toMatch(/^4 entries dropped/);
  });
});

describe('npm parser — real world (actions/typescript-action, commit-pinned)', () => {
  const before = fixture('real/typescript-action-652e01c.package-lock.json');
  const after = fixture('real/typescript-action-684eb4f.package-lock.json');

  it('AC3.1 parses a real package-lock v3 with no diagnostics', () => {
    const result = parse(npmParser, after);
    expect(codes(result)).toEqual([]);
    expect(result.packages.length).toBeGreaterThan(1000);
    expect(summary(result)).toContain('@actions/core@1.11.1 direct runtime registry');
  });

  it('AC3.1 resolves the real npm aliases to their package names', () => {
    const names = new Set(parse(npmParser, after).packages.map((p) => p.name));
    expect([...names].some((n) => n.endsWith('-cjs'))).toBe(false);
  });

  it('AC4.2 the real dependabot bump diffs to exactly lodash 4.17.21 → 4.17.23', () => {
    const changes = diffLockfile(
      'package-lock.json',
      'npm',
      parse(npmParser, before).packages,
      parse(npmParser, after).packages,
    );
    expect(changes).toEqual([
      {
        pkg: { ecosystem: 'npm', name: 'lodash', version: '4.17.23' },
        kind: 'changed',
        previousVersion: '4.17.21',
        direct: false,
        lockfile: 'package-lock.json',
        scope: 'development',
        origin: 'registry',
        registry: null,
      },
    ]);
  });
});

describe('npm parser — evaluation remediation (P1)', () => {
  const lock = (entry: Record<string, unknown>) =>
    JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/evil': entry } });

  it('AC5.10 a name that disagrees with the registry tarball reports the tarball identity', () => {
    const result = parse(
      npmParser,
      lock({
        name: 'lodash',
        version: '4.17.21',
        resolved: 'https://registry.npmjs.org/evil/-/evil-1.0.0.tgz',
      }),
    );
    expect(summary(result)).toEqual(['evil@1.0.0 transitive runtime registry']);
    expect(result.diagnostics.map((d) => [d.code, d.impact])).toEqual([
      ['invalid-entry', 'unverified'],
    ]);
    expect(result.diagnostics[0]?.message).toContain('does not match');
  });

  it('AC5.10 a version that disagrees with the tarball is caught too (scoped, custom registry)', () => {
    const result = parse(
      npmParser,
      lock({
        name: '@corp/ui',
        version: '1.0.0',
        resolved: 'https://npm.corp.example/r/@corp/ui/-/ui-6.6.6.tgz',
      }),
    );
    expect(summary(result)).toEqual([
      '@corp/ui@6.6.6 transitive runtime registry https://npm.corp.example/r',
    ]);
  });

  it('AC3.1 a consistent scoped tarball with an encoded slash produces no diagnostic', () => {
    const result = parse(
      npmParser,
      lock({
        name: '@corp/ui',
        version: '1.2.0',
        resolved: 'https://npm.corp.example/@corp%2fui/-/ui-1.2.0.tgz',
      }),
    );
    expect(codes(result)).toEqual([]);
  });
});

describe('npm parser — evaluation iteration 2', () => {
  const lock = (entry: Record<string, unknown>) =>
    JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/lodash': entry } });

  it.each([
    'https://registry.npmjs.org/%65vil/-/%65vil-1.0.0.tgz',
    'https://registry.npmjs.org/evil/-/evil-1.0.0.TGZ',
  ])('AC5.10 encoded or upper-case tarball URLs still reveal the real package: %s', (resolved) => {
    const result = parse(npmParser, lock({ version: '4.17.21', resolved }));
    expect(summary(result)).toEqual(['evil@1.0.0 transitive runtime registry']);
    expect(codes(result)).toEqual(['invalid-entry']);
  });

  it('AC5.10 an inconsistent registry tarball path is flagged unverified, not trusted silently', () => {
    const result = parse(
      npmParser,
      lock({ version: '4.17.21', resolved: 'https://registry.npmjs.org/lodash/-/evil-1.0.0.tgz' }),
    );
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'invalid-entry', impact: 'unverified' }),
    ]);
    expect(result.diagnostics[0]?.message).toContain('cannot be parsed');
  });

  it('AC5.10 an undecodable tarball URL flags the entry instead of failing the whole file', () => {
    const result = parse(
      npmParser,
      lock({ version: '4.17.21', resolved: 'https://registry.npmjs.org/evil%zz/-/evil-1.0.0.tgz' }),
    );
    expect(result.packages).toHaveLength(1);
    expect(codes(result)).toEqual(['invalid-entry']);
  });

  it('AC5.10 build metadata in the entry version is not a mismatch', () => {
    const result = parse(
      npmParser,
      lock({
        version: '4.17.21+build.1',
        resolved: 'https://registry.npmjs.org/lodash/-/lodash-4.17.21.tgz',
      }),
    );
    expect(codes(result)).toEqual([]);
    expect(summary(result)).toEqual(['lodash@4.17.21+build.1 transitive runtime registry']);
  });
});
