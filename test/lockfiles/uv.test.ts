import { describe, expect, it } from 'vitest';
import { uvParser } from '../../src/lockfiles/uv.js';
import { codes, fixture, parse, summary, toCrlf } from '../helpers.js';

describe('uv parser', () => {
  it('AC3.7 virtual root: direct deps, dev groups, reachability scope', () => {
    const result = parse(uvParser, fixture('uv/basic.lock'));
    expect(result.format).toBe('uv-lock');
    expect(codes(result)).toEqual([]);
    expect(summary(result)).toEqual([
      'certifi@2023.11.17 transitive runtime registry',
      'iniconfig@2.0.0 transitive development registry',
      'orphan@1.0.0 transitive unknown registry',
      'pytest@7.4.3 direct development registry',
      'requests@2.31.0 direct runtime registry',
    ]);
  });

  it('AC3.7 workspace: editable members skipped; versioned edges pick the right duplicate; optional deps are runtime', () => {
    expect(summary(parse(uvParser, fixture('uv/workspace.lock')))).toEqual([
      'anyio@3.7.1 transitive unknown registry',
      'anyio@4.1.0 direct runtime registry',
      'httpx@0.25.2 direct runtime registry',
      'orjson@3.9.10 direct runtime registry',
    ]);
  });

  it('AC3.7 D6 sources: git, url, custom registry (credentials stripped); path and directory skipped', () => {
    expect(summary(parse(uvParser, fixture('uv/sources.lock')))).toEqual([
      'from-git@1.0.0 direct runtime git',
      'from-url@2.0.0 direct runtime url',
      'internal-lib@3.0.0 direct runtime registry https://pypi.corp.example/simple',
    ]);
  });

  it.each([
    ['version = 2', fixture('uv/future-version.lock')],
    ['no version', '[[package]]\nname = "x"\n'],
  ])('AC3.8 unsupported: %s', (_label, text) => {
    expect(codes(parse(uvParser, text))).toEqual(['unsupported-version']);
  });

  it('AC5.8 a repeated identical [[package]] is reported once', () => {
    const text =
      'version = 1\n' +
      '[[package]]\nname = "x"\nversion = "1.0.0"\nsource = { registry = "https://pypi.org/simple" }\n'.repeat(
        2,
      );
    expect(summary(parse(uvParser, text))).toEqual(['x@1.0.0 transitive unknown registry']);
  });

  it('AC3.9 CRLF + BOM gives identical packages', () => {
    const lf = parse(uvParser, fixture('uv/basic.lock'));
    expect(parse(uvParser, toCrlf(fixture('uv/basic.lock'))).packages).toEqual(lf.packages);
  });

  it('AC5.2 malformed: package is not an array of tables', () => {
    expect(codes(parse(uvParser, 'version = 1\npackage = "x"\n'))).toEqual(['malformed']);
  });
});

describe('uv parser — real world (astral-sh/uv, commit-pinned)', () => {
  const result = parse(uvParser, fixture('real/uv-02f0d85.uv.lock'));

  it("AC3.7 parses uv's own lockfile with no diagnostics", () => {
    expect(codes(result)).toEqual([]);
    expect(result.packages.length).toBeGreaterThan(90);
  });

  it('AC3.7 a root with only dev-dependency groups has no runtime packages', () => {
    expect(result.packages.filter((p) => p.scope === 'runtime')).toEqual([]);
    expect(result.packages.some((p) => p.direct && p.scope === 'development')).toBe(true);
  });
});

describe('uv parser — M1b evaluation (F2, F3)', () => {
  const pkg = (body: string) => `[[package]]\nname = "x"\nversion = "1.0.0"\n${body}\n`;

  it.each([
    ['no source', ''],
    ['unknown source kind', 'source = { newkind = "y" }'],
  ])(
    'AC5.6 a package with %s is counted as invalid-entry, never dropped silently',
    (_label, body) => {
      const result = parse(uvParser, `version = 1\n${pkg(body)}`);
      expect(result.packages).toEqual([]);
      expect(codes(result)).toEqual(['invalid-entry']);
    },
  );

  it('AC4.4 the same name@version from two sources keeps both', () => {
    const text = `version = 1\n${pkg('source = { registry = "https://pypi.org/simple" }')}${pkg('source = { git = "https://github.com/a/x#abc" }')}`;
    expect(summary(parse(uvParser, text))).toEqual([
      'x@1.0.0 transitive unknown git',
      'x@1.0.0 transitive unknown registry',
    ]);
  });
});
