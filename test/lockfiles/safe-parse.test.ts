import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SafeParseError, parseJsonSafe, parseYamlSafe } from '../../src/lockfiles/safe-parse.js';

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
