import { describe, expect, it } from 'vitest';
import { lowAdoption } from '../../src/trust/adoption.js';
import { allowListed, DEFAULT_OPTIONS } from '../../src/trust/rule.js';
import { evaluateTrust, fetchRegistryFacts } from '../../src/trust/index.js';
import type { DependencyChange, EcosystemId, TrustOptions } from '../../src/types.js';

const change = (name: string, ecosystem: EcosystemId = 'npm'): DependencyChange => ({
  pkg: { ecosystem, name, version: '1.0.0' },
  kind: 'added',
  direct: true,
  lockfile: 'l',
  scope: 'runtime',
  origin: 'registry',
  registry: null,
});
const allow = (...allowPackages: string[]): TrustOptions => ({ ...DEFAULT_OPTIONS, allowPackages });
const list = (ecosystem: EcosystemId, name: string) => ({
  schema: 1,
  ecosystem,
  source: 'test',
  retrieved: '2026-12-01',
  period: 'last-week',
  packages: [
    { name, downloads: 1e8 },
    ...Array.from({ length: 1000 }, (_, i) => ({
      name: `zz-${String(i).padStart(4, '0')}`,
      downloads: 1,
    })),
  ],
});

describe('allow-packages', () => {
  it('M4-AC3.8 npm names match exactly, PyPI names after PEP 503', () => {
    expect(allowListed(change('tool'), allow('tool'))).toBe('allow-package');
    expect(allowListed(change('Tool'), allow('tool'))).toBeNull();
    expect(allowListed(change('foo-bar', 'PyPI'), allow('Foo_Bar'))).toBe('allow-package');
    expect(allowListed(change('foo-bar'), allow('Foo_Bar'))).toBeNull();
  });

  it('M4-AC3.8 skips typosquat and low-adoption, and nothing else', () => {
    const c = change('lodahs');
    const vuln = {
      change: c,
      status: 'checked' as const,
      basis: 'registry-version' as const,
      advisories: [],
      fixAll: null,
    };
    const run = (options: TrustOptions, ch = c) =>
      evaluateTrust(
        [ch],
        {
          changes: [{ ...vuln, change: ch }],
          diagnostics: [],
          kevCatalogVersion: null,
          epssDate: null,
        },
        {
          lookups: new Map([[`npm\u0000${ch.pkg.name}`, { status: 'not-found' as const }]]),
          skipped: new Map(),
          diagnostics: [],
        },
        { popular: { npm: list('npm', 'lodash'), pypi: list('PyPI', 'requests') } },
        options,
      ).changes[0]?.checks;
    const before = run(DEFAULT_OPTIONS);
    const after = run(allow('lodahs'));
    expect(after?.find((x) => x.rule === 'not-found')?.status).toBe('flagged');
    for (const [i, check] of (after ?? []).entries()) {
      if (check.rule === 'typosquat' || check.rule === 'low-adoption') continue;
      expect(check).toEqual(before?.[i]);
    }
    const input = { change: c, pkg: null, skip: null, vuln, popular: null, now: 0 };
    expect(lowAdoption({ ...input, opts: allow('lodahs') })).toEqual({
      rule: 'low-adoption',
      status: 'skipped',
      reason: 'allow-package',
    });
  });

  it('M4-AC3.8 requests no downloads for an allowed package', async () => {
    const urls: string[] = [];
    const answer = (url: string) => {
      urls.push(url);
      return Promise.resolve({ ok: false as const, cause: 'network' as const });
    };
    const http = {
      getJson: answer,
      getJsonOrNotFound: answer,
      postJson: answer,
      getGitHubJson: () => Promise.reject(new Error('unused')),
      abortAll: () => undefined,
    };
    await fetchRegistryFacts([change('tool')], allow('tool'), { http });
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.map((u) => new URL(u).hostname)).not.toContain('api.npmjs.org');
  });
});
