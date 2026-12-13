// Serves the recorded API responses in test/fixtures/sources/<date>/ to an injected
// fetch, newest date first (like scripts/smoke-fetch-stub.mjs for the dist bundle).
// An unrecorded registry path answers 503, never a not-found.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { json, type Handler } from './fake-fetch.js';

const ROOT = join(import.meta.dirname, '..', 'fixtures', 'sources');
const DIRS = readdirSync(ROOT)
  .sort()
  .reverse()
  .map((d) => join(ROOT, d));

const find = (rel: string) => DIRS.map((d) => join(d, rel)).find((f) => existsSync(f));

function recorded(rel: string): Response {
  const file = rel.includes('..') ? undefined : find(rel);
  if (file === undefined) return new Response('', { status: 503 });
  const meta = existsSync(`${file}.meta.json`)
    ? (JSON.parse(readFileSync(`${file}.meta.json`, 'utf8')) as {
        status: number;
        contentType: string;
      })
    : { status: 200, contentType: 'application/json' };
  return new Response(readFileSync(file), {
    status: meta.status,
    headers: { 'content-type': meta.contentType },
  });
}

export const recordedApi: Handler = ({ url, body }) => {
  const { hostname, pathname } = url;
  if (pathname === '/v1/querybatch') {
    const { queries } = JSON.parse(body ?? '{}') as {
      queries: { package: { name: string }; version: string }[];
    };
    return json({
      results: queries.map((q) => {
        const file = find(`osv/querybatch-${q.package.name}-${q.version}.json`);
        if (file === undefined) return {};
        return (JSON.parse(readFileSync(file, 'utf8')) as { results: unknown[] }).results[0];
      }),
    });
  }
  if (hostname === 'api.osv.dev')
    return recorded(`osv/vulns/${decodeURIComponent(pathname.slice('/v1/vulns/'.length))}.json`);
  if (hostname === 'www.cisa.gov') return recorded('kev/known_exploited_vulnerabilities.json');
  if (hostname === 'api.first.org') {
    const wanted = new Set((url.searchParams.get('cve') ?? '').split(','));
    const file = find('epss/epss-lodash.json') ?? '';
    const all = JSON.parse(readFileSync(file, 'utf8')) as { data: { cve: string }[] };
    const data = all.data.filter((r) => wanted.has(r.cve));
    return json({ ...all, total: data.length, offset: 0, limit: 100, data });
  }
  if (hostname === 'registry.npmjs.org') return recorded(`npm${pathname}.json`);
  if (hostname === 'api.npmjs.org')
    return recorded(`npmdl/${pathname.slice('/downloads/point/last-week/'.length)}.json`);
  return new Response('', { status: 503 });
};
