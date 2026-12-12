import { describe, expect, it } from 'vitest';
import { pipParser } from '../../src/lockfiles/pip.js';
import { codes, fixture, parse, summary, toCrlf } from '../helpers.js';

const D = (name: string) => `${name} direct unknown registry`;
const T = (name: string) => `${name} transitive unknown registry`;

describe('requirements parser', () => {
  it('AC3.4 exact pins with extras, markers, comments, hashes and continuations; PEP 503 names', () => {
    const result = parse(pipParser, fixture('pip/requirements.txt'));
    expect(result.format).toBe('requirements');
    expect(codes(result)).toEqual([]);
    expect(summary(result)).toEqual([
      D('cryptography@41.0.5'),
      D('django@4.2.7'),
      D('requests@2.31.0'),
      D('typing-extensions@4.8.0'),
      D('uvicorn@0.24.0'),
      D('zope-interface@6.1'),
    ]);
  });

  it('AC3.4 pip-compile "# via": -r input → direct; only packages → transitive (single- and multi-line)', () => {
    expect(summary(parse(pipParser, fixture('pip/requirements-compiled.txt')))).toEqual([
      T('certifi@2023.11.17'),
      D('flask@3.0.0'),
      D('idna@3.6'),
      T('requests@2.31.0'),
    ]);
  });

  it('AC3.5 non-pins are skipped and counted in one unpinned diagnostic', () => {
    const result = parse(pipParser, fixture('pip/requirements-mixed.txt'));
    expect(summary(result)).toEqual([D('pinned@1.0.0')]);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'unpinned', impact: 'unverified' }),
    ]);
    expect(result.diagnostics[0]?.message).toMatch(/^10 lines? .*first: -r base\.txt/);
  });

  it('AC3.5 --index-url sets the registry (credentials stripped); --extra-index-url is reported', () => {
    const result = parse(pipParser, fixture('pip/requirements-index.txt'));
    expect(summary(result)).toEqual([
      'internal-lib@2.0.0 direct unknown registry https://pypi.corp.example/simple',
    ]);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'extra-index-url', impact: 'degraded' }),
    ]);
  });

  it('AC5.8 identical lines collapse; conflicting pins are both reported with invalid-entry', () => {
    const result = parse(pipParser, fixture('pip/requirements-dupes.txt'));
    expect(summary(result)).toEqual([D('attrs@23.1.0'), D('attrs@23.2.0'), D('six@1.16.0')]);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'invalid-entry', impact: 'unverified' }),
    ]);
    expect(result.diagnostics[0]?.message).toContain('attrs');
  });

  it('AC3.9 CRLF + BOM gives identical packages', () => {
    const lf = parse(pipParser, fixture('pip/requirements-compiled.txt'));
    expect(parse(pipParser, toCrlf(fixture('pip/requirements-compiled.txt'))).packages).toEqual(
      lf.packages,
    );
  });

  it('AC5.6 invalid names are dropped and counted', () => {
    const result = parse(pipParser, 'ok==1.0\nreqеsts==2.0\n');
    expect(summary(result)).toEqual([D('ok@1.0')]);
    expect(codes(result)).toEqual(['invalid-entry']);
  });

  it('an empty file has no packages and no diagnostics', () => {
    expect(parse(pipParser, '# nothing\n\n')).toEqual({
      format: 'requirements',
      packages: [],
      diagnostics: [],
    });
  });
});

describe('requirements parser — real world (pypa/warehouse, commit-pinned)', () => {
  const result = parse(pipParser, fixture('real/warehouse-cdf1d77.requirements-main.txt'));

  it('AC3.4 parses a real pip-compile file with hashes and no diagnostics', () => {
    expect(codes(result)).toEqual([]);
    expect(result.packages.length).toBeGreaterThan(150);
    expect(summary(result)).toContain(D('alembic@1.20.1'));
    expect(summary(result)).toContain(T('amqp@5.4.2'));
  });
});

describe('requirements parser — M1b evaluation (F1, F7)', () => {
  it('AC3.5 --index-url applies to every package, even ones listed before it', () => {
    const result = parse(pipParser, 'evil==1.0\n--index-url https://evil.example/simple\n');
    expect(summary(result)).toEqual([
      'evil@1.0 direct unknown registry https://evil.example/simple',
    ]);
  });

  it.each([
    ['-ihttps://evil.example/simple', 'https://evil.example/simple'],
    ['-i https://evil.example/simple', 'https://evil.example/simple'],
    ['--index-url=https://evil.example/simple', 'https://evil.example/simple'],
  ])('AC3.5 index option form %s is recognised', (option, registry) => {
    expect(summary(parse(pipParser, `${option}\nevil==1.0\n`))).toEqual([
      `evil@1.0 direct unknown registry ${registry}`,
    ]);
  });

  it.each([
    '-fhttps://evil.example/wheels',
    '--find-links=./wheels',
    '--extra-index-url=https://evil.example/simple',
  ])('AC3.5 extra source %s is reported', (option) => {
    expect(codes(parse(pipParser, `${option}\nevil==1.0\n`))).toEqual(['extra-index-url']);
  });

  it('AC3.5 two different --index-url values are reported as an extra source', () => {
    const result = parse(
      pipParser,
      '-i https://a.example/simple\n-i https://b.example/simple\nx==1.0\n',
    );
    expect(codes(result)).toEqual(['extra-index-url']);
  });

  it('AC3.5 attached -r/-c/-e forms count as unpinned', () => {
    const result = parse(pipParser, '-rbase.txt\n-cconstraints.txt\n-e.\nok==1.0\n');
    expect(result.diagnostics[0]).toMatchObject({ code: 'unpinned' });
    expect(result.diagnostics[0]?.message).toMatch(/^3 lines/);
  });

  it('AC3.5 unrecognised options are reported (unverified), known harmless ones are not', () => {
    const result = parse(
      pipParser,
      '--no-binary :all:\n--require-hashes\n--pre\n--something-new x\nok==1.0\n',
    );
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'unpinned', impact: 'unverified' }),
    ]);
    expect(result.diagnostics[0]?.message).toContain('--something-new');
  });
});
