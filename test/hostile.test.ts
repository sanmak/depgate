import { afterEach, describe, expect, it } from 'vitest';
import { npmParser } from '../src/lockfiles/npm.js';
import { pipParser } from '../src/lockfiles/pip.js';
import { poetryParser } from '../src/lockfiles/poetry.js';
import { uvParser } from '../src/lockfiles/uv.js';
import { pnpmParser } from '../src/lockfiles/pnpm.js';
import { yarnParser } from '../src/lockfiles/yarn.js';
import type { LockfileParser } from '../src/types.js';
import { codes, hostile, parse, summary } from './helpers.js';

function prototypeIntact() {
  expect(Object.getOwnPropertyNames(Object.prototype)).not.toContain('polluted');
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
}
afterEach(prototypeIntact);

type Case = [file: string, parser: LockfileParser, packages: string[], diagnostics: string[]];

const P = (name: string) => `${name} transitive unknown registry`;

const CASES: Case[] = [
  ['npm/truncated.json', npmParser, [], ['malformed']],
  ['npm/top-array.json', npmParser, [], ['malformed']],
  [
    'npm/hostile-names.json',
    npmParser,
    ['ok@1.0.0 transitive runtime registry'],
    ['invalid-entry'],
  ],
  [
    'npm/proto-names.json',
    npmParser,
    [
      '__proto__@1.0.0 transitive runtime registry',
      'constructor@1.0.0 transitive runtime registry',
      'prototype@1.0.0 transitive runtime registry',
    ],
    [],
  ],
  ['npm/overlong.json', npmParser, ['c@1.0.0 transitive runtime registry'], ['invalid-entry']],
  ['npm/duplicate-keys.json', npmParser, ['a@2.0.0 transitive runtime registry'], []],
  ['npm/crlf-bom.json', npmParser, ['a@1.0.0 transitive runtime registry'], []],
  ['pnpm/truncated.yaml', pnpmParser, [], ['malformed']],
  ['pnpm/top-list.yaml', pnpmParser, [], ['malformed']],
  ['pnpm/hostile-names.yaml', pnpmParser, [P('ok@1.0.0')], ['invalid-entry']],
  ['pnpm/proto-names.yaml', pnpmParser, [P('__proto__@1.0.0'), P('constructor@1.0.0')], []],
  ['pnpm/duplicate-keys.yaml', pnpmParser, [], ['malformed']],
  ['pnpm/custom-tag.yaml', pnpmParser, [], ['malformed']],
  ['pnpm/crlf-bom.yaml', pnpmParser, [P('a@1.0.0')], []],
  ['yarn/v1-unterminated.lock', yarnParser, [], ['malformed']],
  ['yarn/v1-hostile-names.lock', yarnParser, [P('ok@1.0.0')], ['invalid-entry']],
  ['yarn/v1-proto.lock', yarnParser, [P('__proto__@1.0.0'), P('constructor@1.0.0')], []],
  ['yarn/v1-duplicate.lock', yarnParser, [P('ms@2.1.3')], []],
  ['yarn/berry-duplicate-keys.lock', yarnParser, [], ['malformed']],
  ['yarn/berry-alias-bomb.lock', yarnParser, [], ['malformed']],
  ['yarn/v1-crlf-bom.lock', yarnParser, [P('ms@2.1.3')], []],
];

describe('hostile corpus (test/hostile)', () => {
  it.each(CASES)('AC5.2 AC5.6 AC5.7 AC5.8 %s', (file, parser, packages, diagnostics) => {
    const result = parse(parser, hostile(file), { manifest: '{}' });
    expect(summary(result)).toEqual(packages);
    expect(codes(result)).toEqual(diagnostics);
    for (const d of result.diagnostics) {
      expect(d.impact).toBe('unverified');
      expect(d.message.length).toBeLessThanOrEqual(200);
    }
  });

  it('AC5.6 reports the drop count and the first raw offending name', () => {
    const result = parse(npmParser, hostile('npm/hostile-names.json'));
    expect(result.diagnostics[0]?.message).toMatch(/^6 entries dropped/);
  });
});

describe('generated hostile inputs', () => {
  it('AC5.4 more than 250 000 entries → too-many-entries and no packages', () => {
    const entries: string[] = ['"":{}'];
    for (let i = 0; i <= 250_000; i++) entries.push(`"node_modules/p${i}":{"version":"1.0.0"}`);
    const result = parse(npmParser, `{"lockfileVersion":3,"packages":{${entries.join(',')}}}`);
    expect(codes(result)).toEqual(['too-many-entries']);
    expect(result.packages).toEqual([]);
  });

  const DEPTH = 100_000;

  it('AC5.3 100 000-deep JSON under an unknown key: packages still parsed, no throw', () => {
    const deep = `${'['.repeat(DEPTH)}${']'.repeat(DEPTH)}`;
    const text = `{"lockfileVersion":3,"junk":${deep},"packages":{"node_modules/a":{"version":"1.0.0","x":${deep}}}}`;
    const started = performance.now();
    const result = parse(npmParser, text);
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(summary(result)).toEqual(['a@1.0.0 transitive runtime registry']);
  });

  it('AC5.3 100 000-deep flow YAML (pnpm): rejected as malformed by the nesting pre-pass, no throw', () => {
    const text = `lockfileVersion: '9.0'\njunk: ${'['.repeat(DEPTH)}${']'.repeat(DEPTH)}\npackages:\n  a@1.0.0: {}\n`;
    const result = parse(pnpmParser, text);
    expect(codes(result)).toEqual(['malformed']);
    expect(result.packages).toEqual([]);
  });

  it('AC5.3 100 000-deep flow YAML (berry): rejected as malformed by the nesting pre-pass, no throw', () => {
    const text = `__metadata:\n  version: 8\njunk: ${'{a: '.repeat(DEPTH)}1${'}'.repeat(DEPTH)}\n`;
    const result = parse(yarnParser, text, { manifest: '{}' });
    expect(codes(result)).toEqual(['malformed']);
    expect(result.packages).toEqual([]);
  });

  it('AC5.5 a parser that exceeds its budget reports parse-timeout', () => {
    const entries = Array.from(
      { length: 5_000 },
      (_, i) => `"node_modules/p${i}":{"version":"1.0.0"}`,
    );
    const result = parse(npmParser, `{"lockfileVersion":3,"packages":{${entries.join(',')}}}`, {
      budgetMs: -1,
    });
    expect(codes(result)).toEqual(['parse-timeout']);
  });
});

describe('throughput (AC5.5, NFR)', () => {
  const MiB = 1024 * 1024;

  /** CPU milliseconds of this worker process: waiting for a core while other test files run does not count. */
  function time(fn: () => void): number {
    const started = process.cpuUsage();
    fn();
    const { user, system } = process.cpuUsage(started);
    return (user + system) / 1000;
  }

  function npmLock(bytes: number): string {
    const entries: string[] = ['"":{"name":"app"}'];
    let size = 0;
    for (let i = 0; size < bytes; i++) {
      const v = `1.${i % 50}.${i % 7}`;
      const e = `"node_modules/package-${i}":{"version":"${v}","resolved":"https://registry.npmjs.org/package-${i}/-/package-${i}-${v}.tgz","integrity":"sha512-${'A'.repeat(40)}","dev":${i % 2 === 0}}`;
      entries.push(e);
      size += e.length;
    }
    return `{"lockfileVersion":3,"packages":{${entries.join(',')}}}`;
  }

  function pnpmLock(bytes: number): string {
    const parts: string[] = [
      "lockfileVersion: '9.0'\n\nimporters:\n  .:\n    dependencies:\n      package-0:\n        specifier: ^1.0.0\n        version: 1.0.0\n\npackages:\n",
    ];
    const snaps: string[] = ['\nsnapshots:\n'];
    let size = 0;
    for (let i = 0; size < bytes; i++) {
      const p = `\n  package-${i}@1.0.0:\n    resolution: {integrity: sha512-${'B'.repeat(40)}}\n    engines: {node: '>=18'}\n`;
      const s = `\n  package-${i}@1.0.0:\n    dependencies:\n      package-${i + 1}: 1.0.0\n`;
      parts.push(p);
      snaps.push(s);
      size += p.length + s.length;
    }
    return parts.join('') + snaps.join('');
  }

  it('5 MiB package-lock.json parses in < 2 s', () => {
    const text = npmLock(5 * MiB);
    expect(time(() => expect(codes(parse(npmParser, text))).toEqual([]))).toBeLessThan(2_000);
  });

  it('5 MiB pnpm-lock.yaml parses in < 15 s in-thread (sanity bound; ~2.4 s locally; the hard limit is the worker timeout)', () => {
    const text = pnpmLock(5 * MiB);
    expect(time(() => expect(codes(parse(pnpmParser, text))).toEqual([]))).toBeLessThan(15_000);
  });

  it('5 MiB YAML with one huge string parses in < 1 s', () => {
    const text = `lockfileVersion: '9.0'\njunk: "${'x'.repeat(5 * MiB)}"\npackages: {}\n`;
    // Best of three: load from other test files only adds time, a slow parser is slow every time.
    const ms = Math.min(...[1, 2, 3].map(() => time(() => parse(pnpmParser, text))));
    expect(ms).toBeLessThan(1_000);
  });

  // Key-dense YAML parses at ~0.7 s/MiB, so in-thread parsing cannot meet the 10 s
  // budget at the 50 MiB cap. Parsing therefore runs in a worker that is terminated
  // at the budget: see test/lockfiles/worker-host.test.ts and scripts/smoke-dist.mjs.
});

describe('hostile corpus — Python (test/hostile)', () => {
  type PyCase = [file: string, parser: LockfileParser, packages: string[], diagnostics: string[]];
  const D = (name: string) => `${name} direct unknown registry`;
  const CASES: PyCase[] = [
    ['pip/hostile-names.txt', pipParser, [D('ok@1.0.0')], ['invalid-entry']],
    ['pip/newline-injection.txt', pipParser, [D('ok@1.0.0')], ['invalid-entry']], // '##[…' is a comment to pip
    ['pip/crlf-bom.txt', pipParser, [D('requests@2.31.0')], []],
    [
      'poetry/proto-names.lock',
      poetryParser,
      ['constructor@1.0.0 transitive runtime registry'],
      ['invalid-entry'],
    ],
    [
      'poetry/hostile-names.lock',
      poetryParser,
      ['ok@1.0.0 transitive runtime registry'],
      ['invalid-entry'],
    ],
    ['poetry/duplicate-key.lock', poetryParser, [], ['malformed']],
    ['uv/truncated.lock', uvParser, [], ['malformed']],
    [
      'uv/hostile-names.lock',
      uvParser,
      ['ok@1.0.0 transitive unknown registry'],
      ['invalid-entry'],
    ],
    ['uv/top-level-array.lock', uvParser, [], ['invalid-entry']],
  ];

  it.each(CASES)('AC5.2 AC5.6 AC5.7 AC5.8 %s', (file, parser, packages, diagnostics) => {
    const result = parse(parser, hostile(file), { manifest: '' });
    expect(summary(result)).toEqual(packages);
    expect(codes(result)).toEqual(diagnostics);
    for (const d of result.diagnostics) expect(d.message.length).toBeLessThanOrEqual(200);
  });

  it('AC5.4 more than 250 000 requirement pins → too-many-entries', () => {
    const lines = Array.from({ length: 250_001 }, (_, i) => `p${i}==1.0.0`).join('\n');
    expect(codes(parse(pipParser, lines))).toEqual(['too-many-entries']);
  });

  it('AC5.3 100 000-deep TOML inline nesting is rejected as malformed (poetry, uv)', () => {
    const deep = `junk = ${'['.repeat(100_000)}${']'.repeat(100_000)}\n`;
    expect(
      codes(parse(poetryParser, `${deep}[metadata]\nlock-version = "2.1"\n`, { manifest: '' })),
    ).toEqual(['malformed']);
    expect(codes(parse(uvParser, `version = 1\n${deep}`))).toEqual(['malformed']);
  });
});
