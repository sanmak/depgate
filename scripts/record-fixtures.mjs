// Records real API responses for M2 tests (M2-AC7.3). Run by a maintainer:
//   node scripts/record-fixtures.mjs [--force]
// Sends only public package names/versions, advisory ids and CVE ids to the three
// M2 hosts (api.osv.dev, api.first.org, www.cisa.gov), with the same fixed headers
// as depgate itself. Writes decoded response bodies byte-for-byte under
// test/fixtures/sources/<YYYY-MM-DD>/ and prints SOURCES.md rows with SHA-256.
// Response content is data; nothing in it is executed or followed.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';

const force = process.argv.includes('--force');
const date = new Date().toISOString().slice(0, 10);
const root = join(import.meta.dirname, '..');
const outDir = join(root, 'test', 'fixtures', 'sources', date);
const HEADERS = { Accept: 'application/json', 'User-Agent': 'depgate' };
const rows = [];

async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { ...HEADERS, 'Content-Type': 'application/json' } : HEADERS,
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
  });
  const bytes = Buffer.from(await res.arrayBuffer());
  if (!res.ok) throw new Error(`${method} ${url} → HTTP ${res.status}`);
  return bytes;
}

function save(rel, bytes, method, url, what) {
  const file = join(outDir, rel);
  if (existsSync(file) && !force) throw new Error(`${rel} exists; pass --force to overwrite`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
  const sha = createHash('sha256').update(bytes).digest('hex');
  rows.push(`| \`sources/${date}/${rel}\` | ${method} ${url} | ${what} | ${date} | \`${sha}\` |`);
  return JSON.parse(bytes.toString('utf8'));
}

const q = (ecosystem, name, version) => ({ package: { ecosystem, name }, version });

async function querybatch(rel, queries, what) {
  const url = 'https://api.osv.dev/v1/querybatch';
  return save(rel, await call('POST', url, { queries }), 'POST', url, what);
}

const recordIds = new Set();
async function vuln(id) {
  if (recordIds.has(id)) return null;
  recordIds.add(id);
  const url = `https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`;
  return save(`osv/vulns/${id}.json`, await call('GET', url), 'GET', url, `OSV record ${id}`);
}

const idsOf = (batch) => batch.results.flatMap((r) => (r.vulns ?? []).map((v) => v.id));

// 1. lodash@4.17.15 (SPEC §15) and its records.
const lodash = await querybatch(
  'osv/querybatch-lodash-4.17.15.json',
  [q('npm', 'lodash', '4.17.15')],
  '`{queries:[npm lodash 4.17.15]}`',
);
const lodashRecords = [];
for (const id of idsOf(lodash)) lodashRecords.push(await vuln(id));

// 2. requests@2.19.0 (PyPI; PYSEC + GHSA alias join) and its records.
const requests = await querybatch(
  'osv/querybatch-requests-2.19.0.json',
  [q('PyPI', 'requests', '2.19.0')],
  '`{queries:[PyPI requests 2.19.0]}`',
);
for (const id of idsOf(requests)) await vuln(id);

// 3. lodash@4.17.23 (dist smoke path: the real typescript-action bump) and its records.
const lodash23 = await querybatch(
  'osv/querybatch-lodash-4.17.23.json',
  [q('npm', 'lodash', '4.17.23')],
  '`{queries:[npm lodash 4.17.23]}`',
);
const lodash23Records = [];
for (const id of idsOf(lodash23)) lodash23Records.push(await vuln(id));

// 4. One MAL- npm record: the first known-malicious npm release OSV lists under MAL-.
const MAL_CANDIDATES = [
  ['flatmap-stream', '0.1.1'],
  ['event-stream', '3.3.6'],
  ['ua-parser-js', '0.7.29'],
  ['coa', '2.0.3'],
  ['rc', '1.2.9'],
];
let malFound = null;
for (const [name, version] of MAL_CANDIDATES) {
  const url = 'https://api.osv.dev/v1/querybatch';
  const batch = JSON.parse(
    (await call('POST', url, { queries: [q('npm', name, version)] })).toString('utf8'),
  );
  const mal = idsOf(batch).find((id) => id.startsWith('MAL-'));
  if (mal) {
    malFound = { name, version, id: mal };
    break;
  }
}
if (!malFound) throw new Error('no MAL- record found for the candidate list; extend it');
await querybatch(
  `osv/querybatch-mal-${malFound.name}-${malFound.version}.json`,
  [q('npm', malFound.name, malFound.version)],
  `\`{queries:[npm ${malFound.name} ${malFound.version}]}\` (MAL sample)`,
);
await vuln(malFound.id);

// 5. KEV feed snapshot.
{
  const url = 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json';
  save('kev/known_exploited_vulnerabilities.json', await call('GET', url), 'GET', url, 'KEV feed');
}

// 6. EPSS for every CVE alias of the lodash 4.17.15 and 4.17.23 records.
{
  const cves = [
    ...new Set(
      [...lodashRecords, ...lodash23Records]
        .filter(Boolean)
        .flatMap((r) => [r.id, ...(r.aliases ?? [])])
        .filter((id) => /^CVE-\d{4}-\d{4,19}$/.test(id)),
    ),
  ].sort();
  const url = `https://api.first.org/data/v1/epss?cve=${cves.join(',')}`;
  save('epss/epss-lodash.json', await call('GET', url), 'GET', url, `EPSS for ${cves.length} CVEs`);
}

console.log(`\nRecorded ${rows.length} files under test/fixtures/sources/${date}/`);
console.log(`MAL sample: ${malFound.id} (npm ${malFound.name}@${malFound.version})\n`);
console.log('| File | Request | What | Date | SHA-256 |');
console.log('| --- | --- | --- | --- | --- |');
for (const row of rows) console.log(row);
