import { describe, expect, it } from 'vitest';
import { yarnParser } from '../../src/lockfiles/yarn.js';
import { codes, fixture, parse, summary, toCrlf } from '../helpers.js';

const v1Manifest = fixture('yarn/v1-basic.package.json');

describe('yarn v1 parser', () => {
  it('AC3.3a direct and scope from the sibling package.json', () => {
    const result = parse(yarnParser, fixture('yarn/v1-basic.lock'), { manifest: v1Manifest });
    expect(result.format).toBe('yarn-v1');
    expect(codes(result)).toEqual([]);
    expect(summary(result)).toEqual([
      '@babel/code-frame@7.22.13 transitive unknown registry',
      'chalk@2.4.2 transitive unknown registry',
      'express@4.18.2 direct runtime registry',
      'jest@29.7.0 direct development registry',
    ]);
  });

  it('AC3.10 without a manifest: all packages, direct=false, manifest-unavailable (degraded)', () => {
    const result = parse(yarnParser, fixture('yarn/v1-basic.lock'), {
      manifestProblem: 'package.json not found',
    });
    expect(result.packages).toHaveLength(4);
    expect(result.packages.every((p) => !p.direct && p.scope === 'unknown')).toBe(true);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'manifest-unavailable', impact: 'degraded' }),
    ]);
    expect(result.diagnostics[0]?.message).toContain('package.json not found');
  });

  it('AC3.10 a malformed manifest is reported and ignored', () => {
    const result = parse(yarnParser, fixture('yarn/v1-basic.lock'), { manifest: '{' });
    expect(codes(result)).toEqual(['manifest-unavailable']);
    expect(result.packages).toHaveLength(4);
  });

  it('AC3.3a npm: aliases report the real name', () => {
    const manifest = JSON.stringify({
      dependencies: { 'string-width-cjs': 'npm:string-width@^4.2.0' },
    });
    expect(summary(parse(yarnParser, fixture('yarn/v1-alias.lock'), { manifest }))).toEqual([
      'string-width@4.2.3 direct runtime registry',
    ]);
  });

  it('AC3.3a AC5.8 multi-range keys collapse to one entry; a repeated key: last wins', () => {
    expect(
      summary(parse(yarnParser, fixture('yarn/v1-multi-range.lock'), { manifest: '{}' })),
    ).toEqual([
      'acorn@5.7.4 transitive unknown registry',
      'acorn@8.11.2 transitive unknown registry',
    ]);
  });

  it('AC3.3a D6 origins: git, url, custom registry, http default registry; file: skipped', () => {
    expect(summary(parse(yarnParser, fixture('yarn/v1-origins.lock'), { manifest: '{}' }))).toEqual(
      [
        '@corp/ui@1.2.0 transitive unknown registry https://npm.corp.example',
        'from-git@1.0.0 transitive unknown git',
        'from-url@2.0.0 transitive unknown url',
        'onetime@1.1.0 transitive unknown registry',
      ],
    );
  });

  it('AC3.9 CRLF + BOM gives identical packages', () => {
    const lf = parse(yarnParser, fixture('yarn/v1-basic.lock'), { manifest: v1Manifest });
    const crlf = parse(yarnParser, toCrlf(fixture('yarn/v1-basic.lock')), {
      manifest: toCrlf(v1Manifest),
    });
    expect(crlf.packages).toEqual(lf.packages);
  });

  it.each([
    ['unterminated quote', '# yarn lockfile v1\n\nms@^2:\n  version "2.1.3\n'],
    ['bad indentation', '# yarn lockfile v1\n\nms@^2:\n   version "2.1.3"\n'],
    ['field outside an entry', '# yarn lockfile v1\n\n  version "2.1.3"\n'],
    ['header without colon', '# yarn lockfile v1\n\nms@^2\n  version "2.1.3"\n'],
    ['nested line without parent', '# yarn lockfile v1\n\nms@^2:\n    chalk "^2"\n'],
  ])('AC5.2 malformed v1: %s', (_label, text) => {
    expect(codes(parse(yarnParser, text, { manifest: '{}' }))).toEqual(['malformed']);
  });

  it('AC5.6 an entry without a version is dropped and counted', () => {
    const text =
      '# yarn lockfile v1\n\nms@^2:\n  resolved "https://registry.yarnpkg.com/ms/-/ms-2.1.3.tgz"\n';
    expect(codes(parse(yarnParser, text, { manifest: '{}' }))).toEqual(['invalid-entry']);
  });
});

describe('yarn berry parser', () => {
  const manifest = fixture('yarn/berry-basic.package.json');

  it('AC3.3b packages from resolution; direct from workspace entries; scope from manifest', () => {
    const result = parse(yarnParser, fixture('yarn/berry-basic.lock'), { manifest });
    expect(result.format).toBe('yarn-berry');
    expect(codes(result)).toEqual([]);
    expect(summary(result)).toEqual([
      'chalk@2.4.2 transitive unknown registry',
      'express@4.18.2 direct runtime registry',
      'jest@29.7.0 direct development registry',
      'string-width@4.2.3 transitive unknown registry',
    ]);
  });

  it('AC3.3b workspaces: deps of every workspace entry are direct; workspace entries skipped', () => {
    const result = parse(yarnParser, fixture('yarn/berry-workspaces.lock'), {
      manifestProblem: 'missing',
    });
    expect(summary(result)).toEqual([
      'loose-envify@1.4.0 transitive unknown registry',
      'ms@2.1.3 direct unknown registry',
      'react@18.2.0 direct unknown registry',
    ]);
    expect(codes(result)).toEqual(['manifest-unavailable']);
  });

  it('AC3.3b D6 protocols: patch/portal/link/file skipped; git and https classified', () => {
    expect(
      summary(parse(yarnParser, fixture('yarn/berry-protocols.lock'), { manifest: '{}' })),
    ).toEqual([
      'from-git@1.0.0 transitive unknown git',
      'from-url@2.0.0 transitive unknown url',
      'typescript@5.4.5 transitive unknown registry',
    ]);
  });

  it.each(['berry-v3-metadata.lock', 'berry-v11-metadata.lock', 'no-marker.lock'])(
    'AC3.8 unsupported: %s',
    (file) => {
      const result = parse(yarnParser, fixture(`yarn/${file}`), { manifest: '{}' });
      expect(codes(result)).toEqual(['unsupported-version']);
      expect(result.packages).toEqual([]);
    },
  );

  it('AC5.1 berry is parsed with the safe YAML loader (tags rejected)', () => {
    const text = '__metadata:\n  version: 8\n"ms@npm:2.1.3": !!js/function "x"\n';
    expect(codes(parse(yarnParser, text, { manifest: '{}' }))).toEqual(['malformed']);
  });
});

describe('yarn parser — real world (commit-pinned)', () => {
  it('AC3.3a yarnpkg/yarn (classic) parses with no diagnostics', () => {
    const result = parse(yarnParser, fixture('real/yarn-classic-c2dda50.yarn.lock'), {
      manifest: fixture('real/yarn-classic-c2dda50.package.json'),
    });
    expect(result.format).toBe('yarn-v1');
    expect(codes(result)).toEqual([]);
    expect(result.packages.length).toBeGreaterThan(900);
    expect(result.packages.some((p) => p.direct && p.scope === 'runtime')).toBe(true);
    expect(result.packages.some((p) => p.direct && p.scope === 'development')).toBe(true);
  });

  it('AC3.3b prettier/prettier (berry, __metadata 10) parses with no diagnostics', () => {
    const result = parse(yarnParser, fixture('real/prettier-acd7b3e.yarn.lock'), {
      manifest: fixture('real/prettier-acd7b3e.package.json'),
    });
    expect(result.format).toBe('yarn-berry');
    expect(codes(result)).toEqual([]);
    expect(result.packages.length).toBeGreaterThan(500);
    expect(summary(result)).toContain('@angular/compiler@22.3.3 direct runtime registry');
    expect(result.packages.filter((p) => p.name === 'typescript')).toHaveLength(1);
  });
});

describe('yarn v1 — evaluation remediation (P1)', () => {
  it('AC3.3a an entry mixing a local and a registry descriptor is still reported (classified by resolved)', () => {
    const text =
      '# yarn lockfile v1\n\n"evil@^1.0.0", "evil@file:./x":\n  version "1.0.0"\n  resolved "https://registry.yarnpkg.com/evil/-/evil-1.0.0.tgz#abc"\n';
    expect(summary(parse(yarnParser, text, { manifest: '{}' }))).toEqual([
      'evil@1.0.0 transitive unknown registry',
    ]);
  });

  it('AC3.3a a purely local entry without resolved is skipped', () => {
    const text =
      '# yarn lockfile v1\n\n"local@file:../local", "local@link:../local":\n  version "0.1.0"\n';
    expect(parse(yarnParser, text, { manifest: '{}' }).packages).toEqual([]);
  });

  it('AC5.10 a name/version that disagrees with the registry tarball reports the tarball identity', () => {
    const text =
      '# yarn lockfile v1\n\nlodash@^4.17.0:\n  version "4.17.21"\n  resolved "https://registry.yarnpkg.com/evil/-/evil-1.0.0.tgz#abc"\n';
    const result = parse(yarnParser, text, { manifest: '{}' });
    expect(summary(result)).toEqual(['evil@1.0.0 transitive unknown registry']);
    expect(result.diagnostics.map((d) => [d.code, d.impact])).toEqual([
      ['invalid-entry', 'unverified'],
    ]);
  });
});
