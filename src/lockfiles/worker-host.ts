// Runs lockfile parsing in a worker thread with a hard time limit and a memory
// cap (design D4, revised 2026-12-12 after hostile testing showed yaml can take
// ~0.7 s/MiB). On overrun the worker is terminated and the file reported as
// parse-timeout; the action itself keeps running.

import { Worker } from 'node:worker_threads';
import type { Diagnostic, LockfileFamily, ParseInput, ParsedLockfile } from '../types.js';
import { diagnostic } from './diagnostics.js';

/** Extra time beyond the cooperative budget before the thread is killed. */
const GRACE_MS = 1_000;
/** Heap cap for the parse thread; an out-of-memory parse kills only the worker. */
const WORKER_HEAP_MB = 1024;

export interface WorkerParser {
  parse(family: LockfileFamily, input: ParseInput, budgetMs: number): Promise<ParsedLockfile>;
  close(): Promise<void>;
}

function failed(path: string, code: Diagnostic['code'], message: string): ParsedLockfile {
  return {
    format: null,
    packages: [],
    diagnostics: [diagnostic(path, code, 'unverified', message)],
  };
}

/**
 * `workerUrl` defaults to dist/parse-worker.js next to the bundled dist/index.js.
 * Tests pass a stand-in worker.
 */
export function createWorkerParser(
  workerUrl: URL = new URL('./parse-worker.js', import.meta.url),
  graceMs: number = GRACE_MS,
): WorkerParser {
  let worker: Worker | null = null;

  const spawn = (): Worker => {
    const w = new Worker(workerUrl, { resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB } });
    w.unref();
    // An error while idle (no parse in flight) must not crash the action.
    w.on('error', () => {
      if (worker === w) worker = null;
    });
    return w;
  };

  const kill = async () => {
    const w = worker;
    worker = null;
    if (w) await w.terminate();
  };

  return {
    parse(family, input, budgetMs) {
      worker ??= spawn();
      const w = worker;
      return new Promise<ParsedLockfile>((resolve) => {
        let settled = false;
        const finish = (result: ParsedLockfile, terminate: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          w.off('message', onMessage);
          w.off('error', onError);
          w.off('exit', onExit);
          if (terminate) void kill();
          resolve(result);
        };
        const onMessage = (result: ParsedLockfile) => finish(result, false);
        const onError = (error: Error) =>
          finish(
            failed(
              input.path,
              'malformed',
              `parser crashed (${error.name}: ${error.message.slice(0, 120)})`,
            ),
            true,
          );
        const onExit = (code: number) =>
          finish(failed(input.path, 'malformed', `parser exited (code ${code})`), true);
        const timer = setTimeout(
          () =>
            finish(
              failed(
                input.path,
                'parse-timeout',
                'parse time budget exceeded; parser thread stopped',
              ),
              true,
            ),
          Math.max(0, budgetMs) + graceMs,
        );
        w.on('message', onMessage);
        w.once('error', onError);
        w.once('exit', onExit);
        w.postMessage({ family, input, budgetMs });
      });
    },
    close: kill,
  };
}
