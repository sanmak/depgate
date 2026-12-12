import { afterEach, describe, expect, it } from 'vitest';
import { createWorkerParser, type WorkerParser } from '../../src/lockfiles/worker-host.js';

const worker = (name: string) => new URL(`../support/workers/${name}.mjs`, import.meta.url);
const input = (path: string) => ({ path, content: '{}' });

const hosts: WorkerParser[] = [];
function host(name: string, graceMs = 50): WorkerParser {
  const h = createWorkerParser(worker(name), graceMs);
  hosts.push(h);
  return h;
}
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((h) => h.close()));
});

describe('createWorkerParser (design D4, revised)', () => {
  it('AC5.5 returns the worker result and reuses one worker for several files', async () => {
    const h = host('echo');
    const a = await h.parse('npm-lock', input('a'), 1_000);
    const b = await h.parse('npm-lock', input('b'), 1_000);
    expect(a.packages[0]?.name).toBe('a');
    expect(b.packages[0]?.name).toBe('b');
  });

  it('AC5.5 a parse stuck in a library call is killed at budget + grace and reported as parse-timeout', async () => {
    const h = host('hang');
    const started = performance.now();
    const result = await h.parse('pnpm-lock', input('pnpm-lock.yaml'), 100);
    const elapsed = performance.now() - started;
    expect(result).toEqual({
      format: null,
      packages: [],
      diagnostics: [
        expect.objectContaining({
          code: 'parse-timeout',
          impact: 'unverified',
          lockfile: 'pnpm-lock.yaml',
        }),
      ],
    });
    expect(elapsed).toBeGreaterThanOrEqual(140);
    expect(elapsed).toBeLessThan(2_000);
  });

  it('AC5.5 after a kill, the next file gets a fresh worker', async () => {
    const h = host('hang');
    await h.parse('pnpm-lock', input('one'), 20);
    const second = await h.parse('pnpm-lock', input('two'), 20);
    expect(second.diagnostics[0]?.code).toBe('parse-timeout');
  });

  it('AC5.2 a crash inside the worker becomes malformed, not a crash of the action', async () => {
    const result = await host('crash').parse('npm-lock', input('package-lock.json'), 1_000);
    expect(result.diagnostics).toEqual([expect.objectContaining({ code: 'malformed' })]);
    expect(result.diagnostics[0]?.message).toContain('boom');
  });

  it('AC5.2 a worker that exits without answering becomes malformed', async () => {
    const result = await host('exit').parse('npm-lock', input('package-lock.json'), 1_000);
    expect(result.diagnostics[0]).toMatchObject({ code: 'malformed' });
    expect(result.diagnostics[0]?.message).toContain('exited');
  });

  it('close() is safe before any parse and twice', async () => {
    const h = host('echo');
    await h.close();
    await h.close();
  });
});
