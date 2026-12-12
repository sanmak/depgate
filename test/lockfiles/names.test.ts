import { describe, expect, it } from 'vitest';
import {
  classifyNpmResolved,
  classifyPypiIndex,
  isValidNpmName,
  isValidPypiName,
  isValidVersion,
  normalisePypiName,
  tarballIdentity,
} from '../../src/lockfiles/names.js';

describe('isValidNpmName', () => {
  it.each(['left-pad', '@types/node', 'lodash.merge', 'JSONStream', '@babel/code-frame', 'a'])(
    'AC5.6 accepts %s',
    (name) => {
      expect(isValidNpmName(name)).toBe(true);
    },
  );

  it.each([
    ['', 'empty'],
    ['a/b/c', 'two slashes'],
    ['@a/b/c', 'scope plus two slashes'],
    ['a/b', 'slash without scope'],
    ['@scope', 'scope only'],
    ['lоdash', 'Cyrillic o homoglyph'],
    ['bad name', 'space'],
    ['bad\nname', 'newline'],
    ['bad\u202Ename', 'bidi override'],
    ['.hidden', 'leading dot'],
    ['x'.repeat(215), 'over 214 chars'],
    ['x`](https://evil)', 'markdown link'],
  ])('AC5.6 rejects %j (%s)', (name) => {
    expect(isValidNpmName(name)).toBe(false);
  });
});

describe('isValidPypiName', () => {
  it.each(['requests', 'zope.interface', 'Django', 'typing_extensions', 'a', 'A1-b_c.d'])(
    'AC5.6 accepts %s',
    (name) => {
      expect(isValidPypiName(name)).toBe(true);
    },
  );

  it.each(['', '-leading', 'trailing-', 'reqеsts', 'has space', 'semi;colon', 'x'.repeat(1025)])(
    'AC5.6 rejects %j',
    (name) => {
      expect(isValidPypiName(name)).toBe(false);
    },
  );
});

describe('normalisePypiName', () => {
  it.each([
    ['Django', 'django'],
    ['zope.interface', 'zope-interface'],
    ['typing_extensions', 'typing-extensions'],
    ['A__b..c--d', 'a-b-c-d'],
  ])('AC3.4 normalises %s to %s (PEP 503)', (input, expected) => {
    expect(normalisePypiName(input)).toBe(expected);
  });
});

describe('isValidVersion', () => {
  it.each(['1.0.0', '1.0.0-rc.1+build.5', '2.0.post1', '0.0.0-use.local'])(
    'AC5.4 accepts %s',
    (v) => {
      expect(isValidVersion(v)).toBe(true);
    },
  );

  it.each(['', '1.0 0', '1.0\n', '1.٠', 'x'.repeat(1025)])('AC5.4 rejects %j', (v) => {
    expect(isValidVersion(v)).toBe(false);
  });
});

describe('classifyNpmResolved (D6)', () => {
  it('missing resolved means the default registry', () => {
    expect(classifyNpmResolved(undefined, 'x')).toEqual({ origin: 'registry', registry: null });
  });

  it.each([
    'https://registry.npmjs.org/lodash/-/lodash-4.17.21.tgz',
    'http://registry.npmjs.org/onetime/-/onetime-1.1.0.tgz#a1f7',
    'https://registry.yarnpkg.com/@babel/code-frame/-/code-frame-7.0.0.tgz#71f5',
  ])('default registry host: %s', (url) => {
    expect(classifyNpmResolved(url, 'x')).toEqual({ origin: 'registry', registry: null });
  });

  it('custom registry keeps scheme, host and path prefix, without credentials', () => {
    expect(
      classifyNpmResolved(
        'https://user:secret@npm.corp.example:8443/api/npm/virtual/@corp/ui/-/ui-1.0.0.tgz',
        '@corp/ui',
      ),
    ).toEqual({ origin: 'registry', registry: 'https://npm.corp.example:8443/api/npm/virtual' });
  });

  it('custom registry with encoded scope separator', () => {
    expect(
      classifyNpmResolved('https://npm.corp.example/@corp%2fui/-/ui-1.0.0.tgz', '@corp/ui'),
    ).toEqual({ origin: 'registry', registry: 'https://npm.corp.example' });
  });

  it.each([
    'git+ssh://git@github.com/user/repo.git#abc123',
    'git+https://github.com/user/repo.git#abc123',
    'git://github.com/user/repo.git#abc',
    'github:user/repo#abc',
    'ssh://git@host/repo.git',
    'https://github.com/user/repo.git#abc',
  ])('git: %s', (url) => {
    expect(classifyNpmResolved(url, 'x')).toEqual({ origin: 'git', registry: null });
  });

  it.each(['https://cdn.example.com/pkg.tgz', 'not a url at all'])('url: %s', (url) => {
    expect(classifyNpmResolved(url, 'x')).toEqual({ origin: 'url', registry: null });
  });

  it.each(['file:../local', 'link:../other'])('first-party: %s', (url) => {
    expect(classifyNpmResolved(url, 'x')).toBe('first-party');
  });
});

describe('classifyPypiIndex (D6)', () => {
  it.each([
    'https://pypi.org/simple',
    'https://pypi.org/simple/',
    'https://pypi.python.org/simple',
  ])('default index: %s', (url) => {
    expect(classifyPypiIndex(url)).toBeNull();
  });

  it('custom index without credentials or trailing slash', () => {
    expect(classifyPypiIndex('https://__token__:abc@pypi.corp.example/simple/')).toBe(
      'https://pypi.corp.example/simple',
    );
  });

  it('unparseable index is kept as an opaque marker', () => {
    expect(classifyPypiIndex('::not-a-url')).toBe('invalid-url');
  });
});

describe('tarballIdentity (AC5.10, evaluation iteration 2)', () => {
  it.each([
    [
      'https://registry.npmjs.org/lodash/-/lodash-4.17.21.tgz',
      { name: 'lodash', version: '4.17.21' },
    ],
    [
      'https://registry.npmjs.org/@types/node/-/node-20.0.0.tgz',
      { name: '@types/node', version: '20.0.0' },
    ],
    ['https://npm.corp.example/@corp%2fui/-/ui-1.2.0.tgz', { name: '@corp/ui', version: '1.2.0' }],
    ['https://registry.npmjs.org/%65vil/-/%65vil-1.0.0.tgz', { name: 'evil', version: '1.0.0' }],
    ['https://registry.npmjs.org/evil/-/evil-1.0.0.TGZ', { name: 'evil', version: '1.0.0' }],
    [
      'https://registry.yarnpkg.com/JSONStream/-/JSONStream-1.3.5.tgz#abc',
      { name: 'JSONStream', version: '1.3.5' },
    ],
  ])('parses %s', (url, expected) => {
    expect(tarballIdentity(url)).toEqual(expected);
  });

  it.each([
    undefined,
    'git+https://github.com/a/b.git',
    'https://cdn.example.com/x.tgz',
    'not a url',
  ])('returns null for non-registry-tarball %s', (url) => {
    expect(tarballIdentity(url)).toBeNull();
  });

  it.each([
    'https://registry.npmjs.org/lodash/-/evil-1.0.0.tgz',
    'https://registry.npmjs.org/evil%zz/-/evil-1.0.0.tgz',
    'https://registry.npmjs.org/evil/-/evil-1.0.0.zip',
    'https://registry.npmjs.org/evil/-/sub/evil-1.0.0.tgz',
  ])('reports an unparseable registry tarball URL: %s', (url) => {
    expect(tarballIdentity(url)).toBe('unparseable');
  });
});
