// Preloaded with `node --import` by scripts/smoke-dist.mjs (M2-AC7.5, M3-AC8.4).
// Replaces the global fetch with a router over the recorded API responses in
// test/fixtures/sources/<date>/ (newest date first), so the shipped bundle runs its
// real M2 and M3 paths with no network. Registry responses replay their recorded
// status and content type from the `.meta.json` sidecar; an unrecorded registry
// path answers 503 (never a not-found). Any request to a host outside the allowlist
// is recorded as a violation (written to DEPGATE_SMOKE_HOSTS) and fails.

import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

const root = join(import.meta.dirname, '..');
const base = join(root, 'test', 'fixtures', 'sources');
const dates = existsSync(base)
  ? readdirSync(base)
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort()
  : [];
const dirs = dates.reverse().map((d) => join(base, d));
const ALLOWED = new Set([
  'api.osv.dev',
  'api.first.org',
  'www.cisa.gov',
  'registry.npmjs.org',
  'api.npmjs.org',
  'pypi.org',
  'api.github.com',
]);
const hostsLog = process.env.DEPGATE_SMOKE_HOSTS;

const find = (rel) => dirs.map((d) => join(d, rel)).find((f) => existsSync(f)) ?? null;
const read = (rel) => {
  const f = find(rel);
  return f ? readFileSync(f, 'utf8') : null;
};

/** A recorded registry response with its status and content type, or a 503. */
function recorded(rel) {
  const file = rel.includes('..') ? null : find(rel);
  if (!file) return new Response('', { status: 503 });
  const meta = existsSync(`${file}.meta.json`)
    ? JSON.parse(readFileSync(`${file}.meta.json`, 'utf8'))
    : { status: 200, contentType: 'application/json' };
  return new Response(readFileSync(file), {
    status: meta.status,
    headers: meta.contentType ? { 'content-type': meta.contentType } : {},
  });
}
const jsonResponse = (text, status = 200) =>
  new Response(text, { status, headers: { 'content-type': 'application/json' } });

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (hostsLog) appendFileSync(hostsLog, `${url.hostname}\n`);
  if (!ALLOWED.has(url.hostname) || url.protocol !== 'https:') {
    throw new TypeError(`smoke stub: request to non-allowlisted ${url.protocol}//${url.hostname}`);
  }
  if (url.hostname === 'api.osv.dev' && url.pathname === '/v1/querybatch') {
    const { queries } = JSON.parse(String(init.body ?? '{}'));
    const results = queries.map((q) => {
      const text = read(`osv/querybatch-${q.package.name}-${q.version}.json`);
      return text ? (JSON.parse(text).results[0] ?? {}) : {};
    });
    return jsonResponse(JSON.stringify({ results }));
  }
  if (url.hostname === 'api.osv.dev' && url.pathname.startsWith('/v1/vulns/')) {
    const id = decodeURIComponent(url.pathname.slice('/v1/vulns/'.length));
    const text = /^[A-Za-z0-9._:-]+$/.test(id) ? read(`osv/vulns/${id}.json`) : null;
    return text
      ? jsonResponse(text)
      : jsonResponse('{"code":5,"message":"Vulnerability not found"}', 404);
  }
  if (url.hostname === 'www.cisa.gov') {
    const text = read('kev/known_exploited_vulnerabilities.json');
    return text ? jsonResponse(text) : jsonResponse('{}', 404);
  }
  if (url.hostname === 'api.first.org') {
    const wanted = new Set((url.searchParams.get('cve') ?? '').split(','));
    const recorded = JSON.parse(read('epss/epss-lodash.json') ?? '{"data":[]}');
    const data = recorded.data.filter((row) => wanted.has(row.cve));
    return jsonResponse(
      JSON.stringify({
        status: 'OK',
        'status-code': 200,
        version: '1.0',
        access: 'public',
        total: data.length,
        offset: 0,
        limit: 100,
        data,
      }),
    );
  }
  // M4: the PR carries no labels, so a block stays.
  if (url.hostname === 'api.github.com') return jsonResponse('[]');
  if (url.hostname === 'registry.npmjs.org') return recorded(`npm${url.pathname}.json`);
  if (url.hostname === 'api.npmjs.org' && url.pathname.startsWith('/downloads/point/last-week/'))
    return recorded(`npmdl/${url.pathname.slice('/downloads/point/last-week/'.length)}.json`);
  if (url.hostname === 'pypi.org') {
    const project = /^\/pypi\/([^/]+)\/json$/.exec(url.pathname);
    if (project) return recorded(`pypi/${project[1]}.json`);
    const release = /^\/pypi\/([^/]+)\/([^/]+)\/json$/.exec(url.pathname);
    if (release) return recorded(`pypi/${release[1]}/${release[2]}.json`);
    const integrity = /^\/integrity\/([^/]+)\/([^/]+)\/([^/]+)\/provenance$/.exec(url.pathname);
    if (integrity)
      return recorded(`integrity/${integrity[1]}/${integrity[2]}/${integrity[3]}.json`);
    return new Response('', { status: 503 });
  }
  return jsonResponse('{}', 404);
};
