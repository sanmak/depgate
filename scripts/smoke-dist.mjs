// Smoke test for the built action (run after `npm run bundle`): proves dist/ works
// as shipped, which unit tests (run against src/) cannot.
//   1. node dist/index.js on a throwaway git repo with a real lockfile change,
//      with a preloaded fetch stub (smoke-fetch-stub.mjs) serving recorded API
//      responses, so the M2 vulnerability path runs with no network.
//   1b. M3: a PR adding an existing npm package, a nonexistent one and a PyPI package
//       runs the trust checks on recorded registry responses (M3-AC8.4).
//   1c. M4: the same PR in enforce mode blocks and exits 1 (M4-AC8.9).
//   2. dist/parse-worker.js parses a real pnpm lockfile.
//   3. A key-dense YAML that outruns its budget is stopped by terminating the worker.
// Uses node:child_process only to drive git and node (eslint override, DECISIONS.md).

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { Worker } from 'node:worker_threads';

const root = join(import.meta.dirname, '..');
const dist = (f) => join(root, 'dist', f);
const failures = [];
const ALLOWED = [
  'api.osv.dev',
  'api.first.org',
  'www.cisa.gov',
  'registry.npmjs.org',
  'api.npmjs.org',
  'pypi.org',
  'api.github.com',
];
const check = (ok, label) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) failures.push(label);
};

// 1. End to end ---------------------------------------------------------------
const dir = mkdtempSync(join(tmpdir(), 'depgate-smoke-'));
try {
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=smoke',
        '-c',
        'user.email=smoke@example.invalid',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: dir, encoding: 'utf8' },
    ).trim();
  const before = readFileSync(
    join(root, 'test/fixtures/real/typescript-action-652e01c.package-lock.json'),
  );
  const after = readFileSync(
    join(root, 'test/fixtures/real/typescript-action-684eb4f.package-lock.json'),
  );
  git('init', '-q');
  writeFileSync(join(dir, 'package-lock.json'), before);
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  writeFileSync(join(dir, 'package-lock.json'), after);
  git('commit', '-q', '-am', 'bump lodash');
  const head = git('rev-parse', 'HEAD');

  const eventPath = join(dir, '.git', 'event.json');
  const outputPath = join(dir, '.git', 'output.txt');
  const summaryPath = join(dir, '.git', 'summary.md');
  const hostsPath = join(dir, '.git', 'hosts.txt');
  writeFileSync(
    eventPath,
    JSON.stringify({ pull_request: { base: { sha: base }, head: { sha: head } } }),
  );
  writeFileSync(outputPath, '');
  writeFileSync(summaryPath, '');
  writeFileSync(hostsPath, '');

  const started = performance.now();
  const stub = join(root, 'scripts', 'smoke-fetch-stub.mjs');
  const stdout = execFileSync(process.execPath, ['--import', stub, dist('index.js')], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_WORKSPACE: dir,
      GITHUB_OUTPUT: outputPath,
      GITHUB_STEP_SUMMARY: summaryPath,
      DEPGATE_SMOKE_HOSTS: hostsPath,
    },
  });
  const elapsed = performance.now() - started;
  check(
    stdout.includes('changed lodash@4.17.23 (was 4.17.21)'),
    'dist/index.js reports the real lodash bump',
  );
  check(
    stdout.includes('::group::depgate: vulnerability data'),
    'dist/index.js runs the M2 lookup',
  );
  check(
    stdout.includes('depgate: 1 package(s) checked, 0 unknown,'),
    'lodash@4.17.23 is checked against recorded OSV data',
  );
  check(
    /depgate: GHSA-r5fr-rjxr-66jc lodash@4\.17\.23 in package-lock\.json: CVSS 8\.1 \(v3\.1\), .*fix 4\.18\.0/.test(
      stdout,
    ),
    'the recorded advisory, CVSS and fix are reported',
  );
  const hosts = new Set(readFileSync(hostsPath, 'utf8').split('\n').filter(Boolean));
  check(
    hosts.size > 0 && [...hosts].every((h) => ALLOWED.includes(h)),
    `only allowlisted hosts were contacted (${[...hosts].join(', ')})`,
  );
  check(
    stdout.includes('::group::depgate: trust checks'),
    'dist/index.js runs the M3 trust checks',
  );
  check(
    stdout.split('\n').every((l) => l === '' || l.startsWith('depgate: ') || l.startsWith('::')),
    'every log line is prefixed',
  );
  // CVSS 8.1 with a fix but no EPSS over the threshold: a warning.
  check(/decision<<[^\n]*\nwarn/.test(readFileSync(outputPath, 'utf8')), 'decision output is warn');
  check(elapsed < 10_000, `end-to-end run under 10 s (${Math.round(elapsed)} ms)`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// 1b. M3 trust checks end to end (M3-AC8.4) ------------------------------------
const dir3 = mkdtempSync(join(tmpdir(), 'depgate-smoke-m3-'));
try {
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=smoke',
        '-c',
        'user.email=smoke@example.invalid',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: dir3, encoding: 'utf8' },
    ).trim();
  const lock = (packages) =>
    JSON.stringify({
      name: 'smoke',
      lockfileVersion: 3,
      packages: {
        '': { name: 'smoke', dependencies: Object.fromEntries(Object.entries(packages)) },
        ...Object.fromEntries(
          Object.entries(packages).map(([n, v]) => [`node_modules/${n}`, { version: v }]),
        ),
      },
    });
  git('init', '-q');
  writeFileSync(join(dir3, 'package-lock.json'), lock({}));
  writeFileSync(join(dir3, 'requirements.txt'), '');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  writeFileSync(
    join(dir3, 'package-lock.json'),
    lock({ 'left-pad': '1.3.0', 'this-package-does-not-exist-zz9q': '1.0.0' }),
  );
  writeFileSync(join(dir3, 'requirements.txt'), 'sigstore==4.6.0\n');
  git('commit', '-q', '-am', 'add deps');
  const head = git('rev-parse', 'HEAD');
  const eventPath = join(dir3, '.git', 'event.json');
  const hostsPath = join(dir3, '.git', 'hosts.txt');
  const outputPath = join(dir3, '.git', 'output.txt');
  writeFileSync(
    eventPath,
    JSON.stringify({ pull_request: { number: 7, base: { sha: base }, head: { sha: head } } }),
  );
  for (const f of [hostsPath, outputPath, join(dir3, '.git', 'summary.md')]) writeFileSync(f, '');
  const env3 = {
    PATH: process.env.PATH,
    GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_EVENT_PATH: eventPath,
    GITHUB_WORKSPACE: dir3,
    GITHUB_OUTPUT: outputPath,
    GITHUB_STEP_SUMMARY: join(dir3, '.git', 'summary.md'),
    GITHUB_REPOSITORY: 'o/r',
    'INPUT_GITHUB-TOKEN': 'smoke-token',
    DEPGATE_SMOKE_HOSTS: hostsPath,
  };
  const stdout = execFileSync(
    process.execPath,
    ['--import', join(root, 'scripts', 'smoke-fetch-stub.mjs'), dist('index.js')],
    { cwd: dir3, encoding: 'utf8', env: env3 },
  );
  check(stdout.includes('::group::depgate: trust checks'), 'M3: the trust group is logged');
  check(
    /depgate: not-found this-package-does-not-exist-zz9q@1\.0\.0 in package-lock\.json: package/.test(
      stdout,
    ),
    'M3: the recorded npm 404 is a package-level not-found',
  );
  check(
    stdout.includes('depgate: deprecated left-pad@1.3.0 in package-lock.json: deprecated'),
    'M3: left-pad 1.3.0 is flagged deprecated from the recorded packument',
  );
  check(!/not-found left-pad/.test(stdout), 'M3: an existing package is not not-found');
  check(!/not-found sigstore/.test(stdout), 'M3: the PyPI package is found');
  const hosts = new Set(readFileSync(hostsPath, 'utf8').split('\n').filter(Boolean));
  check(
    ['registry.npmjs.org', 'api.npmjs.org', 'pypi.org'].every((h) => hosts.has(h)) &&
      [...hosts].every((h) => ALLOWED.includes(h)),
    `M3: registries contacted, nothing outside the allowlist (${[...hosts].join(', ')})`,
  );
  check(
    /decision<<[^\n]*\nblock/.test(readFileSync(outputPath, 'utf8')),
    'M4: decision output is block',
  );
  check(hosts.has('api.github.com'), 'M4: the label is looked up when something blocks');

  // 1c. Same PR, enforce mode: the not-found package fails the check.
  const enforced = spawnSync(
    process.execPath,
    ['--import', join(root, 'scripts', 'smoke-fetch-stub.mjs'), dist('index.js')],
    { cwd: dir3, encoding: 'utf8', env: { ...env3, INPUT_MODE: 'enforce' } },
  );
  check(enforced.status === 1, `M4: enforce mode exits 1 on a block (${enforced.status})`);
  check(
    /^::error::depgate: \d+ blocking finding\(s\)/m.test(enforced.stdout),
    'M4: the failure message gives the count',
  );
  check(!(stdout + enforced.stdout).includes('smoke-token'), 'M4: the token is never printed');
} finally {
  rmSync(dir3, { recursive: true, force: true });
}

// 2 + 3. The worker bundle ------------------------------------------------------
function ask(input, family, budgetMs, killAfterMs) {
  return new Promise((resolve) => {
    const worker = new Worker(dist('parse-worker.js'));
    const timer = setTimeout(async () => {
      await worker.terminate();
      resolve({ killed: true });
    }, killAfterMs);
    worker.once('message', async (result) => {
      clearTimeout(timer);
      await worker.terminate();
      resolve({ killed: false, result });
    });
    worker.postMessage({ family, input, budgetMs });
  });
}

const defu = readFileSync(join(root, 'test/fixtures/real/defu-82632b6.pnpm-lock.yaml'), 'utf8');
const parsed = await ask({ path: 'pnpm-lock.yaml', content: defu }, 'pnpm-lock', 10_000, 15_000);
check(
  !parsed.killed && parsed.result.packages.length > 200 && parsed.result.diagnostics.length === 0,
  'worker parses real pnpm lockfile',
);

const uvLock = readFileSync(join(root, 'test/fixtures/real/uv-02f0d85.uv.lock'), 'utf8');
const uvParsed = await ask({ path: 'uv.lock', content: uvLock }, 'uv-lock', 10_000, 15_000);
check(
  !uvParsed.killed &&
    uvParsed.result.packages.length > 90 &&
    uvParsed.result.diagnostics.length === 0,
  'worker parses real uv lockfile (TOML)',
);

const lines = ["lockfileVersion: '9.0'\njunk:\n"];
for (let i = 0; i < 400_000; i++) lines.push(`  k${i}: 1\n`);
const started = performance.now();
const slow = await ask({ path: 'pnpm-lock.yaml', content: lines.join('') }, 'pnpm-lock', 50, 300);
check(
  slow.killed && performance.now() - started < 2_000,
  'key-dense YAML over budget is stopped by terminating the worker',
);

if (failures.length > 0) {
  console.error(`smoke-dist: ${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('smoke-dist: all checks passed');
