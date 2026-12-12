// Worker-thread entry (bundled to dist/parse-worker.js). Parses one lockfile per
// message. The host terminates this thread when it overruns its budget, so a
// slow library call (yaml on hostile input) can never stall the action.
// Glue only: logic lives in registry.ts and is unit-tested there.

import { parentPort } from 'node:worker_threads';
import { parseRequest, type ParseRequest } from './registry.js';

parentPort?.on('message', (request: ParseRequest) => {
  parentPort?.postMessage(parseRequest(request));
});
