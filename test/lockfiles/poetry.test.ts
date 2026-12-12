import { describe, expect, it } from 'vitest';
import { poetryParser } from '../../src/lockfiles/poetry.js';
import { codes, fixture, parse, summary, toCrlf } from '../helpers.js';

describe('poetry parser', () => {
  it('AC3.6 lock-version 2: direct from pyproject, scope from groups', () => {
    const result = parse(poetryParser, fixture('poetry/v2-basic.lock'), {
      manifest: fixture('poetry/v2-basic.pyproject.toml'),
    });
    expect(result.format).toBe('poetry-lock');
    expect(codes(result)).toEqual([]);
    expect(summary(result)).toEqual([
      'certifi@2023.11.17 transitive runtime registry',
      'pluggy@1.3.0 transitive development registry',
      'pytest@7.4.3 direct development registry',
      'requests@2.31.0 direct runtime registry',
    ]);
  });

  it('AC3.6 AC3.10 lock-version 1 without a manifest: category gives scope; manifest-unavailable', () => {
    const result = parse(poetryParser, fixture('poetry/v1-category.lock'), {
      manifestProblem: 'pyproject.toml not found',
    });
    expect(summary(result)).toEqual([
      'black@23.11.0 transitive development registry',
      'flask@3.0.0 transitive runtime registry',
    ]);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'manifest-unavailable', impact: 'degraded' }),
    ]);
  });

  it('AC3.6 PEP 621 dependencies and PEP 735 dependency-groups; names normalised', () => {
    expect(
      summary(
        parse(poetryParser, fixture('poetry/pep621.lock'), {
          manifest: fixture('poetry/pep621.pyproject.toml'),
        }),
      ),
    ).toEqual([
      'httpx@0.25.2 direct runtime registry',
      'typing-extensions@4.8.0 direct development registry',
    ]);
  });

  it('AC3.6 D6 sources: git, url, legacy index (credentials stripped); directory and file skipped', () => {
    expect(summary(parse(poetryParser, fixture('poetry/sources.lock'), { manifest: '' }))).toEqual([
      'from-git@1.0.0 transitive runtime git',
      'from-url@2.0.0 transitive runtime url',
      'internal-lib@3.0.0 transitive runtime registry https://pypi.corp.example/simple',
    ]);
  });

  it('AC3.10 a malformed pyproject is reported and ignored', () => {
    const result = parse(poetryParser, fixture('poetry/v2-basic.lock'), { manifest: '[tool\n' });
    expect(codes(result)).toEqual(['manifest-unavailable']);
    expect(result.packages).toHaveLength(4);
  });

  it.each([
    ['lock-version 3.0', 'poetry/v3-future.lock'],
    ['no metadata', null],
  ])('AC3.8 unsupported: %s', (_label, file) => {
    const text = file ? fixture(file) : '[[package]]\nname = "x"\nversion = "1.0.0"\n';
    const result = parse(poetryParser, text, { manifest: '' });
    expect(codes(result)).toEqual(['unsupported-version']);
    expect(result.packages).toEqual([]);
  });

  it('AC5.8 a repeated identical [[package]] is reported once', () => {
    expect(
      summary(parse(poetryParser, fixture('poetry/duplicate-package.lock'), { manifest: '' })),
    ).toEqual(['x@1.0.0 transitive unknown registry']);
  });

  it('AC3.9 CRLF + BOM gives identical packages', () => {
    const manifest = fixture('poetry/v2-basic.pyproject.toml');
    const lf = parse(poetryParser, fixture('poetry/v2-basic.lock'), { manifest });
    expect(
      parse(poetryParser, toCrlf(fixture('poetry/v2-basic.lock')), { manifest: toCrlf(manifest) })
        .packages,
    ).toEqual(lf.packages);
  });

  it('AC5.2 malformed TOML', () => {
    expect(codes(parse(poetryParser, '[[package]\nname = "x"\n', { manifest: '' }))).toEqual([
      'malformed',
    ]);
  });
});

describe('poetry parser — real world (python-poetry/poetry, commit-pinned)', () => {
  const result = parse(poetryParser, fixture('real/poetry-3e3f182.poetry.lock'), {
    manifest: fixture('real/poetry-3e3f182.pyproject.toml'),
  });

  it('AC3.6 parses Poetry 2.5 lock-version 2.1 with no diagnostics', () => {
    expect(codes(result)).toEqual([]);
    expect(result.packages.length).toBeGreaterThan(60);
    expect(summary(result)).toContain('poetry-core@2.5.0 direct runtime registry');
    expect(result.packages.find((p) => p.name === 'pytest')).toMatchObject({
      direct: true,
      scope: 'development',
    });
  });
});

describe('poetry parser — M1b evaluation (F3)', () => {
  it('AC4.4 the same name@version from registry and git keeps both', () => {
    const text =
      '[[package]]\nname = "x"\nversion = "1.0.0"\n\n[[package]]\nname = "x"\nversion = "1.0.0"\n\n[package.source]\ntype = "git"\nurl = "https://github.com/a/x.git"\n\n[metadata]\nlock-version = "2.1"\n';
    expect(summary(parse(poetryParser, text, { manifest: '' }))).toEqual([
      'x@1.0.0 transitive unknown git',
      'x@1.0.0 transitive unknown registry',
    ]);
  });
});

describe('poetry parser — unknown source type (evaluation G1)', () => {
  it('AC5.6 an unrecognised [package.source] type is invalid-entry, not silently "registry"', () => {
    const text =
      '[[package]]\nname = "x"\nversion = "1.0.0"\n\n[package.source]\ntype = "hg"\nurl = "https://example.com/x"\n\n[metadata]\nlock-version = "2.1"\n';
    const result = parse(poetryParser, text, { manifest: '' });
    expect(result.packages).toEqual([]);
    expect(codes(result)).toEqual(['invalid-entry']);
  });
});
