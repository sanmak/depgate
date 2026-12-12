import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALLOWED_HOSTS } from '../src/sources/http.js';

const readme = readFileSync(join(import.meta.dirname, '..', 'README.md'), 'utf8');

function egressBlock(): string {
  const start = readme.indexOf('<!-- egress-hosts:start -->');
  const end = readme.indexOf('<!-- egress-hosts:end -->');
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return readme.slice(start, end);
}

describe('README (M2-AC7.2)', () => {
  it('M2-AC7.2 the egress host list equals the client allowlist', () => {
    const hosts = [...egressBlock().matchAll(/^\| `([a-z0-9.-]+)` +\|/gm)].map((m) => m[1]);
    expect(hosts.sort()).toEqual([...ALLOWED_HOSTS].sort());
  });

  it('M2-AC7.2 says what is sent, that private package names reach OSV, caching, and no telemetry', () => {
    const block = egressBlock();
    expect(block).toMatch(/package names? and versions?/i);
    expect(block).toMatch(/private/i);
    expect(block).toMatch(/CVE ids?/i);
    expect(block).toMatch(/cach/i);
    expect(block).toMatch(/no telemetry/i);
  });

  it('M2-AC7.2 the status line is current and the supported lockfiles are listed', () => {
    expect(readme).not.toContain('M0 scaffold');
    for (const name of [
      'package-lock.json',
      'npm-shrinkwrap.json',
      'pnpm-lock.yaml',
      'yarn.lock',
      'requirements*.txt',
      'poetry.lock',
      'uv.lock',
    ]) {
      expect(readme).toContain(name);
    }
  });
});
