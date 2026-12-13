// Records real API responses for M2 tests (M2-AC7.3) and, with --m3, for M3 tests
// (M3-AC8.2). Run by a maintainer:
//   node scripts/record-fixtures.mjs [--force]        # M2: OSV, KEV, EPSS
//   node scripts/record-fixtures.mjs --m3 [--force]   # M3: npm registry, npm downloads, PyPI
//   GITHUB_TOKEN=… node scripts/record-fixtures.mjs --m4 <owner/repo> <pr>   # M4: label API
// M4 reads the labels and timeline of one PR and keeps only id, event, actor login,
// created_at and label name. The token goes to api.github.com only and is not stored.
// M3 also prints probe facts (404 bodies, redirects, abbreviated packument fields,
// popular-list sources) for DECISIONS.md; paste that output back into the session.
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

// M3 constants live here: recordM3() runs before the bottom of the module.
const probes = [];
const MAX_FIXTURE = 3 * 1024 * 1024;
const NPM = 'https://registry.npmjs.org';
const DL = 'https://api.npmjs.org/downloads/point/last-week';
const PYPI = 'https://pypi.org';
const MISSING = 'this-package-does-not-exist-zz9q';
const json = (r) => JSON.parse(r.bytes.toString('utf8'));

if (process.argv.includes('--m4')) {
  await recordM4();
  process.exit(0);
}
if (process.argv.includes('--m3')) {
  await recordM3();
  process.exit(0);
}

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

// ---------------------------------------------------------------------------
// M3: registry responses. Every response is kept whatever its status (404s are
// the point), with a `.meta.json` sidecar holding status, content type and
// Location. Redirects are recorded, never followed.

async function raw(url, accept = 'application/json') {
  const res = await fetch(url, {
    headers: { ...HEADERS, Accept: accept },
    redirect: 'manual',
  });
  const bytes = Buffer.from(await res.arrayBuffer());
  return {
    bytes,
    status: res.status,
    contentType: res.headers.get('content-type'),
    location: res.headers.get('location'),
  };
}

function saveRaw(rel, r, url, what) {
  const meta = Buffer.from(
    `${JSON.stringify({ status: r.status, contentType: r.contentType, location: r.location }, null, 2)}\n`,
  );
  for (const [file, bytes, label] of [
    [rel, r.bytes, what],
    [`${rel}.meta.json`, meta, `status/content-type of ${what}`],
  ]) {
    const full = join(outDir, file);
    if (existsSync(full) && !force) throw new Error(`${file} exists; pass --force to overwrite`);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, bytes);
    const sha = createHash('sha256').update(bytes).digest('hex');
    rows.push(`| \`sources/${date}/${file}\` | GET ${url} | ${label} | ${date} | \`${sha}\` |`);
  }
  const short = r.bytes.length <= 300 ? r.bytes.toString('utf8') : `${r.bytes.length} bytes`;
  probes.push(
    `${r.status} ${r.contentType ?? '-'}${r.location ? ` → ${r.location}` : ''}  ${url}  ${short}`,
  );
  return r;
}

async function rec(rel, url, what, accept) {
  const r = await raw(url, accept);
  if (r.bytes.length > MAX_FIXTURE) {
    probes.push(`SKIPPED (${r.bytes.length} bytes > 3 MiB) ${url}`);
    return r;
  }
  return saveRaw(rel, r, url, what);
}

async function recordM3() {
  // npm packuments.
  await rec(
    'npm/left-pad.json',
    `${NPM}/left-pad`,
    'npm packument left-pad (deprecated, no attestations)',
  );
  const sig = await rec(
    'npm/sigstore.json',
    `${NPM}/sigstore`,
    'npm packument sigstore (attestations)',
  );
  await rec(
    'npm/bufferutil.json',
    `${NPM}/bufferutil`,
    'npm packument bufferutil (install script)',
  );
  await rec(
    'npm/@sigstore%2fcore.json',
    `${NPM}/@sigstore%2fcore`,
    'npm packument @sigstore/core (scoped, %2f)',
  );
  await rec(
    'npm/JSONStream.json',
    `${NPM}/JSONStream`,
    'npm packument JSONStream (mixed-case legacy name)',
  );
  await rec(`npm/${MISSING}.json`, `${NPM}/${MISSING}`, 'npm packument 404');
  await rec(
    'npm/left-pad.abbreviated.json',
    `${NPM}/left-pad`,
    'npm abbreviated packument left-pad',
    'application/vnd.npm.install-v1+json',
  );
  // npm per-version manifests.
  const sigVersions = Object.keys(json(sig).versions ?? {});
  const attested = sigVersions.filter((v) => json(sig).versions[v]?.dist?.attestations);
  const unattested = sigVersions.filter((v) => !json(sig).versions[v]?.dist?.attestations);
  probes.push(
    `sigstore: ${attested.length} attested versions (first ${attested[0]}), ${unattested.length} without (last ${unattested.at(-1)})`,
  );
  await rec(
    'npm/sigstore/5.0.2.json',
    `${NPM}/sigstore/5.0.2`,
    'npm version sigstore@5.0.2 (attested)',
  );
  await rec(
    'npm/left-pad/1.3.0.json',
    `${NPM}/left-pad/1.3.0`,
    'npm version left-pad@1.3.0 (deprecated)',
  );
  await rec(
    'npm/left-pad/9.9.9.json',
    `${NPM}/left-pad/9.9.9`,
    'npm version 404 (missing version)',
  );
  await rec(
    'npm/@sigstore%2fcore/latest.json',
    `${NPM}/@sigstore%2fcore/latest`,
    'npm version scoped latest',
  );
  // npm downloads.
  await rec('npmdl/left-pad.json', `${DL}/left-pad`, 'npm downloads left-pad');
  await rec(
    'npmdl/@sigstore/core.json',
    `${DL}/@sigstore/core`,
    'npm downloads @sigstore/core (scoped, unencoded)',
  );
  await rec(`npmdl/${MISSING}.json`, `${DL}/${MISSING}`, 'npm downloads 404');
  // PyPI.
  const pySig = await rec(
    'pypi/sigstore.json',
    `${PYPI}/pypi/sigstore/json`,
    'PyPI project sigstore',
  );
  await rec(
    'pypi/requests/2.19.0.json',
    `${PYPI}/pypi/requests/2.19.0/json`,
    'PyPI release requests 2.19.0',
  );
  await rec(
    'pypi/requests/0.0.0.json',
    `${PYPI}/pypi/requests/0.0.0/json`,
    'PyPI release 404 (missing version)',
  );
  await rec(
    'pypi/Requests.json',
    `${PYPI}/pypi/Requests/json`,
    'PyPI non-normalised name (redirect?)',
  );
  await rec(`pypi/${MISSING}.json`, `${PYPI}/pypi/${MISSING}/json`, 'PyPI project 404');
  // PEP 740: newest sigstore file (expected 200) and an old requests file (expected 404).
  const sigInfo = json(pySig);
  const latest = sigInfo.info?.version;
  const file = (sigInfo.releases?.[latest] ?? [])[0]?.filename;
  if (file) {
    await rec(
      `integrity/sigstore/${latest}/${file}.json`,
      `${PYPI}/integrity/sigstore/${latest}/${file}/provenance`,
      'PEP 740 provenance (expected 200)',
    );
  }
  const req = json(await raw(`${PYPI}/pypi/requests/2.19.0/json`));
  const oldFile = req.urls?.[0]?.filename;
  if (oldFile) {
    await rec(
      `integrity/requests/2.19.0/${oldFile}.json`,
      `${PYPI}/integrity/requests/2.19.0/${oldFile}/provenance`,
      'PEP 740 provenance (expected 404)',
    );
  }
  // Popular-list sources: probes only, not fixtures.
  for (const url of [
    'https://packages.ecosyste.ms/api/v1/registries/npmjs.org/packages?sort=downloads&order=desc&per_page=100&page=1',
    'https://packages.ecosyste.ms/api/v1/registries/npmjs.org/packages?sort=downloads&order=desc&per_page=1000&page=50',
    'https://hugovk.dev/top-pypi-packages/top-pypi-packages.min.json',
  ]) {
    try {
      const res = await fetch(url, { headers: HEADERS });
      const body = await res.text();
      let summary = `${body.length} bytes`;
      try {
        const v = JSON.parse(body);
        if (Array.isArray(v)) {
          summary = `array of ${v.length}; first: ${JSON.stringify({ name: v[0]?.name, downloads: v[0]?.downloads, downloads_period: v[0]?.downloads_period })}`;
        } else {
          summary = `keys ${Object.keys(v).join(',')}; rows ${v.rows?.length}; last_update ${v.last_update}`;
        }
      } catch {
        // not JSON; keep the size
      }
      const headers = [
        'link',
        'x-ratelimit-limit',
        'x-ratelimit-remaining',
        'x-total-count',
        'x-per-page',
      ]
        .map((h) => (res.headers.get(h) ? `${h}=${res.headers.get(h)}` : null))
        .filter(Boolean)
        .join(' ');
      probes.push(`${res.status} ${url}  ${summary}  ${headers}`);
    } catch (error) {
      probes.push(`ERROR ${url}  ${String(error)}`);
    }
  }

  console.log(`\nRecorded ${rows.length} files under test/fixtures/sources/${date}/\n`);
  console.log('Probe results (paste these back):');
  for (const p of probes) console.log(`  ${p}`);
  console.log('\n| File | Request | What | Date | SHA-256 |');
  console.log('| --- | --- | --- | --- | --- |');
  for (const row of rows) console.log(row);
}

/** M4 Task 2: the accept-risk label on a real PR, reduced to the fields depgate reads. */
async function recordM4() {
  const at = process.argv.indexOf('--m4');
  const [repo, pr] = [process.argv[at + 1] ?? '', process.argv[at + 2] ?? ''];
  const token = process.env.GITHUB_TOKEN ?? '';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^[1-9]\d*$/.test(pr) || token === '')
    throw new Error('usage: GITHUB_TOKEN=… record-fixtures.mjs --m4 <owner/repo> <pr>');
  const pick = {
    labels: (l) => ({ name: l.name }),
    timeline: (e) => ({
      id: e.id,
      event: e.event,
      actor: e.actor ? { login: e.actor.login } : e.actor,
      created_at: e.created_at,
      ...(e.label ? { label: { name: e.label.name } } : {}),
    }),
  };
  for (const kind of ['labels', 'timeline']) {
    const url = `https://api.github.com/repos/${repo}/issues/${pr}/${kind}?per_page=100&page=1`;
    const res = await fetch(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'depgate',
        'X-GitHub-Api-Version': '2026-03-10',
        Authorization: `Bearer ${token}`,
      },
      redirect: 'error',
    });
    console.log(
      `${kind}: HTTP ${res.status}, ${res.headers.get('content-type')}, accepted permissions: ${res.headers.get('x-accepted-github-permissions')}`,
    );
    if (!res.ok) throw new Error(`${kind} → HTTP ${res.status}`);
    const reduced = (await res.json()).map(pick[kind]);
    const bytes = Buffer.from(`${JSON.stringify(reduced, null, 2)}\n`);
    save(`github/${kind}.json`, bytes, 'GET', url, `PR ${kind}, reduced to the fields read`);
  }
  console.log(rows.join('\n'));
}
