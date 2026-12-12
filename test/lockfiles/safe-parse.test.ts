import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  SafeParseError,
  parseJsonSafe,
  parseTomlSafe,
  parseYamlSafe,
} from '../../src/lockfiles/safe-parse.js';

const hostile = (name: string) =>
  readFileSync(join(import.meta.dirname, '../hostile/yaml', name), 'utf8');

function protoUntouched() {
  expect(Object.getOwnPropertyNames(Object.prototype)).not.toContain('polluted');
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
}

afterEach(protoUntouched);

describe('parseYamlSafe', () => {
  it('parses an ordinary pnpm-style document', () => {
    expect(parseYamlSafe("lockfileVersion: '9.0'\npackages:\n  '@a/b@1.0.0': {}\n")).toEqual({
      lockfileVersion: '9.0',
      packages: { '@a/b@1.0.0': {} },
    });
  });

  it.each([
    'js-function-tag.yaml',
    'custom-tag.yaml',
    'binary-tag.yaml',
    'set-tag.yaml',
    'anchor-alias.yaml',
    'billion-laughs.yaml',
    'merge-key.yaml',
  ])('AC5.1 rejects %s', (file) => {
    expect(() => parseYamlSafe(hostile(file))).toThrow(SafeParseError);
  });

  it('AC5.8 rejects duplicate keys', () => {
    expect(() => parseYamlSafe(hostile('duplicate-key.yaml'))).toThrow(SafeParseError);
  });

  it('AC5.1 rejects a tag on a scalar even in core schema (!!str)', () => {
    expect(() => parseYamlSafe('a: !!str 1\n')).toThrow(SafeParseError);
  });

  it('AC5.2 rejects invalid YAML syntax', () => {
    expect(() => parseYamlSafe('a: [1, 2\nb: c')).toThrow(SafeParseError);
  });

  it('AC5.7 keeps __proto__ and constructor keys as data', () => {
    const doc = parseYamlSafe(hostile('proto-key.yaml')) as Record<string, unknown>;
    expect(Object.hasOwn(doc, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(doc)).toBe(Object.prototype);
    const packages = doc.packages as Record<string, unknown>;
    expect(Object.keys(packages)).toEqual(['__proto__@1.0.0', 'constructor@1.0.0']);
  });

  it('AC5.3 100 000-deep flow nesting never escapes as a non-SafeParseError', () => {
    const deep = `a: ${'['.repeat(100_000)}${']'.repeat(100_000)}\n`;
    let result: unknown;
    try {
      result = parseYamlSafe(deep);
    } catch (error) {
      expect(error).toBeInstanceOf(SafeParseError);
      return;
    }
    expect(result).toBeTypeOf('object');
  });
});

describe('parseYamlSafe nesting guard (DoS found in M1 hostile testing)', () => {
  it('AC5.3 rejects flow nesting deeper than 64 before the composer runs', () => {
    const text = `a: ${'{a: '.repeat(20_000)}1${'}'.repeat(20_000)}\n`;
    const started = performance.now();
    expect(() => parseYamlSafe(text)).toThrow(/nesting/);
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it('AC5.3 accepts flow nesting of 64', () => {
    expect(() => parseYamlSafe(`a: ${'['.repeat(64)}${']'.repeat(64)}\n`)).not.toThrow();
  });

  it('AC5.3 brackets inside quoted scalars and comments do not count', () => {
    const text = `a: "${'['.repeat(100)}"\nb: '${'{'.repeat(100)}'\n# ${'['.repeat(100)}\n`;
    expect(() => parseYamlSafe(text)).not.toThrow();
  });

  it('AC5.3 rejects indentation deeper than 256 columns', () => {
    let text = '';
    for (let i = 0; i < 200; i++) text += `${' '.repeat(i * 2)}a:\n`;
    expect(() => parseYamlSafe(`${text}${' '.repeat(400)}b: 1\n`)).toThrow(/indentation/);
  });
});

describe('parseJsonSafe', () => {
  it('parses JSON', () => {
    expect(parseJsonSafe('{"a":1}')).toEqual({ a: 1 });
  });

  it('AC5.2 wraps syntax errors', () => {
    expect(() => parseJsonSafe('{"a":')).toThrow(SafeParseError);
  });

  it('AC5.7 keeps a __proto__ key as an own property', () => {
    const doc = parseJsonSafe('{"__proto__":{"polluted":true}}') as Record<string, unknown>;
    expect(Object.hasOwn(doc, '__proto__')).toBe(true);
  });

  it('AC5.8 JSON duplicate keys: last wins', () => {
    expect(parseJsonSafe('{"a":1,"a":2}')).toEqual({ a: 2 });
  });

  it('AC5.3 100 000-deep JSON arrays do not throw a non-SafeParseError', () => {
    const deep = `{"x":${'['.repeat(100_000)}${']'.repeat(100_000)}}`;
    try {
      expect(parseJsonSafe(deep)).toBeTypeOf('object');
    } catch (error) {
      expect(error).toBeInstanceOf(SafeParseError);
    }
  });
});

describe('parseYamlSafe key checks scale linearly (second DoS found in M1 hostile testing)', () => {
  it('AC5.5 duplicate-key checking scales linearly (quadratic would be ~16x for 4x keys)', () => {
    const doc = (n: number) => {
      const lines = ['a:\n'];
      for (let i = 0; i < n; i++) lines.push(`  k${i}: 1\n`);
      return lines.join('');
    };
    // Best of three, to keep scheduler and GC noise out of the ratio.
    const time = (text: string) =>
      Math.min(
        ...[0, 1, 2].map(() => {
          const started = performance.now();
          parseYamlSafe(text);
          return performance.now() - started;
        }),
      );
    const small = doc(10_000);
    const large = doc(40_000);
    const ratio = time(large) / Math.max(1, time(small));
    expect(ratio).toBeLessThan(10);
  });

  it('AC5.8 a duplicate key far apart is still rejected', () => {
    const lines = ['a:\n', '  dup: 1\n'];
    for (let i = 0; i < 10_000; i++) lines.push(`  k${i}: 1\n`);
    lines.push('  dup: 2\n');
    expect(() => parseYamlSafe(lines.join(''))).toThrow(/duplicate YAML key/);
  });

  it('AC5.1 complex (non-scalar) keys are rejected', () => {
    expect(() => parseYamlSafe('? [a, b]\n: 1\n')).toThrow(SafeParseError);
  });
});

describe('parseTomlSafe (M1b)', () => {
  const toml = (name: string) =>
    readFileSync(join(import.meta.dirname, '../hostile/toml', name), 'utf8');

  it('parses a uv-style document', () => {
    expect(parseTomlSafe('version = 1\n\n[[package]]\nname = "a"\nversion = "1.0.0"\n')).toEqual({
      version: 1,
      package: [{ name: 'a', version: '1.0.0' }],
    });
  });

  it.each(['duplicate-key.toml', 'duplicate-table.toml', 'truncated.toml'])(
    'AC5.2 AC5.8 rejects %s',
    (file) => {
      expect(() => parseTomlSafe(toml(file))).toThrow(SafeParseError);
    },
  );

  it('AC5.7 keeps __proto__ / constructor as data', () => {
    const doc = parseTomlSafe(toml('proto-key.toml')) as Record<string, unknown>;
    expect(Object.hasOwn(doc, '__proto__')).toBe(true);
    // smol-toml builds null-prototype objects: even safer than plain ones.
    expect([null, Object.prototype]).toContain(Object.getPrototypeOf(doc));
  });

  it('AC5.3 inline nesting deeper than 64 is rejected quickly', () => {
    const started = performance.now();
    expect(() => parseTomlSafe(`a = ${'['.repeat(100_000)}${']'.repeat(100_000)}\n`)).toThrow(
      SafeParseError,
    );
    expect(() => parseTomlSafe(`a = ${'['.repeat(65)}${']'.repeat(65)}\n`)).toThrow(SafeParseError);
    expect(() => parseTomlSafe(`a = ${'['.repeat(64)}${']'.repeat(64)}\n`)).not.toThrow();
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
