import { describe, expect, it, vi } from 'vitest';
import { resolvePolicy } from '../../src/policy/config.js';
import {
  applyOverride,
  decide,
  lockfileWeight,
  sourceWeight,
  type DecideInput,
} from '../../src/policy/decide.js';
import { logDecision } from '../../src/policy/log.js';
import { CATALOGUE, changeKey, sourceDiagnostic } from '../../src/sources/diagnostics.js';
import {
  TRUST_RULES,
  type AdvisoryGroup,
  type ChangeTrust,
  type ChangeVulnerabilities,
  type DependencyChange,
  type Diagnostic,
  type DiagnosticCode,
  type Policy,
  type SourceDiagnostic,
  type SourceDiagnosticCode,
  type TrustCheck,
} from '../../src/types.js';

const NOW = Date.parse('2026-12-13T12:00:00Z');
const base = resolvePolicy({ mode: undefined, failClosed: undefined }, null);
const policy = (patch: Partial<Policy> = {}): Policy => ({ ...base, ...patch });
const FAIL_CLOSED = policy({ failClosed: true });

const change = (patch: Partial<DependencyChange> = {}, name = 'pkg'): DependencyChange => ({
  pkg: { ecosystem: 'npm', name, version: '1.0.0' },
  kind: 'added',
  direct: true,
  lockfile: 'package-lock.json',
  scope: 'runtime',
  origin: 'registry',
  registry: null,
  ...patch,
});

interface Adv {
  cvss?: number | null;
  epss?: number | null;
  kev?: boolean;
  fixed?: string | null;
  patch?: Partial<AdvisoryGroup>;
}
const advisory = ({ cvss = null, epss = null, kev = false, fixed = '1.0.1', patch }: Adv = {}) =>
  ({
    primaryId: 'GHSA-aaaa-bbbb-cccc',
    ids: ['CVE-2026-0001', 'GHSA-aaaa-bbbb-cccc', 'PYSEC-2026-1'],
    cves: ['CVE-2026-0001'],
    malicious: false,
    summary: null,
    published: null,
    modified: null,
    details: true,
    cvss: cvss === null ? null : { version: '3.1', score: cvss, vector: 'v' },
    severityLabel: null,
    kev: kev
      ? {
          status: 'listed',
          cve: 'CVE-2026-0001',
          dateAdded: '2026-01-01',
          knownRansomwareCampaignUse: null,
        }
      : { status: 'not-listed' },
    epss:
      epss === null
        ? { status: 'not-scored' }
        : { status: 'scored', cve: 'CVE-2026-0001', score: epss, percentile: 0.9, date: 'd' },
    fixed,
    ...patch,
  }) satisfies AdvisoryGroup as AdvisoryGroup;

const passed = (): TrustCheck[] => TRUST_RULES.map((rule) => ({ rule, status: 'passed' }));
const withCheck = (check: TrustCheck): TrustCheck[] =>
  passed().map((c) => (c.rule === check.rule ? check : c));

interface Row {
  change?: DependencyChange;
  advisories?: AdvisoryGroup[];
  vuln?: Partial<ChangeVulnerabilities>;
  checks?: TrustCheck[];
  registry?: ChangeTrust['registry'];
}
function input(rows: Row[], patch: Partial<DecideInput> = {}): DecideInput {
  const full = rows.map((r) => ({ ...r, change: r.change ?? change() }));
  return {
    diff: { changes: full.map((r) => r.change), diagnostics: [] },
    vulns: {
      changes: full.map((r) => ({
        change: r.change,
        status: 'checked',
        basis: 'registry-version',
        advisories: r.advisories ?? [],
        fixAll: null,
        ...r.vuln,
      })),
      diagnostics: [],
      kevCatalogVersion: null,
      epssDate: null,
    },
    trust: {
      changes: full.map((r) => ({
        change: r.change,
        registry: r.registry ?? { status: 'found' },
        checks: r.checks ?? passed(),
      })),
      diagnostics: [],
      popular: { npm: null, pypi: null },
    },
    policy: base,
    prConfigError: null,
    now: NOW,
    ...patch,
  };
}
const one = (row: Row, patch: Partial<DecideInput> = {}) => {
  const r = decide(input([row], patch));
  expect(r.findings.length).toBeLessThanOrEqual(1);
  return r.findings[0];
};

describe('vulnerability rules', () => {
  it('M4-AC2.1 KEV blocks with or without a fix or a score', () => {
    for (const fixed of ['1.0.1', null])
      expect(one({ advisories: [advisory({ kev: true, fixed })] })).toMatchObject({
        rule: 'kev',
        severity: 'block',
      });
    expect(one({ advisories: [advisory({ kev: true, cvss: 2 })] })?.severity).toBe('block');
  });

  it.each([
    // cvss, epss, fixed, rule, severity
    [9.0, null, true, 'cvss', 'block'],
    [8.9, null, true, 'vulnerability', 'warn'],
    [9.1, null, true, 'cvss', 'block'],
    [10, null, false, 'vulnerability', 'warn'],
    [7.0, 0.1, true, 'epss', 'block'],
    [6.9, 0.1, true, 'vulnerability', 'warn'],
    [7.1, 0.11, true, 'epss', 'block'],
    [7.0, 0.0999, true, 'vulnerability', 'warn'],
    [7.0, 0.1, false, 'vulnerability', 'warn'],
    [4.0, null, true, 'vulnerability', 'warn'],
    [4.1, null, true, 'vulnerability', 'warn'],
  ])(
    'M4-AC2.2 M4-AC2.3 M4-AC2.4 M4-AC2.7 CVSS %s, EPSS %s, fix %s → %s (%s)',
    (cvss, epss, hasFix, rule, severity) => {
      const a = advisory({ cvss, epss, fixed: hasFix ? '1.0.1' : null });
      expect(one({ advisories: [a] })).toMatchObject({ rule, severity });
    },
  );

  it('M4-AC2.4 below CVSS 4.0 there is no finding', () => {
    expect(decide(input([{ advisories: [advisory({ cvss: 3.9 })] }]))).toMatchObject({
      decision: 'allow',
      findings: [],
    });
  });

  it('M4-AC2.7 custom thresholds are inclusive too', () => {
    const p = policy({ thresholds: { cvssBlock: 5, epssBlock: 0.5, epssCvssFloor: 4 } });
    const rule = (a: Adv) => one({ advisories: [advisory(a)] }, { policy: p })?.rule;
    expect(rule({ cvss: 5 })).toBe('cvss');
    expect(rule({ cvss: 4.9 })).toBe('vulnerability');
    expect(rule({ cvss: 4, epss: 0.5 })).toBe('epss');
    expect(rule({ cvss: 4, epss: 0.49 })).toBe('vulnerability');
  });

  it('M4-AC2.5 an unscored advisory warns unless it is labelled LOW', () => {
    expect(one({ advisories: [advisory()] })).toMatchObject({
      severity: 'warn',
      reason: expect.stringContaining('severity unknown'),
    });
    const label = (severityLabel: AdvisoryGroup['severityLabel']) =>
      one({ advisories: [advisory({ patch: { severityLabel } })] });
    expect(label('CRITICAL')?.severity).toBe('warn');
    expect(label('LOW')).toBeUndefined();
  });

  it('M4-AC2.6 one finding per advisory; first rule shown, every matching rule named', () => {
    const all = advisory({ cvss: 9.8, epss: 0.9, kev: true });
    const r = decide(input([{ advisories: [all, advisory({ cvss: 5 })] }]));
    expect(r.findings).toHaveLength(2);
    expect(r.findings[0]?.rule).toBe('kev');
    expect(r.findings[0]?.reason).toContain('blocked by kev, cvss, epss');
    expect(one({ advisories: [advisory({ cvss: 9.8, epss: 0.9 })] })?.rule).toBe('cvss');
  });

  it('M4-AC2.8 the fix is the advisory fix; a different fixAll is mentioned', () => {
    const row = { advisories: [advisory({ cvss: 9 })], vuln: { fixAll: '2.0.0' } };
    expect(one(row)?.fix).toBe('1.0.1');
    expect(one(row)?.reason).toContain('2.0.0 fixes every known advisory');
    expect(one({ ...row, vuln: { fixAll: '1.0.1' } })?.reason).not.toContain('fixes every');
  });

  it('M4-AC2.9 a malicious group gives one malicious finding only', () => {
    const mal = advisory({ cvss: 10, patch: { primaryId: 'MAL-2026-1', malicious: true } });
    const checks = withCheck({
      rule: 'malicious',
      status: 'flagged',
      evidence: { rule: 'malicious', advisoryIds: ['MAL-2026-1'] },
    });
    expect(one({ advisories: [mal], checks })).toMatchObject({
      rule: 'malicious',
      severity: 'block',
    });
  });

  it('M4-AC2.10 a claimed version follows the same rules and says so', () => {
    const f = one({
      advisories: [advisory({ cvss: 9 })],
      vuln: { basis: 'claimed-version' },
    });
    expect(f).toMatchObject({ rule: 'cvss', severity: 'block' });
    expect(f?.reason).toContain('claimed by the lockfile');
  });
});

describe('trust rules', () => {
  const notFound = (level: 'package' | 'version', suggestions: string[] = []): TrustCheck => ({
    rule: 'not-found',
    status: 'flagged',
    evidence: {
      rule: 'not-found',
      level,
      suggestions: suggestions.map((name) => ({ name, distance: 1, downloads: 1 })),
    },
  });

  it('M4-AC3.1 malicious blocks, from the check or from the OSV data alone', () => {
    const evidence = { rule: 'malicious' as const, advisoryIds: ['MAL-1'] };
    expect(
      one({ checks: withCheck({ rule: 'malicious', status: 'flagged', evidence }) }),
    ).toMatchObject({ rule: 'malicious', severity: 'block' });
    const mal = advisory({ patch: { primaryId: 'MAL-1', malicious: true } });
    const crashed = passed().map(
      (c) => ({ rule: c.rule, status: 'unknown', cause: 'internal' }) as TrustCheck,
    );
    const r = decide(input([{ advisories: [mal], checks: crashed }]));
    expect(r.findings[0]).toMatchObject({ rule: 'malicious', severity: 'block' });
  });

  it.each(['package', 'version'] as const)('M4-AC3.2 not-found at level %s blocks', (level) => {
    expect(one({ checks: withCheck(notFound(level)) })).toMatchObject({
      rule: 'not-found',
      severity: 'block',
    });
  });

  it('M4-AC3.5 the fix names the closest suggestion, or says what to do', () => {
    const fix = (c: TrustCheck) => one({ checks: withCheck(c) })?.fix;
    expect(fix(notFound('package', ['requests', 'other']))).toContain('did you mean requests?');
    expect(fix(notFound('package'))).toBe('remove this package');
    expect(fix(notFound('version'))).toBe('use a published version');
  });

  it('M4-AC3.3 every other flagged check warns under its own rule id', () => {
    const m = { name: 'lodash', distance: 1, downloads: 1 };
    const evidence = [
      { rule: 'typosquat', targets: [m], candidateDownloads: 1 },
      { rule: 'new-package', firstPublished: '2026-12-01', ageDays: 12 },
      { rule: 'fresh-version', published: '2026-12-13', ageHours: 1 },
      { rule: 'provenance-regression', previousVersion: '0.9.0' },
      { rule: 'install-scripts', scripts: { install: 'x' }, introduced: true },
      { rule: 'low-adoption', weeklyDownloads: 3 },
      { rule: 'deprecated', message: 'old' },
    ] as const;
    expect(evidence).toHaveLength(TRUST_RULES.length - 2);
    for (const e of evidence) {
      const check = { rule: e.rule, status: 'flagged', evidence: e } as TrustCheck;
      for (const p of [base, FAIL_CLOSED])
        expect(one({ checks: withCheck(check) }, { policy: p })).toMatchObject({
          rule: e.rule,
          severity: 'warn',
        });
    }
  });

  it('M4-AC3.4 a changed package that is not found warns', () => {
    expect(
      one({
        change: change({ kind: 'changed', previousVersion: '0.9.0' }),
        registry: { status: 'not-found', level: 'version' },
      }),
    ).toMatchObject({ rule: 'not-found', severity: 'warn' });
  });

  const privateChecks = passed().map(
    (c) =>
      (c.rule === 'malicious' || c.rule === 'typosquat'
        ? c
        : { rule: c.rule, status: 'unknown', cause: 'private-source' }) as TrustCheck,
  );
  const privateRow = (c: DependencyChange): Row => ({
    change: c,
    checks: privateChecks,
    registry: { status: 'not-looked-up', cause: 'private-source' },
  });
  const notLookedUp = sourceDiagnostic('not-looked-up', 'private-source', ['k'], 'm');
  const decidePrivate = (c: DependencyChange, p = base) => {
    const i = input([privateRow(c)], { policy: p });
    return decide({ ...i, trust: { ...i.trust, diagnostics: [notLookedUp] } }).findings;
  };

  it.each([
    ['custom registry', { registry: 'https://npm.acme.example' }],
    ['git', { origin: 'git' }],
    ['url', { origin: 'url' }],
    [
      'source swap',
      {
        kind: 'changed',
        previousVersion: '1.0.0',
        registry: 'https://npm.acme.example',
        previousSource: { origin: 'registry', registry: null },
      },
    ],
  ] as [string, Partial<DependencyChange>][])(
    'M4-AC3.6 M4-AC4.4 %s gives exactly one warning, also under fail-closed',
    (_label, patch) => {
      for (const p of [base, FAIL_CLOSED]) {
        const findings = decidePrivate(change(patch), p);
        expect(findings).toHaveLength(1);
        expect(findings[0]).toMatchObject({ rule: 'private-source', severity: 'warn' });
      }
    },
  );

  it('M4-AC3.6 M4-AC4.7 a version bump of a private package is silent', () => {
    const c = change({ kind: 'changed', previousVersion: '0.9.0', registry: 'https://r.example' });
    expect(decidePrivate(c, FAIL_CLOSED)).toEqual([]);
  });

  it('M4-AC3.7 allow-scopes and allow-packages silence the private-source warning', () => {
    const trust = { ...base.trust, allowScopes: ['@acme'], allowPackages: ['tool'] };
    const p = policy({ trust });
    const c = { registry: 'https://r.example' };
    expect(decidePrivate(change(c, '@acme/x'), p)).toEqual([]);
    expect(decidePrivate(change(c, 'tool'), p)).toEqual([]);
    expect(decidePrivate(change(c, '@other/x'), p)).toHaveLength(1);
  });
});

describe('could not verify', () => {
  const LOCKFILE: Record<DiagnosticCode, ['warn' | 'none', 'warn' | 'none']> = {
    // [head degraded, base unverified]; head unverified is always a gate
    'too-large': ['none', 'warn'],
    'too-many-lockfiles': ['none', 'warn'],
    'budget-exhausted': ['none', 'warn'],
    'too-many-entries': ['none', 'warn'],
    'parse-timeout': ['none', 'warn'],
    malformed: ['none', 'warn'],
    'unsupported-version': ['none', 'warn'],
    'invalid-entry': ['none', 'warn'],
    unpinned: ['none', 'warn'],
    'extra-index-url': ['warn', 'warn'],
    'manifest-unavailable': ['none', 'warn'],
    'baseline-unavailable': ['warn', 'warn'],
    'not-regular-file': ['none', 'warn'],
    'git-error': ['none', 'warn'],
  };
  const lockDiag = (patch: Partial<Diagnostic>): Diagnostic => ({
    lockfile: 'a.lock',
    side: 'head',
    code: 'malformed',
    impact: 'unverified',
    message: 'm',
    ...patch,
  });
  const withLock = (d: Diagnostic, p = base) =>
    decide(input([], { policy: p, diff: { changes: [], diagnostics: [d] } }));

  it.each(Object.entries(LOCKFILE))(
    'M4-AC4.1 M4-AC4.5 M4-AC4.6 lockfile diagnostic %s',
    (key, [degraded, baseSide]) => {
      const code = key as DiagnosticCode;
      for (const side of ['head', 'both'] as const) {
        expect(withLock(lockDiag({ code, side })).decision).toBe('warn');
        expect(withLock(lockDiag({ code, side }), FAIL_CLOSED).decision).toBe('block');
      }
      expect(lockfileWeight({ code, side: 'head', impact: 'degraded' })).toBe(degraded);
      expect(lockfileWeight({ code, side: 'base', impact: 'unverified' })).toBe(baseSide);
      expect(withLock(lockDiag({ code, side: 'base' }), FAIL_CLOSED).decision).not.toBe('block');
    },
  );

  const SOURCES: Record<SourceDiagnosticCode, 'gate' | 'warn' | 'none'> = {
    'osv-unavailable': 'gate',
    'osv-incomplete': 'gate',
    'osv-record-unavailable': 'gate',
    'osv-record-mismatch': 'gate',
    'too-many-packages': 'gate',
    'too-many-advisories': 'gate',
    'kev-unavailable': 'gate',
    'epss-unavailable': 'gate',
    'epss-incomplete': 'gate',
    'cvss-unparseable': 'gate',
    'version-unorderable': 'gate',
    'cache-rejected': 'none',
    'npm-unavailable': 'gate',
    'npm-version-unavailable': 'warn',
    'npm-downloads-unavailable': 'warn',
    'pypi-unavailable': 'gate',
    'pypi-version-unavailable': 'warn',
    'pypi-provenance-unavailable': 'warn',
    'too-many-registry-lookups': 'gate',
    'not-looked-up': 'none',
    'publish-time-invalid': 'warn',
    'popular-list-invalid': 'warn',
  };
  const EXPECTED = { gate: ['warn', 'block'], warn: ['warn', 'warn'], none: ['allow', 'allow'] };

  it.each(Object.keys(CATALOGUE) as SourceDiagnosticCode[])(
    'M4-AC4.1 M4-AC4.2 M4-AC4.3 M4-AC4.4 M4-AC4.6 source diagnostic %s',
    (code) => {
      const weight = SOURCES[code];
      expect(sourceWeight(code)).toBe(weight);
      const row = CATALOGUE[code];
      // Every `unverified` source code can hide a block, except the private-source one.
      if (row.impact === 'unverified' && code !== 'not-looked-up') expect(weight).toBe('gate');
      if (row.impact === 'info') expect(weight).toBe('none');
      const d = sourceDiagnostic(code, row.causes[0] ?? 'network', [], 'm');
      const run = (p: Policy) => {
        const i = input([], { policy: p });
        return decide({ ...i, vulns: { ...i.vulns, diagnostics: [d] } });
      };
      expect([run(base).decision, run(FAIL_CLOSED).decision]).toEqual(EXPECTED[weight]);
      expect(run(base).findings).toHaveLength(weight === 'none' ? 0 : 1);
    },
  );

  it('M4-AC4.1 an outage over many packages is one finding', () => {
    const rows = Array.from({ length: 80 }, (_, i) => ({
      change: change({}, `p${String(i)}`),
      vuln: { status: 'unknown' as const },
    }));
    const i = input(rows);
    const keys = i.diff.changes.map(changeKey);
    const diagnostics = [sourceDiagnostic('osv-unavailable', 'network', keys, 'OSV down')];
    expect(decide({ ...i, vulns: { ...i.vulns, diagnostics } }).findings).toHaveLength(1);
  });

  it('M4-AC4.7 an unknown status no diagnostic covers is never silent', () => {
    const row: Row = { vuln: { status: 'unknown' } };
    expect(one(row)).toMatchObject({ rule: 'could-not-verify', severity: 'warn' });
    expect(one(row, { policy: FAIL_CLOSED })?.severity).toBe('block');
    const other: SourceDiagnostic = sourceDiagnostic('osv-incomplete', 'limit', ['x'], 'm');
    const i = input([row]);
    const r = decide({ ...i, vulns: { ...i.vulns, diagnostics: [other] } });
    expect(r.findings.filter((f) => f.change !== null)).toHaveLength(1);
  });

  it('M4-AC4.7 missing report entries count as unknown', () => {
    const i = input([{}]);
    const gone = {
      ...i,
      vulns: { ...i.vulns, changes: [] },
      trust: { ...i.trust, changes: [] },
    };
    expect(decide(gone).findings).toHaveLength(1);
    expect(decide({ ...gone, policy: FAIL_CLOSED }).decision).toBe('block');
  });

  it.each(['npm-version-unavailable', 'pypi-version-unavailable'] as const)(
    'M4-AC4.7 %s does not hide an unverified not-found under fail-closed',
    (code) => {
      const run = (rule: 'not-found' | 'fresh-version', p: Policy) => {
        const i = input([{ checks: withCheck({ rule, status: 'unknown', cause: 'http-500' }) }], {
          policy: p,
        });
        const keys = i.diff.changes.map(changeKey);
        const diagnostics = [sourceDiagnostic(code, 'http-500', keys, 'm')];
        return decide({ ...i, trust: { ...i.trust, diagnostics } });
      };
      expect(run('not-found', FAIL_CLOSED).decision).toBe('block');
      expect(run('not-found', base).findings, 'no duplicate warning by default').toHaveLength(1);
      expect(run('fresh-version', FAIL_CLOSED).decision).toBe('warn');
    },
  );

  it('M4-AC4.7 an unknown check that cannot block only warns', () => {
    const unknown = (rule: 'provenance-regression' | 'not-found'): Row => ({
      checks: withCheck({ rule, status: 'unknown', cause: 'schema' }),
    });
    expect(one(unknown('provenance-regression'), { policy: FAIL_CLOSED })?.severity).toBe('warn');
    expect(one(unknown('not-found'), { policy: FAIL_CLOSED })?.severity).toBe('block');
  });

  it('M4-AC4.9 an unreadable pull request warns, or blocks under fail-closed', () => {
    const patch = { unreadable: 'event payload could not be read.' };
    expect(decide(input([], patch)).decision).toBe('warn');
    expect(decide(input([], { ...patch, policy: FAIL_CLOSED })).decision).toBe('block');
  });

  it('M4-AC1.9 an invalid PR config is one warning, also under fail-closed', () => {
    const f = one({}, { prConfigError: 'Invalid "mode"', policy: FAIL_CLOSED });
    expect(f).toMatchObject({ change: null, rule: 'config', severity: 'warn' });
    expect(f?.reason).toContain('"mode"');
  });
});

describe('downgrades, ignores and the decision', () => {
  const KEV = advisory({ kev: true });
  const CVSS = advisory({ cvss: 9.5 });
  const EPSS = advisory({ cvss: 7.5, epss: 0.5 });
  const MAL = advisory({ patch: { primaryId: 'MAL-2026-1', malicious: true } });
  const missing = withCheck({
    rule: 'not-found',
    status: 'flagged',
    evidence: { rule: 'not-found', level: 'package', suggestions: [] },
  });

  it.each([
    ['M4-AC5.1', { scope: 'development' }, 'dev-dependency'],
    ['M4-AC5.2', { baselineUnavailable: true }, 'baseline-unavailable'],
  ] as [string, Partial<DependencyChange>, string][])(
    '%s downgrades vulnerability blocks only (%j)',
    (_id, patch, downgraded) => {
      const c = change(patch);
      for (const a of [KEV, CVSS, EPSS])
        expect(one({ change: c, advisories: [a] })).toMatchObject({ severity: 'warn', downgraded });
      expect(one({ change: c, advisories: [MAL] })?.severity).toBe('block');
      expect(one({ change: c, checks: missing })?.severity).toBe('block');
    },
  );

  it('M4-AC5.1 M4-AC5.2 the ids are in the titles above; scope unknown and the switch off still block', () => {
    expect(one({ change: change({ scope: 'unknown' }), advisories: [KEV] })?.severity).toBe(
      'block',
    );
    const off = policy({ devDepsWarnOnly: false });
    expect(
      one({ change: change({ scope: 'development' }), advisories: [KEV] }, { policy: off })
        ?.severity,
    ).toBe('block');
  });

  it('M4-AC5.3 a runtime use in another lockfile still blocks', () => {
    const r = decide(
      input([
        { change: change({ scope: 'development', lockfile: 'a' }), advisories: [KEV] },
        { change: change({ lockfile: 'b' }), advisories: [KEV] },
      ]),
    );
    expect(r.findings.map((f) => [f.change?.lockfile, f.severity])).toEqual([
      ['b', 'block'],
      ['a', 'warn'],
    ]);
  });

  const ignoring = (id: string, expires = '2027-01-01') =>
    policy({ ignore: [{ id, reason: 'not reachable', expires }] });

  it.each(['GHSA-aaaa-bbbb-cccc', 'cve-2026-0001', 'PYSEC-2026-1'])(
    'M4-AC5.4 ignore %s moves the finding out of the counts',
    (id) => {
      const r = decide(input([{ advisories: [KEV] }], { policy: ignoring(id) }));
      expect(r).toMatchObject({ decision: 'allow', findings: [] });
      expect(r.ignored).toMatchObject([
        { reason: 'not reachable', expires: '2027-01-01', finding: { rule: 'kev' } },
      ]);
    },
  );

  it('M4-AC5.4 other advisories are unaffected', () => {
    const r = decide(input([{ advisories: [KEV] }], { policy: ignoring('CVE-2026-00011') }));
    expect(r.decision).toBe('block');
  });

  it.each([
    ['2026-12-13T23:59:59.999Z', 'allow'],
    ['2026-12-14T00:00:00.000Z', 'block'],
  ])('M4-AC5.5 expires 2026-12-13 at %s → %s', (at, decision) => {
    const r = decide(
      input([{ advisories: [KEV] }], {
        policy: ignoring('CVE-2026-0001', '2026-12-13'),
        now: Date.parse(at),
      }),
    );
    expect(r.decision).toBe(decision);
    const warnings = r.findings.filter((f) => f.rule === 'ignore-expired');
    expect(warnings).toHaveLength(decision === 'block' ? 1 : 0);
    for (const w of warnings) {
      expect(w.reason).toContain('CVE-2026-0001');
      expect(w.reason).toContain('2026-12-13');
    }
  });

  it('M4-AC5.6 malware cannot be ignored by any of its ids', () => {
    for (const id of ['MAL-2026-1', 'GHSA-aaaa-bbbb-cccc', 'CVE-2026-0001']) {
      const r = decide(input([{ advisories: [MAL] }], { policy: ignoring(id) }));
      expect(r).toMatchObject({ decision: 'block', ignored: [] });
    }
  });

  it('M4-AC5.7 the worst severity wins; downgrades come before ignores', () => {
    expect(decide(input([{}])).decision).toBe('allow');
    expect(decide(input([{ advisories: [advisory({ cvss: 5 })] }])).decision).toBe('warn');
    expect(decide(input([{ advisories: [advisory({ cvss: 5 }), KEV] }])).decision).toBe('block');
    const r = decide(
      input([{ change: change({ scope: 'development' }), advisories: [KEV] }], {
        policy: ignoring('CVE-2026-0001'),
      }),
    );
    expect(r.ignored[0]?.finding.downgraded).toBe('dev-dependency');
  });

  it('M4-AC5.8 the order does not depend on input order', () => {
    const rows: Row[] = [
      { change: change({ lockfile: 'b' }, 'x'), advisories: [advisory({ cvss: 5 })] },
      { change: change({ lockfile: 'a' }, 'z'), advisories: [KEV] },
      { change: change({ lockfile: 'a' }, 'y'), advisories: [CVSS, KEV] },
    ];
    const names = (r: Row[]) =>
      decide(input(r)).findings.map((f) => `${f.severity} ${f.change?.pkg.name ?? ''} ${f.rule}`);
    const expected = ['block y cvss', 'block y kev', 'block z kev', 'warn x vulnerability'];
    expect(names(rows)).toEqual(expected);
    expect(names([...rows].reverse())).toEqual(expected);
  });

  function freeze<T>(value: T): T {
    if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
      Object.freeze(value);
      for (const v of Object.values(value)) freeze(v);
    }
    return value;
  }

  it('M4-AC5.9 decide and applyOverride mutate nothing, read no clock, and repeat exactly', () => {
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => {
      throw new Error('clock read');
    });
    try {
      const i = freeze(
        input([{ advisories: [KEV, CVSS] }], { policy: ignoring('X', '2026-01-01') }),
      );
      const first = freeze(decide(i));
      expect(decide(i)).toEqual(first);
      applyOverride(first, { status: 'applied', actor: 'a', at: 't' });
      applyOverride(first, { status: 'unverified', cause: 'c' });
    } finally {
      clock.mockRestore();
    }
  });
});

describe('applyOverride', () => {
  const blocked = decide(
    input([{ advisories: [advisory({ kev: true })], vuln: { status: 'unknown' } }], {
      policy: FAIL_CLOSED,
    }),
  );

  it('M4-AC6.2 downgrades every block, fail-closed ones included, and records the actor', () => {
    expect(blocked.findings.map((f) => f.severity)).toEqual(['block', 'block']);
    const r = applyOverride(blocked, { status: 'applied', actor: 'ana', at: 't' });
    expect(r.decision).toBe('warn');
    expect(r.findings.every((f) => f.downgraded === 'accept-risk')).toBe(true);
    expect(r.override).toEqual({ actor: 'ana', at: 't' });
  });

  it('M4-AC6.4 unverified keeps the blocks and adds one warning', () => {
    const r = applyOverride(blocked, { status: 'unverified', cause: 'http-403' });
    expect(r.decision).toBe('block');
    expect(r.findings.filter((f) => f.severity === 'warn')).toMatchObject([
      { rule: 'override-unverified', reason: expect.stringContaining('http-403') },
    ]);
  });

  it('M4-AC6.2 absent changes nothing', () => {
    expect(applyOverride(blocked, { status: 'absent' })).toBe(blocked);
  });
});

describe('logDecision', () => {
  it('M4-AC7.3 M4-AC8.7 prefixes and sanitises every line, and caps findings at 500', () => {
    const lines: string[] = [];
    const evil = '\n::error::x\u202e##[group]';
    const rows = Array.from({ length: 510 }, (_, i) => ({
      change: change({ lockfile: `l${evil}` }, `p${String(i)}${evil}`),
      advisories: [advisory({ kev: true, fixed: `1${evil}` })],
    }));
    const mid = decide(input(rows));
    const [first] = mid.findings;
    if (first === undefined) throw new Error('no finding');
    const r = applyOverride(
      {
        ...mid,
        ignored: [{ finding: first, reason: `r${evil}`, expires: '2027-01-01' }],
      },
      { status: 'applied', actor: `ana${evil}`, at: '2026-12-13T10:00:00Z' },
    );
    const group = { start: vi.fn(), end: vi.fn() };
    logDecision(r, base, (l) => lines.push(l), group);
    expect(group.start).toHaveBeenCalledWith('depgate: decision');
    expect(group.end).toHaveBeenCalledOnce();
    expect(lines[0]).toContain('decision: warn (0 blocking, 510 warning(s), 1 ignored)');
    expect(lines[0]).toContain('mode warn, fail-closed false, policy from defaults');
    expect(lines[1]).toContain('label by ana');
    expect(lines.filter((l) => l.startsWith('warn kev '))).toHaveLength(500);
    expect(lines).toContain('… 10 more finding(s) not shown');
    expect(lines.at(-1)).toMatch(/^ignored until 2027-01-01 \(r/);
    for (const l of lines) expect(l).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  });
});
