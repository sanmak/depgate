import { describe, expect, it } from 'vitest';
import {
  CATALOGUE,
  changeKey,
  isAllowedCause,
  sourceDiagnostic,
} from '../../src/sources/diagnostics.js';
import type { DependencyChange, SourceDiagnosticCode } from '../../src/types.js';

const M3_CODES: SourceDiagnosticCode[] = [
  'npm-unavailable',
  'npm-version-unavailable',
  'npm-downloads-unavailable',
  'pypi-unavailable',
  'pypi-version-unavailable',
  'pypi-provenance-unavailable',
  'too-many-registry-lookups',
  'not-looked-up',
  'publish-time-invalid',
  'popular-list-invalid',
];

const change: DependencyChange = {
  pkg: { ecosystem: 'npm', name: 'lodash', version: '4.17.15' },
  kind: 'added',
  direct: true,
  lockfile: 'package-lock.json',
  scope: 'runtime',
  origin: 'registry',
  registry: null,
};

describe('source diagnostics', () => {
  it('M2-AC6.1 every catalogue code has an impact, a source and allowed causes', () => {
    const codes: SourceDiagnosticCode[] = [
      'osv-unavailable',
      'osv-incomplete',
      'osv-record-unavailable',
      'osv-record-mismatch',
      'too-many-packages',
      'too-many-advisories',
      'kev-unavailable',
      'epss-unavailable',
      'epss-incomplete',
      'cvss-unparseable',
      'version-unorderable',
      'cache-rejected',
      ...M3_CODES,
    ];
    expect(Object.keys(CATALOGUE).sort()).toEqual([...codes].sort());
    expect(CATALOGUE['osv-unavailable'].impact).toBe('unverified');
    expect(CATALOGUE['kev-unavailable'].impact).toBe('degraded');
    expect(CATALOGUE['cache-rejected'].impact).toBe('info');
    expect(CATALOGUE['cvss-unparseable'].source).toBe('osv');
    expect(CATALOGUE['cache-rejected'].source).toBe('cache');
  });

  it('M2-AC6.1 causes are restricted to the catalogue row', () => {
    expect(isAllowedCause('osv-unavailable', 'http-503')).toBe(true);
    expect(isAllowedCause('osv-unavailable', 'circuit-open')).toBe(true);
    expect(isAllowedCause('osv-record-unavailable', 'invalid-id')).toBe(true);
    expect(isAllowedCause('osv-unavailable', 'invalid-id')).toBe(false);
    expect(isAllowedCause('osv-incomplete', 'network')).toBe(false);
    expect(isAllowedCause('epss-incomplete', 'limit')).toBe(true);
    expect(isAllowedCause('cache-rejected', 'key-mismatch')).toBe(true);
    expect(isAllowedCause('cvss-unparseable', 'schema')).toBe(false);
    expect(() => sourceDiagnostic('osv-incomplete', 'network', [], 'x')).toThrow(/not allowed/);
  });

  it('M2-AC6.1 subjects are capped at 50 with a count, messages at 200 characters', () => {
    const subjects = Array.from({ length: 120 }, (_, i) => `GHSA-${String(i)}`);
    const d = sourceDiagnostic('too-many-advisories', 'limit', subjects, 'x'.repeat(500));
    expect(d.subjects).toHaveLength(50);
    expect(d.subjectCount).toBe(120);
    expect(d.message).toHaveLength(200);
    expect(d.message.endsWith('…')).toBe(true);
    expect(d).toMatchObject({ code: 'too-many-advisories', impact: 'degraded', source: 'osv' });
  });

  it('M2-AC6.1 change keys join lockfile, name and version with NUL', () => {
    expect(changeKey(change)).toBe('package-lock.json\u0000lodash\u00004.17.15');
  });

  it('M3-AC1.4 registry diagnostics have the catalogue impact and source', () => {
    expect(CATALOGUE['npm-unavailable']).toMatchObject({ impact: 'unverified', source: 'npm' });
    expect(CATALOGUE['npm-version-unavailable']).toMatchObject({
      impact: 'degraded',
      source: 'npm',
    });
    expect(CATALOGUE['npm-downloads-unavailable']).toMatchObject({
      impact: 'degraded',
      source: 'npm',
    });
    expect(CATALOGUE['pypi-unavailable']).toMatchObject({ impact: 'unverified', source: 'pypi' });
    expect(CATALOGUE['pypi-version-unavailable']).toMatchObject({
      impact: 'degraded',
      source: 'pypi',
    });
    expect(CATALOGUE['pypi-provenance-unavailable']).toMatchObject({
      impact: 'degraded',
      source: 'pypi',
    });
    expect(CATALOGUE['too-many-registry-lookups']).toMatchObject({
      impact: 'unverified',
      source: 'registry',
    });
    expect(CATALOGUE['not-looked-up']).toMatchObject({ impact: 'unverified', source: 'registry' });
    expect(CATALOGUE['publish-time-invalid']).toMatchObject({
      impact: 'degraded',
      source: 'registry',
    });
    expect(CATALOGUE['popular-list-invalid']).toMatchObject({
      impact: 'degraded',
      source: 'popular',
    });
  });

  it('M3-AC1.4 registry diagnostics accept only their allowed causes', () => {
    for (const code of [
      'npm-unavailable',
      'npm-version-unavailable',
      'npm-downloads-unavailable',
      'pypi-unavailable',
      'pypi-version-unavailable',
    ] as const) {
      expect(isAllowedCause(code, 'http-404')).toBe(true);
      expect(isAllowedCause(code, 'too-large')).toBe(true);
      expect(isAllowedCause(code, 'internal')).toBe(true);
      expect(isAllowedCause(code, 'limit')).toBe(false);
      expect(isAllowedCause(code, 'private-source')).toBe(false);
    }
    expect(isAllowedCause('pypi-provenance-unavailable', 'limit')).toBe(true);
    expect(isAllowedCause('pypi-provenance-unavailable', 'http-403')).toBe(true);
    expect(isAllowedCause('too-many-registry-lookups', 'limit')).toBe(true);
    expect(isAllowedCause('too-many-registry-lookups', 'network')).toBe(false);
    expect(isAllowedCause('not-looked-up', 'private-source')).toBe(true);
    expect(isAllowedCause('not-looked-up', 'http-404')).toBe(false);
    expect(isAllowedCause('publish-time-invalid', 'clock-skew')).toBe(true);
    expect(isAllowedCause('publish-time-invalid', 'schema')).toBe(true);
    expect(isAllowedCause('publish-time-invalid', 'network')).toBe(false);
    expect(isAllowedCause('popular-list-invalid', 'schema')).toBe(true);
    expect(isAllowedCause('popular-list-invalid', 'http-404')).toBe(false);
    expect(() => sourceDiagnostic('not-looked-up', 'network', [], 'x')).toThrow(/not allowed/);
  });
});
