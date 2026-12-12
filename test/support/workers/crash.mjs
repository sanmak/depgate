// Stand-in parse worker that throws while parsing.
import { parentPort } from 'node:worker_threads';

parentPort.on('message', () => {
  throw new Error('boom');
});
