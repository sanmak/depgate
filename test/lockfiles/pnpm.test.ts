import { describe, expect, it } from 'vitest';
import { pnpmParser } from '../../src/lockfiles/pnpm.js';
import { codes, fixture, parse, summary, toCrlf } from '../helpers.js';

describe('pnpm parser', () => {
  it('AC3.2 v9: direct from importers, peer suffixes stripped, scope by reachability', () => {
    const result = parse(pnpmParser, fixture('pnpm/v9-basic.yaml'));
    expect(result.format).toBe('pnpm-lock');
    expect(codes(result)).toEqual([]);
    expect(summary(result)).toEqual([
      '@types/node@20.0.0 direct development registry',
      'accepts@1.3.8 transitive runtime registry',
      'express@4.18.2 direct runtime registry',
      'fsevents@2.3.3 direct runtime registry',
      'orphan@1.0.0 transitive unknown registry',
      'tinypool@0.8.0 transitive development registry',
      'vitest@1.0.0 direct development registry',
    ]);
  });

  it('AC3.2 v9 monorepo: every importer counts; link: and directory packages skipped', () => {
    expect(summary(parse(pnpmParser, fixture('pnpm/v9-monorepo.yaml')))).toEqual([
      'loose-envify@1.4.0 transitive runtime registry',
      'ms@2.1.3 direct runtime registry',
      'react@18.2.0 direct runtime registry',
      'typescript@5.4.5 direct development registry',
    ]);
  });

  it('AC3.2 v9 aliases resolve to the real name; nested peer suffixes are stripped', () => {
    expect(summary(parse(pnpmParser, fixture('pnpm/v9-peers-alias.yaml')))).toEqual([
      '@vitest/coverage-v8@4.1.6 direct runtime registry',
      'string-width@4.2.3 direct runtime registry',
      'vitest@4.1.6 transitive runtime registry',
    ]);
  });

  it('AC3.2 D6 origins: tarball URL, custom registry tarball, git resolution', () => {
    expect(summary(parse(pnpmParser, fixture('pnpm/v9-origins.yaml')))).toEqual([
      '@corp/ui@1.2.0 direct runtime registry https://npm.corp.example',
      'from-git@1.0.0 direct runtime url',
      'from-url@2.0.0 direct runtime url',
      'repo-dep@3.0.0 transitive unknown git',
    ]);
  });

  it('AC3.2 v6 single project (top-level dependencies, leading-slash keys)', () => {
    expect(summary(parse(pnpmParser, fixture('pnpm/v6-basic.yaml')))).toEqual([
      'accepts@1.3.8 transitive runtime registry',
      'express@4.18.2 direct runtime registry',
      'tinypool@0.8.0 transitive development registry',
      'vitest@1.0.0 direct development registry',
    ]);
  });

  it('AC3.8 accepts lockfileVersion 6.1 (major 6)', () => {
    expect(summary(parse(pnpmParser, fixture('pnpm/v6.1-basic.yaml')))).toEqual([
      'ms@2.1.3 direct runtime registry',
    ]);
  });

  it.each([['v5-legacy.yaml'], ['lockfileVersion: 10.0\npackages: {}\n'], ['packages: {}\n']])(
    'AC3.8 unsupported version: %s',
    (input) => {
      const text = input.endsWith('.yaml') ? fixture(`pnpm/${input}`) : input;
      const result = parse(pnpmParser, text);
      expect(codes(result)).toEqual(['unsupported-version']);
      expect(result.packages).toEqual([]);
    },
  );

  it('AC3.9 CRLF + BOM gives identical packages', () => {
    const lf = parse(pnpmParser, fixture('pnpm/v9-basic.yaml'));
    expect(parse(pnpmParser, toCrlf(fixture('pnpm/v9-basic.yaml'))).packages).toEqual(lf.packages);
  });

  it.each([
    ['not a mapping', "- lockfileVersion: '9.0'\n"],
    ['packages is a list', "lockfileVersion: '9.0'\npackages: [a]\n"],
    ['YAML error', "lockfileVersion: '9.0'\npackages: {a: [\n"],
  ])('AC5.2 malformed: %s', (_label, text) => {
    expect(codes(parse(pnpmParser, text))).toEqual(['malformed']);
  });
});

describe('pnpm parser — real world (unjs/defu, commit-pinned)', () => {
  const result = parse(pnpmParser, fixture('real/defu-82632b6.pnpm-lock.yaml'));

  it('AC3.2 parses a real v9 lockfile with no diagnostics', () => {
    expect(codes(result)).toEqual([]);
    expect(result.packages.length).toBeGreaterThan(200);
    expect(summary(result)).toContain('@vitest/coverage-v8@4.1.6 direct development registry');
    expect(summary(result)).toContain('typescript@6.0.3 direct development registry');
  });

  it('AC3.2 a devDependencies-only project has no runtime packages', () => {
    expect(result.packages.filter((p) => p.scope === 'runtime')).toEqual([]);
  });

  it('AC3.2 no version keeps a peer suffix', () => {
    expect(result.packages.filter((p) => p.version.includes('('))).toEqual([]);
  });
});

describe('pnpm parser — evaluation iteration 2', () => {
  it('AC5.10 a package key that disagrees with its resolution tarball reports the tarball identity', () => {
    const text =
      "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      lodash:\n        specifier: ^4\n        version: 4.17.21\npackages:\n  lodash@4.17.21:\n    resolution: {integrity: sha512-A, tarball: https://registry.npmjs.org/evil/-/evil-1.0.0.tgz}\nsnapshots:\n  lodash@4.17.21: {}\n";
    const result = parse(pnpmParser, text);
    expect(result.packages.map((p) => `${p.name}@${p.version}`)).toEqual(['evil@1.0.0']);
    expect(codes(result)).toEqual(['invalid-entry']);
  });
});
