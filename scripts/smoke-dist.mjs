// Smoke test for the built action (run after `npm run bundle`): proves dist/ works
// as shipped, which unit tests (run against src/) cannot.
//   1. node dist/index.js on a throwaway git repo with a real lockfile change,
//      with a preloaded fetch stub (smoke-fetch-stub.mjs) serving recorded API
//      responses, so the M2 vulnerability path runs with no network.
//   2. dist/parse-worker.js parses a real pnpm lockfile.
//   3. A key-dense YAML that outruns its budget is stopped by terminating the worker.
// Uses node:child_process only to drive git and node (eslint override, DECISIONS.md).

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { Worker } from 'node:worker_threads';

const root = join(import.meta.dirname, '..');
const dist = (f) => join(root, 'dist', f);
const failures = [];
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
    hosts.size > 0 &&
      [...hosts].every((h) => ['api.osv.dev', 'api.first.org', 'www.cisa.gov'].includes(h)),
    `only allowlisted hosts were contacted (${[...hosts].join(', ')})`,
  );
  check(
    stdout.split('\n').every((l) => l === '' || l.startsWith('depgate: ') || l.startsWith('::')),
    'every log line is prefixed',
  );
  check(/decision<<.*\nallow/s.test(readFileSync(outputPath, 'utf8')), 'decision output is allow');
  check(elapsed < 10_000, `end-to-end run under 10 s (${Math.round(elapsed)} ms)`);
} finally {
  rmSync(dir, { recursive: true, force: true });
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
