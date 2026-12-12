import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const repoRoot = join(import.meta.dirname, '..');
const eslint = new ESLint({ cwd: repoRoot });

async function ruleIds(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(repoRoot, filePath) });
  return (result?.messages ?? []).map((m) => m.ruleId ?? 'fatal');
}

const PROBE = 'src/__lint_probe__.ts';

describe('ESLint bans (SPEC §9)', () => {
  it.each([
    ['no-eval', "eval('1');\n"],
    ['no-implied-eval', "setTimeout('alert(1)', 10);\n"],
    ['no-new-func', "export const f = new Function('return 1');\n"],
    ['no-restricted-syntax', 'const p = "./x.js";\nexport const m = import(p);\n'],
    ['no-restricted-imports', "import { execFile } from 'node:child_process';\nvoid execFile;\n"],
    ['no-restricted-imports', "import { exec } from 'child_process';\nvoid exec;\n"],
    ['no-restricted-imports', "import vm from 'node:vm';\nvoid vm;\n"],
    [
      'no-restricted-imports',
      "import { getExecOutput } from '@actions/exec';\nvoid getExecOutput;\n",
    ],
  ])('AC7.2 %s fires in src/', async (rule, code) => {
    expect(await ruleIds(code, PROBE)).toContain(rule);
  });

  it.each([
    [
      "await import('node:child_process')",
      "export const m = await import('node:child_process');\n",
    ],
    ["import('child_process')", "export const m = import('child_process');\n"],
    ["import('node:vm')", "export const m = import('node:vm');\n"],
    [
      'createRequire',
      "import { createRequire } from 'node:module';\nexport const r = createRequire(import.meta.url);\n",
    ],
    [
      'module.createRequire',
      "import mod from 'module';\nexport const r = mod.createRequire(import.meta.url);\n",
    ],
    ['process.binding', "export const b = process.binding('spawn_sync');\n"],
    ['process.dlopen', "process.dlopen({ exports: {} }, '/tmp/x.node');\n"],
  ])('AC7.2 bypass attempt via %s is rejected', async (_label, code) => {
    const ids = await ruleIds(code, PROBE);
    expect(ids.some((id) => id === 'no-restricted-syntax' || id === 'no-restricted-imports')).toBe(
      true,
    );
  });

  it('AC7.2 a literal dynamic import is allowed', async () => {
    expect(await ruleIds("export const m = import('./x.js');\n", PROBE)).not.toContain(
      'no-restricted-syntax',
    );
  });

  it('AC7.2 control: @actions/exec is allowed in src/git.ts', async () => {
    const ids = await ruleIds(
      "import { getExecOutput } from '@actions/exec';\nvoid getExecOutput;\n",
      'src/git.ts',
    );
    expect(ids).not.toContain('no-restricted-imports');
  });

  it.each([
    ["import { execFile } from 'node:child_process';\nvoid execFile;\n"],
    ["import vm from 'node:vm';\nvoid vm;\n"],
  ])('AC7.2 control: src/git.ts still bans %s', async (code) => {
    expect(await ruleIds(code, 'src/git.ts')).toContain('no-restricted-imports');
  });
});

describe('egress bans (M2, SPEC §9)', () => {
  const NET_MODULES = [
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
  ];

  it.each([
    ['fetch', "export const r = fetch('https://api.osv.dev');\n"],
    ['XMLHttpRequest', 'export const x = new XMLHttpRequest();\n'],
    ['WebSocket', "export const w = new WebSocket('wss://x');\n"],
    ['EventSource', "export const e = new EventSource('https://x');\n"],
  ])('M2-AC1.1 the %s global is banned in src/', async (_label, code) => {
    expect(await ruleIds(code, PROBE)).toContain('no-restricted-globals');
  });

  it('M2-AC1.1 globalThis.fetch is banned in src/', async () => {
    expect(await ruleIds("export const r = globalThis.fetch('https://x');\n", PROBE)).toContain(
      'no-restricted-syntax',
    );
  });

  it.each(NET_MODULES)('M2-AC1.1 a static import of %s is banned in src/', async (mod) => {
    expect(await ruleIds(`import * as m from '${mod}';\nvoid m;\n`, PROBE)).toContain(
      'no-restricted-imports',
    );
  });

  it.each(NET_MODULES)('M2-AC1.1 a dynamic import of %s is banned in src/', async (mod) => {
    expect(await ruleIds(`export const m = import('${mod}');\n`, PROBE)).toContain(
      'no-restricted-syntax',
    );
  });

  it('M2-AC1.1 only src/sources/http.ts may import the transport', async () => {
    const code = "import { send } from './transport.js';\nvoid send;\n";
    expect(await ruleIds(code, 'src/sources/osv.ts')).toContain('no-restricted-imports');
    expect(await ruleIds(code, 'src/sources/http.ts')).not.toContain('no-restricted-imports');
  });

  it('M2-AC1.1 control: src/sources/transport.ts may use the fetch global', async () => {
    const ids = await ruleIds(
      'export const platformFetch: typeof fetch = (input, init) => fetch(input, init);\n',
      'src/sources/transport.ts',
    );
    expect(ids).not.toContain('no-restricted-globals');
  });

  it.each(['src/sources/transport.ts', 'src/sources/http.ts'])(
    'M2-AC1.1 control: %s still bans node:https',
    async (file) => {
      expect(await ruleIds("import * as h from 'node:https';\nvoid h;\n", file)).toContain(
        'no-restricted-imports',
      );
    },
  );
});

describe('source hygiene', () => {
  // Trojan Source: invisible bidi / zero-width / BOM / line-separator characters in
  // code are unreviewable. Tests must spell them as \u escapes.
  const INVISIBLE = new Set([
    0xfeff, 0x200b, 0x200c, 0x200d, 0x2028, 0x2029, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066,
    0x2067, 0x2068, 0x2069,
  ]);

  function tsFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) return /fixtures|hostile/.test(name) ? [] : tsFiles(full);
      return full.endsWith('.ts') ? [full] : [];
    });
  }

  it('no .ts file in src/ or test/ contains invisible characters', () => {
    const offenders = [
      ...tsFiles(join(repoRoot, 'src')),
      ...tsFiles(join(repoRoot, 'test')),
    ].filter((file) =>
      [...readFileSync(file, 'utf8')].some((ch) => INVISIBLE.has(ch.codePointAt(0) ?? 0)),
    );
    expect(offenders).toEqual([]);
  });
});
