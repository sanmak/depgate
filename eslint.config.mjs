import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// SPEC §9: depgate never executes anything from the PR. One shared list so the
// src/git.ts override below cannot drift from the global bans (flat config
// replaces, not merges, a rule's options per matching block).
const EXEC_BOUNDARY = {
  name: '@actions/exec',
  message: 'Processes may only be started from src/git.ts (SPEC §9, design D1).',
};
const RESTRICTED_PATHS = [
  {
    name: 'node:child_process',
    message: 'depgate must never execute anything (SPEC §9). Run git only via src/git.ts.',
  },
  { name: 'child_process', message: 'Use node: prefix, and see SPEC §9.' },
  { name: 'node:vm', message: 'No dynamic code (SPEC §9).' },
  { name: 'node:module', message: 'createRequire can load child_process (SPEC §9).' },
  { name: 'module', message: 'createRequire can load child_process (SPEC §9).' },
  // M2: outbound network only through src/sources/transport.ts (SPEC §9 egress allowlist).
  ...[
    'node:http',
    'http',
    'node:https',
    'https',
    'node:http2',
    'http2',
    'node:net',
    'net',
    'node:tls',
    'tls',
    'node:dgram',
    'dgram',
    'node:dns',
    'dns',
    'undici',
    '@actions/http-client',
  ].map((name) => ({
    name,
    message: 'Network access goes through src/sources/http.ts only (SPEC §9, M2 design D9).',
  })),
];
// Only src/sources/http.ts (the allowlisting client) may import the raw transport.
const TRANSPORT_BOUNDARY = {
  regex: '(^|/)transport(\\.js)?$',
  message: 'Import the HTTP client (src/sources/http.ts), never the raw transport (M2 design D1).',
};
const NETWORK_GLOBALS = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'].map((name) => ({
  name,
  message: 'Network access goes through src/sources/http.ts only (SPEC §9, M2 design D9).',
}));
const SYNTAX_BANS = [
  {
    selector: 'ImportExpression[source.type!="Literal"]',
    message: 'Dynamic import of a computed path is not allowed (SPEC §9).',
  },
  {
    selector:
      'ImportExpression[source.value=/^((node:)?(child_process|vm|module|http|https|http2|net|tls|dgram|dns)|undici|@actions\\/http-client)$/]',
    message: 'Dynamic import of a banned module (SPEC §9).',
  },
  {
    selector:
      "CallExpression[callee.name='createRequire'], MemberExpression[property.name='createRequire']",
    message: 'createRequire is not allowed (SPEC §9).',
  },
  {
    selector:
      "MemberExpression[object.name='process'][property.name=/^(binding|_linkedBinding|dlopen)$/]",
    message: 'Native bindings are not allowed (SPEC §9).',
  },
];

export default tseslint.config(
  { ignores: ['dist/', 'coverage/', 'build/', 'node_modules/'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    languageOptions: {
      // no-implied-eval only inspects declared globals; without these,
      // setTimeout('code') slipped through (caught by test/lint-bans.test.ts).
      globals: {
        setTimeout: 'readonly',
        setInterval: 'readonly',
        setImmediate: 'readonly',
        globalThis: 'readonly',
      },
    },
    rules: {
      // SPEC §9: no dynamic code execution, ever.
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-syntax': ['error', ...SYNTAX_BANS],
      'no-restricted-imports': [
        'error',
        { paths: [...RESTRICTED_PATHS, EXEC_BOUNDARY], patterns: [TRANSPORT_BOUNDARY] },
      ],
    },
  },
  {
    // M2: no network globals in production code except the single call site.
    files: ['src/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', ...NETWORK_GLOBALS],
      'no-restricted-syntax': [
        'error',
        ...SYNTAX_BANS,
        {
          selector: "MemberExpression[object.name='globalThis'][property.name='fetch']",
          message: 'Network access goes through src/sources/http.ts only (SPEC §9, M2 design D9).',
        },
      ],
    },
  },
  {
    files: ['src/sources/transport.ts'],
    rules: { 'no-restricted-globals': 'off' },
  },
  {
    files: ['src/sources/http.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [...RESTRICTED_PATHS, EXEC_BOUNDARY] }],
    },
  },
  {
    files: ['src/git.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: RESTRICTED_PATHS, patterns: [TRANSPORT_BOUNDARY] },
      ],
    },
  },
  {
    // Test-only: the loopback test runs a real local HTTP server to prove the
    // decoded-size cap (M2 design D11).
    files: ['test/sources/transport.loopback.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: RESTRICTED_PATHS.filter((p) => p.name !== 'node:http').concat(EXEC_BOUNDARY),
        },
      ],
    },
  },
  {
    // Maintainer-run fixture recorder (M2 Task 2, M3 Task 2) and popular-list refresh (M3 Task 7).
    files: [
      'scripts/record-fixtures.mjs',
      'scripts/smoke-fetch-stub.mjs',
      'scripts/update-popular.ts',
    ],
    languageOptions: {
      globals: {
        console: 'readonly',
        fetch: 'readonly',
        Buffer: 'readonly',
        Response: 'readonly',
        Request: 'readonly',
        URL: 'readonly',
        setTimeout: 'readonly',
      },
    },
  },
  {
    // Test-only: builds throwaway git repos for integration and dist smoke tests (DECISIONS.md).
    files: ['test/support/git-repo.ts', 'scripts/smoke-dist.mjs'],
    languageOptions: {
      globals: { console: 'readonly', performance: 'readonly', clearTimeout: 'readonly' },
    },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: RESTRICTED_PATHS.filter((p) => p.name !== 'node:child_process').concat(
            EXEC_BOUNDARY,
          ),
        },
      ],
    },
  },
);
