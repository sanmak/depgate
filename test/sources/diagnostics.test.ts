import { describe, expect, it } from 'vitest';
import {
  CATALOGUE,
  changeKey,
  isAllowedCause,
  sourceDiagnostic,
} from '../../src/sources/diagnostics.js';
import type { DependencyChange, SourceDiagnosticCode } from '../../src/types.js';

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
});
