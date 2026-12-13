import { describe, expect, it } from 'vitest';
import { lowAdoption } from '../../src/trust/adoption.js';
import { newPackage } from '../../src/trust/age.js';
import { deprecated } from '../../src/trust/deprecated.js';
import { freshVersion } from '../../src/trust/freshVersion.js';
import { installScripts } from '../../src/trust/installScripts.js';
import { malicious } from '../../src/trust/malicious.js';
import { notFound } from '../../src/trust/notFound.js';
import { provenanceRegression } from '../../src/trust/provenance.js';
import { advisory, change, DAY, facts, found, input, iso, NOW, vuln } from './helpers.js';

const HOUR = 3_600_000;
const changed = (over: Parameters<typeof change>[0] = {}) =>
  change({ kind: 'changed', previousVersion: '1.0.0', version: '2.0.0', ...over });
const pypi = (over: Parameters<typeof change>[0] = {}) =>
  change({ ecosystem: 'PyPI', name: 'demo', version: '2.0', ...over });

describe('not-found (M3-AC5.1)', () => {
  it('M3-AC5.1 a package-level not-found on an added change is flagged with suggestions', () => {
    const c = change({ name: 'expres' });
    expect(notFound(input({ change: c, pkg: { status: 'not-found' } }))).toEqual({
      rule: 'not-found',
      status: 'flagged',
      evidence: {
        rule: 'not-found',
        level: 'package',
        suggestions: [{ name: 'express', distance: 1, downloads: 30_000_000 }],
      },
    });
  });

  it('M3-AC5.1 a version-level not-found is flagged with no suggestions', () => {
    const c = change();
    expect(
      notFound(input({ change: c, pkg: found({ '2.0.0': { status: 'not-found' } }) })),
    ).toEqual({
      rule: 'not-found',
      status: 'flagged',
      evidence: { rule: 'not-found', level: 'version', suggestions: [] },
    });
  });

  it('M3-AC5.1 an existing package and version pass; changed changes are not applicable', () => {
    expect(notFound(input()).status).toBe('passed');
    expect(notFound(input({ change: changed() })).status).toBe('not-applicable');
  });

  it.each([
    ['an unknown package', { status: 'unknown', cause: 'http-503' } as const, 'http-503'],
    ['an unknown version', found({ '2.0.0': { status: 'unknown', cause: 'timeout' } }), 'timeout'],
    ['a missing version entry', found({}), 'internal'],
  ])('M3-AC5.1 %s is unknown, never not-found', (_w, pkg, cause) => {
    expect(notFound(input({ pkg }))).toEqual({ rule: 'not-found', status: 'unknown', cause });
  });

  it('M3-AC4.2 private-source and over-the-cap changes are unknown', () => {
    expect(notFound(input({ pkg: null, skip: 'private-source' }))).toEqual({
      rule: 'not-found',
      status: 'unknown',
      cause: 'private-source',
    });
    expect(notFound(input({ pkg: null, skip: 'limit' }))).toMatchObject({ cause: 'limit' });
    expect(notFound(input({ pkg: null }))).toMatchObject({ cause: 'internal' });
  });
});

describe('malicious (M3-AC5.2)', () => {
  it('M3-AC5.2 any MAL- group flags with its primary ids', () => {
    const c = change();
    const v = vuln(c, { advisories: [advisory('GHSA-x', false), advisory('MAL-2024-1', true)] });
    expect(malicious(input({ change: c, vuln: v }))).toEqual({
      rule: 'malicious',
      status: 'flagged',
      evidence: { rule: 'malicious', advisoryIds: ['MAL-2024-1'] },
    });
  });

  it('M3-AC5.2 a malicious group flags even when the M2 entry is unknown', () => {
    const c = change();
    const v = vuln(c, { status: 'unknown', advisories: [advisory('MAL-1', true)] });
    expect(malicious(input({ change: c, vuln: v })).status).toBe('flagged');
  });

  it('M3-AC5.2 unknown M2 status without MAL is unknown (osv-unknown); missing entry is internal', () => {
    const c = change();
    expect(malicious(input({ change: c, vuln: vuln(c, { status: 'unknown' }) }))).toEqual({
      rule: 'malicious',
      status: 'unknown',
      cause: 'osv-unknown',
    });
    expect(malicious(input({ change: c, vuln: undefined }))).toMatchObject({ cause: 'internal' });
    expect(malicious(input({ change: c })).status).toBe('passed');
  });

  it('M3-AC5.12 malicious is still evaluated on a not-found package', () => {
    const c = change();
    const v = vuln(c, { advisories: [advisory('MAL-9', true)] });
    expect(malicious(input({ change: c, vuln: v, pkg: { status: 'not-found' } })).status).toBe(
      'flagged',
    );
  });

  it('M3-AC4.3 malicious runs for private-source changes', () => {
    const c = change({ origin: 'git' });
    const v = vuln(c, { advisories: [advisory('MAL-9', true)] });
    expect(malicious(input({ change: c, vuln: v, pkg: null, skip: 'private-source' })).status).toBe(
      'flagged',
    );
  });
});

describe('new-package (M3-AC5.4, M3-AC5.6)', () => {
  const at = (ms: number) =>
    input({ pkg: found({ '2.0.0': facts() }, { firstPublished: iso(ms) }) });

  it('M3-AC5.4 flags a package first published less than 30 days ago, with whole days', () => {
    expect(newPackage(at(10 * DAY + 5 * HOUR))).toEqual({
      rule: 'new-package',
      status: 'flagged',
      evidence: { rule: 'new-package', firstPublished: iso(10 * DAY + 5 * HOUR), ageDays: 10 },
    });
  });

  it('M3-AC5.6 exactly 30 days is not flagged; one millisecond less is', () => {
    expect(newPackage(at(30 * DAY)).status).toBe('passed');
    expect(newPackage(at(30 * DAY - 1)).status).toBe('flagged');
  });

  it('M3-AC5.6 a publish time more than 5 minutes ahead is clock-skew; within 5 minutes is age 0', () => {
    expect(newPackage(at(-6 * 60_000))).toEqual({
      rule: 'new-package',
      status: 'unknown',
      cause: 'clock-skew',
    });
    expect(newPackage(at(-4 * 60_000))).toMatchObject({
      status: 'flagged',
      evidence: { ageDays: 0 },
    });
  });

  it('M3-AC5.4 unknown first publish carries its cause; changed is not applicable', () => {
    const pkg = found(
      { '2.0.0': facts() },
      { firstPublished: null, firstPublishedCause: 'too-large' },
    );
    expect(newPackage(input({ pkg }))).toMatchObject({ status: 'unknown', cause: 'too-large' });
    expect(newPackage(input({ change: changed() })).status).toBe('not-applicable');
  });

  it('M3-AC5.12 a version-level not-found still evaluates new-package', () => {
    const pkg = found({ '2.0.0': { status: 'not-found' } }, { firstPublished: iso(DAY) });
    expect(newPackage(input({ pkg })).status).toBe('flagged');
  });

  it('M3-AC5.12 a package-level not-found skips new-package', () => {
    expect(newPackage(input({ pkg: { status: 'not-found' } }))).toEqual({
      rule: 'new-package',
      status: 'skipped',
      reason: 'not-found',
    });
  });

  it('M3-AC5.13 thresholds come from the options', () => {
    const i = at(10 * DAY);
    expect(newPackage({ ...i, opts: { ...i.opts, newPackageDays: 7 } }).status).toBe('passed');
  });
});

describe('fresh-version (M3-AC5.5, M3-AC5.6)', () => {
  const at = (ms: number, c = change()) =>
    input({ change: c, pkg: found({ [c.pkg.version]: facts({ published: iso(ms) }) }) });

  it('M3-AC5.5 flags a version published less than 3 days ago, with whole hours', () => {
    expect(freshVersion(at(30 * HOUR + 59 * 60_000))).toEqual({
      rule: 'fresh-version',
      status: 'flagged',
      evidence: { rule: 'fresh-version', published: iso(30 * HOUR + 59 * 60_000), ageHours: 30 },
    });
  });

  it('M3-AC5.6 exactly 3 days is not flagged; one millisecond less is', () => {
    expect(freshVersion(at(3 * DAY)).status).toBe('passed');
    expect(freshVersion(at(3 * DAY - 1)).status).toBe('flagged');
  });

  it('M3-AC5.5 applies to changed changes too', () => {
    expect(freshVersion(at(HOUR, changed())).status).toBe('flagged');
  });

  it('M3-AC5.5 a missing publish time is unknown with its cause; a PyPI release with no files is schema', () => {
    const c = pypi();
    expect(
      freshVersion(
        input({
          change: c,
          pkg: found({ '2.0': facts({ published: null, publishedCause: 'schema' }) }),
        }),
      ),
    ).toEqual({ rule: 'fresh-version', status: 'unknown', cause: 'schema' });
    expect(
      freshVersion(input({ pkg: found({ '2.0.0': facts({ published: null }) }) })),
    ).toMatchObject({ cause: 'internal' });
  });

  it('M3-AC5.6 future publish time beyond skew is clock-skew', () => {
    expect(freshVersion(at(-HOUR))).toMatchObject({ status: 'unknown', cause: 'clock-skew' });
  });

  it('M3-AC5.12 a version-level not-found skips fresh-version', () => {
    expect(freshVersion(input({ pkg: found({ '2.0.0': { status: 'not-found' } }) }))).toEqual({
      rule: 'fresh-version',
      status: 'skipped',
      reason: 'not-found',
    });
  });
});

describe('provenance-regression (M3-AC5.7, M3-AC5.8)', () => {
  const run = (before: boolean | null, after: boolean | null, c = changed()) =>
    provenanceRegression(
      input({
        change: c,
        pkg: found({
          [c.previousVersion ?? '']: facts({
            hasProvenance: before,
            ...(before === null ? { provenanceCause: 'http-403' as const } : {}),
          }),
          [c.pkg.version]: facts({ hasProvenance: after }),
        }),
      }),
    );

  it('M3-AC5.7 attested before, not after: flagged with the previous version', () => {
    expect(run(true, false)).toEqual({
      rule: 'provenance-regression',
      status: 'flagged',
      evidence: { rule: 'provenance-regression', previousVersion: '1.0.0' },
    });
  });

  it('M3-AC5.7 no attestation before, or attested after: passed', () => {
    expect(run(false, false).status).toBe('passed');
    expect(run(true, true).status).toBe('passed');
    expect(run(false, true).status).toBe('passed');
  });

  it('M3-AC5.7 unavailable data is unknown', () => {
    expect(run(null, false)).toMatchObject({ status: 'unknown', cause: 'http-403' });
    expect(run(true, null)).toMatchObject({ status: 'unknown', cause: 'internal' });
    const c = changed();
    expect(
      provenanceRegression(
        input({
          change: c,
          pkg: found({ '1.0.0': { status: 'unknown', cause: 'timeout' }, '2.0.0': facts() }),
        }),
      ),
    ).toMatchObject({ status: 'unknown', cause: 'timeout' });
  });

  it('M3-AC5.7 same-version source swaps and added changes are not applicable', () => {
    const swap = change({ kind: 'changed', previousVersion: '2.0.0', version: '2.0.0' });
    expect(provenanceRegression(input({ change: swap })).status).toBe('not-applicable');
    expect(provenanceRegression(input()).status).toBe('not-applicable');
  });

  it('M3-AC5.8 PyPI uses the PEP 740 result the same way', () => {
    const c = pypi({ kind: 'changed', previousVersion: '1.0' });
    expect(run(true, false, c).status).toBe('flagged');
  });
});

describe('install-scripts (M3-AC5.9)', () => {
  const run = (now: Record<string, string> | null, before?: Record<string, string> | null) => {
    const c = before === undefined ? change() : changed();
    const versions: Record<string, ReturnType<typeof facts>> = {
      [c.pkg.version]: facts({ installScripts: now }),
    };
    if (before !== undefined) versions['1.0.0'] = facts({ installScripts: before });
    return installScripts(input({ change: c, pkg: found(versions) }));
  };

  it('M3-AC5.9 preinstall/install/postinstall flag with names and commands', () => {
    expect(run({ preinstall: 'a', postinstall: 'b' })).toEqual({
      rule: 'install-scripts',
      status: 'flagged',
      evidence: {
        rule: 'install-scripts',
        scripts: { preinstall: 'a', postinstall: 'b' },
        introduced: null,
      },
    });
  });

  it('M3-AC5.9 other script names and empty commands do not flag', () => {
    expect(run({}).status).toBe('passed');
    expect(run({ install: '' }).status).toBe('passed');
  });

  it('M3-AC5.9 introduced: true when the previous version had none, false when it had some', () => {
    expect(run({ install: 'x' }, {})).toMatchObject({ evidence: { introduced: true } });
    expect(run({ install: 'x' }, { postinstall: 'y' })).toMatchObject({
      evidence: { introduced: false },
    });
    expect(run({ install: 'x' }, null)).toMatchObject({ evidence: { introduced: null } });
  });

  it('M3-AC5.9 unavailable scripts are unknown; PyPI is not applicable', () => {
    expect(run(null)).toMatchObject({ status: 'unknown', cause: 'schema' });
    expect(installScripts(input({ change: pypi() })).status).toBe('not-applicable');
  });
});

describe('low-adoption (M3-AC5.10, M3-AC5.14)', () => {
  const run = (weekly: number | null, over: Parameters<typeof change>[0] = {}) => {
    const c = change(over);
    return lowAdoption(
      input({
        change: c,
        pkg: found(
          { [c.pkg.version]: facts() },
          {
            weeklyDownloads: weekly,
            ...(weekly === null ? { downloadsCause: 'http-404' as const } : {}),
          },
        ),
      }),
    );
  };

  it('M3-AC5.10 fewer than 100 weekly downloads flag with the count; 100 passes', () => {
    expect(run(99)).toEqual({
      rule: 'low-adoption',
      status: 'flagged',
      evidence: { rule: 'low-adoption', weeklyDownloads: 99 },
    });
    expect(run(100).status).toBe('passed');
  });

  it('M3-AC5.10 unknown downloads are unknown with the downloads cause', () => {
    expect(run(null)).toMatchObject({ status: 'unknown', cause: 'http-404' });
  });

  it('M3-AC5.14 allow-listed scopes skip low-adoption', () => {
    const c = change({ name: '@acme/tool' });
    const i = input({ change: c, pkg: found({ '2.0.0': facts() }, { weeklyDownloads: 3 }) });
    expect(lowAdoption({ ...i, opts: { ...i.opts, allowScopes: ['@acme'] } })).toEqual({
      rule: 'low-adoption',
      status: 'skipped',
      reason: 'allow-scope',
    });
    expect(lowAdoption(i).status).toBe('flagged');
  });

  it('M3-AC5.10 PyPI and changed changes are not applicable', () => {
    expect(lowAdoption(input({ change: pypi() })).status).toBe('not-applicable');
    expect(lowAdoption(input({ change: changed() })).status).toBe('not-applicable');
  });
});

describe('deprecated (M3-AC5.11)', () => {
  const run = (d: string | null | undefined, c = change()) =>
    deprecated(input({ change: c, pkg: found({ [c.pkg.version]: facts({ deprecated: d }) }) }));

  it('M3-AC5.11 a non-empty message flags with the message', () => {
    expect(run('use x instead')).toEqual({
      rule: 'deprecated',
      status: 'flagged',
      evidence: { rule: 'deprecated', message: 'use x instead' },
    });
    expect(run('old', changed()).status).toBe('flagged');
  });

  it('M3-AC5.11 empty or absent is passed; unavailable is unknown; PyPI is not applicable', () => {
    expect(run('').status).toBe('passed');
    expect(run(undefined).status).toBe('passed');
    expect(run(null)).toMatchObject({ status: 'unknown', cause: 'schema' });
    expect(deprecated(input({ change: pypi() })).status).toBe('not-applicable');
  });
});

describe('PyPI applicability (M3-AC3.6)', () => {
  it('M3-AC3.6 install-scripts, low-adoption and deprecated are not applicable on PyPI', () => {
    const i = input({ change: pypi() });
    for (const rule of [installScripts, lowAdoption, deprecated])
      expect(rule(i).status).toBe('not-applicable');
    expect(NOW).toBeGreaterThan(0);
  });
});
