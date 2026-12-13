// The bundled popular-package lists (SPEC §5; M3 design D9). Static JSON imports,
// inlined into dist/index.js by @rollup/plugin-json: no file read at run time and
// no computed import. Validated by evaluateTrust (popularListSchema) once per run.
// Refreshed only by a maintainer (`npm run update-popular`); SHA-256 pinned in
// DECISIONS.md and test/popular-data.test.ts.

import npm from '../../data/popular-npm.json' with { type: 'json' };
import pypi from '../../data/popular-pypi.json' with { type: 'json' };

export const BUNDLED_POPULAR: { npm: unknown; pypi: unknown } = { npm, pypi };
