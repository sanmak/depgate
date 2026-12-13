/* global console, fetch */
// Temporary, for #66. Never merged. Checks the GitHub behaviour that the M5 design
// assumes (D1, D5, D7) and prints PASS, FAIL or INFO for each point.
// It leaves its comments on the PR, so they can also be read in the browser.
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

const { GITHUB_REPOSITORY: REPO, GITHUB_TOKEN: TOKEN = '', PR } = process.env;
const MARKER = '<!-- depgate:v1 -->';
const ZWSP = '​';
const TOOL = 'depgate-probe';

let failed = false;
const info = (label, value) => console.log(`INFO  ${label}: ${JSON.stringify(value)}`);
const check = (ok, label, detail = '') => {
  if (!ok) failed = true;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail === '' ? '' : ` (${detail})`}`);
};
const pause = () => new Promise((resolve) => setTimeout(resolve, 1000));

async function api(method, path, body, accept = 'application/vnd.github+json') {
  const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    method,
    headers: {
      accept,
      authorization: `Bearer ${TOKEN}`,
      'x-github-api-version': '2026-03-10',
      'user-agent': 'depgate-probe',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Reported through the status.
  }
  return {
    status: res.status,
    permissions: res.headers.get('x-accepted-github-permissions'),
    json,
  };
}

// --- Escaping candidates (design D5) ---------------------------------------

const clean = (v) => v.replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, '');
const references = (v) => v.replace(/[&<>"'`*_~[\]()!|\\$#]/g, (c) => `&#${c.codePointAt(0)};`);
const breakLinks = (v) =>
  v
    .replace(/@(?=\S)/g, `@${ZWSP}`)
    // A reference alone does not stop math: GitHub looks for $ after decoding.
    // The space has to come before the $; after it, the text still turned into math.
    .replace(/\$/g, `${ZWSP}$$`)
    .replace(/#(?=\d)/g, `#${ZWSP}`)
    .replace(/\bGH-(?=\d)/gi, (m) => `${m}${ZWSP}`)
    .replace(/:(?=\/\/)/g, `:${ZWSP}`)
    .replace(/\bwww(?=\.)/gi, (m) => `${m}${ZWSP}`)
    .replace(/\b[0-9a-f]{7,40}\b/gi, (m) => m.replace(/.{6}(?=.)/g, `$&${ZWSP}`));

const ENCODERS = {
  raw: (v) => v,
  'references only': (v) => references(clean(v)),
  markdownCode: (v) => `\`${clean(v).replace(/[`|\\]/g, '�')}\``,
  markdownText: (v) => references(breakLinks(clean(v))),
};

// GitHub turns these into links when they are not escaped. They name only this
// repository, its owner and example.com, so nobody else is notified.
const LINKABLE = [
  '@sanmak',
  '#66',
  'GH-66',
  'sanmak/depgate#66',
  '9e07a3e',
  'sanmak/depgate@9e07a3e',
  'https://example.com/a',
  'http://example.com/a',
  'www.example.com',
  'probe@example.com',
  '[x](https://example.com)',
];
const UNCERTAIN = [
  'CVE-2021-23337',
  'GHSA-35jh-r3h4-6jhm',
  'ftp://example.com/a',
  'mailto:probe@example.com',
  'xmpp:probe@example.com',
];
const HOSTILE = [
  'x`](https://example.com)',
  '``x`` https://example.com',
  '![x](https://example.com/x.png)',
  '<img src=x>',
  '<a href="https://example.com">x</a>',
  '<https://example.com>',
  'a|b',
  'a\\|b',
  'a\nb\n\n# heading',
  '</details>',
  '</td></tr></table>',
  '-->',
  MARKER,
  '&#64;sanmak',
  '&commat;sanmak',
  '$(id)',
  '$x^2$',
  '$$x^2$$',
  '$`x^2`$',
  'costs $5 and $6',
  '$CVE-2021-23337$',
  '**bold** _it_ ~~no~~',
  'a‮b​c',
  '\\',
  ' ',
];

const ACTIVE =
  /<(?:a|img|svg|iframe|math-renderer|strong|em|del|h[1-6])\b|user-mention|team-mention|issue-link|commit-link/gi;
// GitHub links known advisory ids to its own advisory page. Whether that is allowed is
// a decision for the spec, so it is reported but does not fail the probe.
const ADVISORY = /<a title="[^"]*" data-hovercard-type="advisory"[^>]*>/g;
const active = (html) => [...new Set([...html.matchAll(ACTIVE)].map((m) => m[0]))];

const table = (encode, values) =>
  [
    MARKER,
    '### Probe for #66',
    '',
    '| n | value |',
    '|---|---|',
    ...values.map((v, i) => `| ${String(i)} | ${encode(v)} |`),
  ].join('\n');

const rowsOf = (html) =>
  html
    .split(/<tr[^>]*>/)
    .slice(2)
    .map((row) => /<td[^>]*>\d+<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/.exec(row)?.[1] ?? null);

async function escaping(name, values, mode) {
  const created = await api('POST', `/issues/${PR}/comments`, {
    body: table(ENCODERS[name], values),
  });
  if (created.status !== 201) {
    check(false, `${name}: comment created`, String(created.status));
    return;
  }
  const read = await api(
    'GET',
    `/issues/comments/${created.json.id}`,
    undefined,
    'application/vnd.github.html+json',
  );
  const html = read.json?.body_html ?? '';
  const rows = rowsOf(html);
  check(rows.length === values.length, `${name}: table kept ${String(values.length)} rows`);
  values.forEach((value, i) => {
    const cell = rows[i] ?? null;
    const label = `${name} ${JSON.stringify(value)}`;
    const found = cell === null ? ['row missing'] : active(cell.replace(ADVISORY, ''));
    if (mode === 'inert' && cell?.match(ADVISORY)) info('advisory link', value);
    if (mode === 'inert') check(found.length === 0, label, found.join(', '));
    if (mode === 'control' && LINKABLE.includes(value))
      check(found.length > 0, `${label} is linked when not escaped`);
    console.log(`      ${JSON.stringify(cell)}`);
  });
  await pause();
}

async function comments() {
  // D1: this only tells which kind of token it is. The token itself is never printed.
  check(TOKEN.startsWith('ghs_'), 'github.token starts with ghs_');

  const body = `${MARKER}\n### Probe for #66\n\nCreated.`;
  const created = await api('POST', `/issues/${PR}/comments`, { body });
  check(created.status === 201, 'create comment', String(created.status));
  info('permissions accepted for create', created.permissions);
  if (created.status !== 201) {
    info('error', created.json?.message);
    return;
  }
  const { id, user } = created.json;
  info('author', { login: user.login, type: user.type, id: user.id });
  info('app', created.json.performed_via_github_app?.slug ?? null);
  check(user.login === 'github-actions[bot]' && user.type === 'Bot', 'author is the Actions bot');
  check(created.json.body === body, 'body comes back unchanged');

  const path = `/issues/comments/${id}`;
  const edited = await api('PATCH', path, { body: `${body} Edited.` });
  check(edited.status === 200, 'edit comment', String(edited.status));
  check(edited.json?.id === id, 'edit keeps the id');
  info('permissions accepted for edit', edited.permissions);

  const listed = await api('GET', `/issues/${PR}/comments?per_page=100`);
  check(listed.status === 200, 'list comments', String(listed.status));
  info('permissions accepted for list', listed.permissions);
  const own = Array.isArray(listed.json) ? listed.json.find((c) => c.id === id) : undefined;
  check(own?.user.login === user.login && own?.user.type === user.type, 'list names the author');
  check(own?.body.startsWith(MARKER) === true, 'listed body starts with the marker');

  // Sizes in code points. The last character is fixed, to notice a silent cut.
  for (const [kind, char] of [
    ['1 byte', 'a'],
    ['2 bytes', 'é'],
    ['4 bytes', '🛑'],
  ]) {
    for (const size of [16384, 32768, 60000, 65535, 65536, 65537]) {
      const long = `${MARKER}${char.repeat(size - MARKER.length - 1)}Z`;
      const r = await api('PATCH', path, { body: long });
      const kept = r.status === 200 && r.json?.body === long;
      const label = `${String(size)} characters of ${kind}`;
      // 60 000 UTF-16 units is the planned cap, so this is the size that has to work.
      if (long.length <= 60000) check(kept, label, String(r.status));
      else info(label, { status: r.status, kept, error: r.json?.errors ?? r.json?.message });
      await pause();
    }
  }
  await api('PATCH', path, { body: `${MARKER}\nSize probe finished.` });

  const commit = await api('GET', '/commits/9e07a3e');
  const sha = commit.json?.sha ?? '';
  check(/^[0-9a-f]{40}$/.test(sha), 'full hash of 9e07a3e found');
  LINKABLE.push(sha);
  const values = [...LINKABLE, ...UNCERTAIN];

  await escaping('raw', values, 'control');
  await escaping('references only', values, 'info');
  await escaping('markdownCode', [...values, ...HOSTILE], 'inert');
  await escaping('markdownText', [...values, ...HOSTILE], 'inert');
}

// --- SARIF (design D7) -------------------------------------------------------

const sarifText = (v) => clean(v).replace(/[[\]\\]/g, '\\$&');

function sarifWrite() {
  const text = { text: 'Probe rule' };
  const result = (n) => ({
    ruleId: 'probe',
    level: 'warning',
    message: { text: `${String(n)} ${sarifText('[x](https://example.com) \\ <b> @sanmak')}` },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri: 'package-lock.json', uriBaseId: '%SRCROOT%' },
          region: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 2 },
        },
      },
    ],
    partialFingerprints: { primaryLocationLineHash: `${String(n).repeat(64)}:1` },
  });
  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: TOOL,
            rules: [{ id: 'probe', shortDescription: text, fullDescription: text, help: text }],
          },
        },
        results: [result(1), result(2)],
      },
    ],
  };
  const file = join(mkdtempSync(join(process.env.RUNNER_TEMP, 'depgate-')), 'depgate.sarif');
  writeFileSync(file, JSON.stringify(sarif), { flag: 'wx' });
  appendFileSync(process.env.GITHUB_OUTPUT, `sarif-file=${file}\n`);
  info('written to', file);
}

async function sarifRead() {
  // Reached only when the upload step, which waits for processing, succeeded.
  check(true, 'SARIF accepted from an absolute path under RUNNER_TEMP');
  const query = `ref=refs/pull/${PR}/merge&tool_name=${TOOL}`;
  let alerts;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    alerts = await api('GET', `/code-scanning/alerts?${query}`);
    if (Array.isArray(alerts.json) && alerts.json.length > 0) break;
    await pause();
  }
  const found = Array.isArray(alerts.json) ? alerts.json : [];
  check(found.length === 2, 'two results on one line stay two alerts', String(found.length));
  for (const a of found) info('alert message', a.most_recent_instance?.message?.text);
}

const modes = { comments, 'sarif-write': sarifWrite, 'sarif-read': sarifRead };
await modes[process.argv[2]]();
if (failed) process.exitCode = 1;
