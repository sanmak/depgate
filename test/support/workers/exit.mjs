// Stand-in parse worker that exits without answering.
import process from 'node:process';
import { parentPort } from 'node:worker_threads';

parentPort.on('message', () => {
  process.exit(3);
});
