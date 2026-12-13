import { describe, expect, it } from 'vitest';
import { GitError, createGit, type Git } from '../../src/git.js';
import {
  CONFIG_PATH,
  ConfigError,
  MAX_CONFIG_BYTES,
  loadPolicy,
  parseConfig,
  resolvePolicy,
} from '../../src/policy/config.js';
import { TempRepo } from '../support/git-repo.js';

const NO_INPUTS = { mode: undefined, failClosed: undefined };

const SPEC_EXAMPLE = `# .github/depgate.yml
mode: enforce            # warn | enforce
fail-closed: false
dev-deps-warn-only: true
thresholds:
  cvss-block: 9.0
  epss-block: 0.10
  epss-cvss-floor: 7.0
  new-package-days: 30
  fresh-version-days: 3
  low-adoption-weekly: 100
trust:
  allow-scopes: ["@mycompany"]
  allow-packages: ["internal-tool"]
ignore:
  - id: GHSA-xxxx-xxxx-xxxx
    reason: "Not exploitable: we never parse untrusted YAML"
    expires: 2027-03-01
`;

describe('parseConfig', () => {
  it('M4-AC1.3 accepts the SPEC §7 example', () => {
    const p = resolvePolicy(NO_INPUTS, parseConfig(SPEC_EXAMPLE));
    expect(p).toEqual({
      mode: 'enforce',
      failClosed: false,
      devDepsWarnOnly: true,
      thresholds: { cvssBlock: 9, epssBlock: 0.1, epssCvssFloor: 7 },
      trust: {
        newPackageDays: 30,
        freshVersionDays: 3,
        lowAdoptionWeekly: 100,
        allowScopes: ['@mycompany'],
        allowPackages: ['internal-tool'],
      },
      ignore: [
        {
          id: 'GHSA-xxxx-xxxx-xxxx',
          reason: 'Not exploitable: we never parse untrusted YAML',
          expires: '2027-03-01',
        },
      ],
      source: 'base',
    });
  });

  it.each(['', '# only a comment\n', '---\n'])(
    'M4-AC1.6 an empty file means defaults (%j)',
    (t) => {
      const p = resolvePolicy(NO_INPUTS, parseConfig(t));
      expect(p.mode).toBe('warn');
      expect(p.thresholds.cvssBlock).toBe(9);
    },
  );

  it.each([
    ['mod: warn', 'mod'],
    ['mode: strict', 'mode'],
    ['fail-closed: "true"', 'fail-closed'],
    ['thresholds:\n  epss-block: 10', 'thresholds.epss-block'],
    ['thresholds:\n  cvss-blok: 9', 'thresholds.cvss-blok'],
    ['thresholds:\n  cvss-block: "9"', 'thresholds.cvss-block'],
    ['thresholds: 5', 'thresholds'],
    ['trust:\n  allow-scopes: ["mycompany"]', 'trust.allow-scopes[0]'],
    ['trust:\n  allow-packages: ["ok", ""]', 'trust.allow-packages[1]'],
    ['ignore:\n  - id: X\n    expires: 2027-01-01', 'ignore[0].reason'],
    ['ignore:\n  - id: X\n    reason: r\n    expires: 2027-01-01\n    by: me', 'ignore[0].by'],
  ])('M4-AC1.3 names the file and the key path: %j', (text, key) => {
    let message = '';
    try {
      parseConfig(text);
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      message = (error as Error).message;
    }
    expect(message).toContain(CONFIG_PATH);
    expect(message).toContain(`"${key}"`);
  });

  it.each([
    ['cvss-block', 0, true],
    ['cvss-block', 10, true],
    ['cvss-block', -0.1, false],
    ['cvss-block', 10.1, false],
    ['epss-cvss-floor', 10, true],
    ['epss-cvss-floor', 10.1, false],
    ['epss-block', 0, true],
    ['epss-block', 1, true],
    ['epss-block', 1.01, false],
    ['new-package-days', 0, true],
    ['new-package-days', -1, false],
    ['fresh-version-days', '.inf', false],
    ['low-adoption-weekly', '.nan', false],
    ['low-adoption-weekly', -1, false],
  ])('M4-AC1.4 range: %s = %s → %s', (key, value, ok) => {
    const parse = () => parseConfig(`thresholds:\n  ${key}: ${String(value)}`);
    if (ok) expect(parse).not.toThrow();
    else expect(parse).toThrow(ConfigError);
  });

  it('M4-AC1.4 caps list length and name length', () => {
    const list = (n: number) => `trust:\n  allow-packages: [${Array(n).fill('a').join(',')}]`;
    expect(() => parseConfig(list(1000))).not.toThrow();
    expect(() => parseConfig(list(1001))).toThrow(ConfigError);
    expect(() => parseConfig(`trust:\n  allow-packages: ["${'a'.repeat(215)}"]`)).toThrow(
      ConfigError,
    );
  });

  it.each([
    ['2027-03-01', true],
    ['2028-02-29', true],
    ['2027-02-29', false],
    ['2027-02-30', false],
    ['2027-13-01', false],
    ['2027-3-1', false],
    ['"2027-03-01T00:00:00Z"', false],
    ['never', false],
  ])('M4-AC1.5 expires %s → %s', (expires, ok) => {
    const parse = () => parseConfig(`ignore:\n  - {id: X, reason: r, expires: ${expires}}`);
    if (ok) expect(parse).not.toThrow();
    else expect(parse).toThrow(/ignore\[0\]\.expires/);
  });

  it('M4-AC1.5 id and reason must be present and bounded', () => {
    const entry = (id: string, reason: string) =>
      `ignore:\n  - {id: "${id}", reason: "${reason}", expires: 2027-01-01}`;
    expect(() => parseConfig(entry('', 'r'))).toThrow(/ignore\[0\]\.id/);
    expect(() => parseConfig(entry('X', '  '))).toThrow(/ignore\[0\]\.reason/);
    expect(() => parseConfig(entry('X', 'r'.repeat(501)))).toThrow(/ignore\[0\]\.reason/);
  });

  it.each([
    ['not YAML', 'mode: [warn'],
    ['a scalar', 'hello'],
    ['a list', '- a'],
    ['a tag', 'mode: !!str warn'],
    ['an anchor', 'mode: &a warn'],
    ['an alias', 'trust: &t {}\nignore: *t'],
    ['a merge key', '<<: {mode: warn}'],
    ['a duplicate key', 'mode: warn\nmode: enforce'],
    ['a prototype key', '__proto__: {mode: enforce}'],
    ['a constructor key', 'constructor: {prototype: {mode: enforce}}'],
    ['a nested prototype key', 'thresholds:\n  __proto__: {cvss-block: 10}'],
    ['deep nesting', `ignore: ${'['.repeat(200)}${']'.repeat(200)}`],
  ])('M4-AC1.6 M4-AC8.7 rejects %s and names the file', (_label, text) => {
    expect(() => parseConfig(text)).toThrow(ConfigError);
    expect(() => parseConfig(text)).toThrow(CONFIG_PATH);
    expect(({} as Record<string, unknown>).mode).toBeUndefined();
  });

  it('M4-AC1.11 M4-AC8.7 messages carry no control or bidi characters', () => {
    let message = '';
    try {
      parseConfig('"\\u202Eevil\\n::error::x": 1');
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('evil');
    expect(message).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  });
});

describe('resolvePolicy', () => {
  it('M4-AC1.2 input > config > default', () => {
    const config = parseConfig('mode: enforce\nfail-closed: true');
    expect(resolvePolicy(NO_INPUTS, null)).toMatchObject({
      mode: 'warn',
      failClosed: false,
      devDepsWarnOnly: true,
      source: 'default',
    });
    expect(resolvePolicy(NO_INPUTS, config)).toMatchObject({ mode: 'enforce', failClosed: true });
    expect(resolvePolicy({ mode: 'warn', failClosed: false }, config)).toMatchObject({
      mode: 'warn',
      failClosed: false,
    });
  });
});

describe('loadPolicy', () => {
  const withRepo = async (fn: (r: TempRepo) => Promise<void>) => {
    const r = new TempRepo();
    try {
      await fn(r);
    } finally {
      r.dispose();
    }
  };

  it('M4-AC1.1 uses the defaults when the base has no config', () =>
    withRepo(async (r) => {
      const base = r.write('a', '1').commit('base');
      const head = r.write('a', '2').commit('head');
      const out = await loadPolicy(createGit(r.dir), { baseSha: base, headSha: head }, NO_INPUTS);
      expect(out.policy.source).toBe('default');
      expect(out).toMatchObject({ changedInPr: false, prConfigError: null });
    }));

  it('M4-AC1.1 M4-AC8.4 the base tip wins over the merge base and over the PR', () =>
    withRepo(async (r) => {
      r.write(CONFIG_PATH, 'mode: warn\nfail-closed: false\n').commit('loose policy');
      r.git('branch', 'pr');
      const base = r.write(CONFIG_PATH, 'mode: enforce\nfail-closed: true\n').commit('tighten');
      r.git('checkout', '-q', 'pr');
      const head = r.write('a', '1').commit('pr work');
      const out = await loadPolicy(createGit(r.dir), { baseSha: base, headSha: head }, NO_INPUTS);
      expect(out.policy).toMatchObject({ mode: 'enforce', failClosed: true, source: 'base' });
      expect(out.changedInPr, 'a stale branch did not change the config').toBe(false);
    }));

  it.each([
    ['adds', '', 'mode: warn\n'],
    ['changes', 'mode: enforce\n', 'mode: warn\n'],
    ['deletes', 'mode: enforce\n', ''],
  ])('M4-AC1.8 reports a PR that %s the config and keeps the base version', (_l, before, after) =>
    withRepo(async (r) => {
      r.write('a', '1');
      if (before) r.write(CONFIG_PATH, before);
      const base = r.commit('base');
      if (after) r.write(CONFIG_PATH, after);
      else r.remove(CONFIG_PATH);
      const head = r.commit('head');
      const out = await loadPolicy(createGit(r.dir), { baseSha: base, headSha: head }, NO_INPUTS);
      expect(out.changedInPr).toBe(true);
      expect(out.prConfigError).toBeNull();
      expect(out.policy.mode).toBe(before ? 'enforce' : 'warn');
      expect(out.policy.source).toBe(before ? 'base' : 'default');
    }),
  );

  it('M4-AC1.8 reports a rename', () =>
    withRepo(async (r) => {
      const base = r.write(CONFIG_PATH, SPEC_EXAMPLE).commit('base');
      r.move(CONFIG_PATH, '.github/old.yml');
      const head = r.commit('rename');
      const out = await loadPolicy(createGit(r.dir), { baseSha: base, headSha: head }, NO_INPUTS);
      expect(out.changedInPr).toBe(true);
      expect(out.policy.source).toBe('base');
    }));

  it('M4-AC1.9 an invalid PR version is reported, with no other effect', () =>
    withRepo(async (r) => {
      const base = r.write(CONFIG_PATH, 'mode: enforce\n').commit('base');
      const head = r.write(CONFIG_PATH, 'mode: nope\n').commit('break it');
      const out = await loadPolicy(createGit(r.dir), { baseSha: base, headSha: head }, NO_INPUTS);
      expect(out.policy.mode).toBe('enforce');
      expect(out.prConfigError).toContain('"mode"');
    }));

  it('M4-AC1.6 an oversized, symlinked or directory config fails the run', async () => {
    const cases: ((r: TempRepo) => void)[] = [
      (r) => r.write(CONFIG_PATH, `#${'x'.repeat(MAX_CONFIG_BYTES)}`),
      (r) => r.symlink('../other.yml', CONFIG_PATH),
      (r) => r.write(`${CONFIG_PATH}/x`, 'mode: warn'),
    ];
    for (const setup of cases) {
      await withRepo(async (r) => {
        setup(r);
        const base = r.commit('base');
        await expect(
          loadPolicy(createGit(r.dir), { baseSha: base, headSha: base }, NO_INPUTS),
        ).rejects.toThrow(CONFIG_PATH);
      });
    }
  });

  it('M4-AC1.7 a base commit missing from the checkout fails the run, never defaults', () =>
    withRepo(async (r) => {
      const head = r.write('a', '1').commit('head');
      await expect(
        loadPolicy(createGit(r.dir), { baseSha: 'a'.repeat(40), headSha: head }, NO_INPUTS),
      ).rejects.toThrow(/fetch-depth: 0/);
    }));

  it('M4-AC1.7 any other git error fails the run', async () => {
    const git = {
      assertCommit: () => Promise.resolve(),
      blobSize: () => Promise.reject(new GitError('boom')),
    } as unknown as Git;
    await expect(
      loadPolicy(git, { baseSha: 'a'.repeat(40), headSha: 'b'.repeat(40) }, NO_INPUTS),
    ).rejects.toBeInstanceOf(ConfigError);
  });
});
