// Stand-in parse worker that never answers: simulates a library call stuck on hostile input.
import { parentPort } from 'node:worker_threads';

parentPort.on('message', () => {
  for (;;) {
    // spin
  }
});
