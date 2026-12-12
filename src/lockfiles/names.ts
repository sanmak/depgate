// Package-name and version validation, PEP 503 normalisation, and origin /
// registry classification (design D6). Names and URLs here come from PR-controlled
// lockfiles: validate, never trust.

import type { Origin } from '../types.js';
import { MAX_FIELD_CHARS } from './limits.js';

const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9_~-][a-z0-9._~-]*$/i;
const PYPI_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const VERSION = /^[\x21-\x7e]+$/;

const DEFAULT_NPM_HOSTS = new Set(['registry.npmjs.org', 'registry.yarnpkg.com']);
const DEFAULT_PYPI_INDEXES = new Set(['https://pypi.org/simple', 'https://pypi.python.org/simple']);

export function isValidNpmName(name: string): boolean {
  return name.length > 0 && name.length <= 214 && NPM_NAME.test(name);
}

export function isValidPypiName(name: string): boolean {
  return name.length > 0 && name.length <= MAX_FIELD_CHARS && PYPI_NAME.test(name);
}

/** PEP 503: lowercase, runs of `-`, `_`, `.` become one `-`. */
export function normalisePypiName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '-');
}

export function isValidVersion(version: string): boolean {
  return version.length > 0 && version.length <= MAX_FIELD_CHARS && VERSION.test(version);
}

export interface OriginInfo {
  origin: Origin;
  registry: string | null;
}

const GIT_PREFIXES = ['git+', 'git:', 'git@', 'github:', 'gitlab:', 'bitbucket:', 'ssh:'];

function isGitSpec(spec: string): boolean {
  return GIT_PREFIXES.some((p) => spec.startsWith(p)) || /\.git(?:#|$)/.test(spec);
}

/** Scheme, host, port and path with no credentials, query or fragment. */
function cleanUrl(url: URL, path: string): string {
  const port = url.port ? `:${url.port}` : '';
  return `${url.protocol}//${url.hostname}${port}${path}`;
}

/**
 * Classifies an npm `resolved` value (package-lock, yarn v1) or pnpm tarball URL.
 * Returns 'first-party' for local packages, which callers skip.
 */
export function classifyNpmResolved(
  resolved: string | undefined,
  name: string,
): OriginInfo | 'first-party' {
  if (resolved === undefined || resolved === '') return { origin: 'registry', registry: null };
  if (resolved.startsWith('file:') || resolved.startsWith('link:')) return 'first-party';
  if (isGitSpec(resolved)) return { origin: 'git', registry: null };

  let url: URL;
  try {
    url = new URL(resolved);
  } catch {
    return { origin: 'url', registry: null };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    return { origin: 'url', registry: null };

  const marker = url.pathname.indexOf('/-/');
  if (marker === -1) return { origin: 'url', registry: null };
  if (DEFAULT_NPM_HOSTS.has(url.hostname)) return { origin: 'registry', registry: null };

  const beforeTarball = url.pathname.slice(0, marker);
  const candidates = [`/${name}`, `/${name.replace('/', '%2f')}`, `/${name.replace('/', '%2F')}`];
  const suffix = candidates.find((c) => beforeTarball.endsWith(c));
  const prefix = suffix === undefined ? '' : beforeTarball.slice(0, -suffix.length);
  return { origin: 'registry', registry: cleanUrl(url, prefix) };
}

/** Returns null for the public PyPI index, else the index URL without credentials. */
export function classifyPypiIndex(index: string): string | null {
  let url: URL;
  try {
    url = new URL(index);
  } catch {
    return 'invalid-url';
  }
  const cleaned = cleanUrl(url, url.pathname.replace(/\/+$/, ''));
  return DEFAULT_PYPI_INDEXES.has(cleaned) ? null : cleaned;
}
