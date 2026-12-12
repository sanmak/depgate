// Preloaded with `node --import` by scripts/smoke-dist.mjs (M2-AC7.5). Replaces
// the global fetch with a router over the recorded API responses in
// test/fixtures/sources/<newest date>/, so the shipped bundle runs its real M2 path
// with no network. Any request to a host outside the M2 allowlist is recorded as a
// violation (written to DEPGATE_SMOKE_HOSTS) and fails.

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
const dir = dates.length > 0 ? join(base, dates.at(-1)) : null;
const ALLOWED = new Set(['api.osv.dev', 'api.first.org', 'www.cisa.gov']);
const hostsLog = process.env.DEPGATE_SMOKE_HOSTS;

const read = (rel) =>
  dir && existsSync(join(dir, rel)) ? readFileSync(join(dir, rel), 'utf8') : null;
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
  return jsonResponse('{}', 404);
};
