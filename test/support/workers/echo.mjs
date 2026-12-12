// Stand-in parse worker: answers every request with an empty result naming the path.
import { parentPort } from 'node:worker_threads';

parentPort.on('message', (request) => {
  parentPort.postMessage({
    format: 'package-lock',
    packages: [
      {
        name: request.input.path,
        version: '1.0.0',
        direct: false,
        scope: 'unknown',
        origin: 'registry',
        registry: null,
      },
    ],
    diagnostics: [],
  });
});
