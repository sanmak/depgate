// Source diagnostic catalogue (M2 and M3 requirements.md → "Source diagnostic catalogue").
// Every failure in src/sources becomes one of these; nothing is dropped silently.

import type {
  DependencyChange,
  SourceCause,
  SourceDiagnostic,
  SourceDiagnosticCode,
  SourceId,
} from '../types.js';

const MAX_SUBJECTS = 50;
const MAX_MESSAGE_CHARS = 200;

/** Causes produced by the HTTP client for any failed request. `http-<n>` is matched by prefix. */
const REQUEST_CAUSES: readonly SourceCause[] = [
  'network',
  'timeout',
  'too-large',
  'invalid-json',
  'schema',
  'content-type',
  'redirect-refused',
  'not-https',
  'host-refused',
  'circuit-open',
  'deadline',
  'internal',
];

interface CatalogueRow {
  impact: SourceDiagnostic['impact'];
  source: SourceId;
  causes: readonly SourceCause[];
  /** Whether `http-<n>` causes are allowed. */
  http: boolean;
}

const request = (impact: SourceDiagnostic['impact'], source: SourceId): CatalogueRow => ({
  impact,
  source,
  causes: REQUEST_CAUSES,
  http: true,
});

export const CATALOGUE: Readonly<Record<SourceDiagnosticCode, CatalogueRow>> = {
  'osv-unavailable': request('unverified', 'osv'),
  'osv-incomplete': {
    impact: 'unverified',
    source: 'osv',
    causes: ['limit', 'schema'],
    http: false,
  },
  'osv-record-unavailable': {
    ...request('degraded', 'osv'),
    causes: [...REQUEST_CAUSES, 'invalid-id'],
  },
  'osv-record-mismatch': { impact: 'degraded', source: 'osv', causes: ['schema'], http: false },
  'too-many-packages': { impact: 'unverified', source: 'osv', causes: ['limit'], http: false },
  'too-many-advisories': { impact: 'degraded', source: 'osv', causes: ['limit'], http: false },
  'kev-unavailable': request('degraded', 'kev'),
  'epss-unavailable': request('degraded', 'epss'),
  'epss-incomplete': { impact: 'degraded', source: 'epss', causes: ['limit'], http: false },
  'cvss-unparseable': { impact: 'degraded', source: 'osv', causes: ['unparseable'], http: false },
  'version-unorderable': {
    impact: 'degraded',
    source: 'osv',
    causes: ['unorderable'],
    http: false,
  },
  'cache-rejected': {
    impact: 'info',
    source: 'cache',
    causes: ['schema', 'stale', 'key-mismatch'],
    http: false,
  },
  // M3 (registry data and trust checks)
  'npm-unavailable': request('unverified', 'npm'),
  'npm-version-unavailable': request('degraded', 'npm'),
  'npm-downloads-unavailable': request('degraded', 'npm'),
  'pypi-unavailable': request('unverified', 'pypi'),
  'pypi-version-unavailable': request('degraded', 'pypi'),
  'pypi-provenance-unavailable': {
    ...request('degraded', 'pypi'),
    causes: [...REQUEST_CAUSES, 'limit'],
  },
  'too-many-registry-lookups': {
    impact: 'unverified',
    source: 'registry',
    causes: ['limit'],
    http: false,
  },
  'not-looked-up': {
    impact: 'unverified',
    source: 'registry',
    causes: ['private-source'],
    http: false,
  },
  'publish-time-invalid': {
    impact: 'degraded',
    source: 'registry',
    causes: ['clock-skew', 'schema'],
    http: false,
  },
  'popular-list-invalid': {
    impact: 'degraded',
    source: 'popular',
    causes: ['schema'],
    http: false,
  },
};

export function isAllowedCause(code: SourceDiagnosticCode, cause: SourceCause): boolean {
  const row = CATALOGUE[code];
  return row.causes.includes(cause) || (row.http && /^http-\d{3}$/.test(cause));
}

function truncate(text: string): string {
  const chars = Array.from(text);
  return chars.length > MAX_MESSAGE_CHARS
    ? `${chars.slice(0, MAX_MESSAGE_CHARS - 1).join('')}…`
    : text;
}

/** Builds a diagnostic; throws on a cause outside the catalogue row (a programming error). */
export function sourceDiagnostic(
  code: SourceDiagnosticCode,
  cause: SourceCause,
  subjects: readonly string[],
  message: string,
): SourceDiagnostic {
  if (!isAllowedCause(code, cause)) {
    throw new Error(`cause "${cause}" is not allowed for ${code}`);
  }
  const row = CATALOGUE[code];
  return {
    code,
    impact: row.impact,
    source: row.source,
    cause,
    subjects: subjects.slice(0, MAX_SUBJECTS),
    subjectCount: subjects.length,
    message: truncate(message),
  };
}

/** Stable identity of one DependencyChange: `lockfile\0name\0version`. */
export function changeKey(change: DependencyChange): string {
  return `${change.lockfile}\u0000${change.pkg.name}\u0000${change.pkg.version}`;
}
