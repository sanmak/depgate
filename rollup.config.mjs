// Bundles the action into two single-file ESM bundles:
//   dist/index.js        the action (orchestration, git, worker host)
//   dist/parse-worker.js lockfile parsers, run in a worker thread with a hard
//                        time limit (design D4); the only bundle with `yaml`
// dist/ is committed and must only ever be produced by `npm run bundle`.
import commonjs from '@rollup/plugin-commonjs';
import json from '@rollup/plugin-json';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import typescript from '@rollup/plugin-typescript';
import license from 'rollup-plugin-license';

/** Known-harmless warnings from @actions/* CommonJS output; anything else still prints. */
const IGNORED_IN_DEPS = new Set(['THIS_IS_UNDEFINED', 'CIRCULAR_DEPENDENCY']);

function onwarn(warning, warn) {
  const fromDeps = (warning.id ?? warning.ids?.join(' ') ?? '').includes('node_modules');
  if (IGNORED_IN_DEPS.has(warning.code) && fromDeps) return;
  warn(warning);
}

function bundle(input, file, licenses) {
  return {
    onwarn,
    input,
    output: { file, format: 'es', sourcemap: false, inlineDynamicImports: true },
    plugins: [
      typescript({ tsconfig: './tsconfig.build.json' }),
      nodeResolve({ preferBuiltins: true, exportConditions: ['node'] }),
      commonjs(),
      json(),
      license({ thirdParty: { output: { file: licenses } } }),
    ],
  };
}

export default [
  bundle('src/index.ts', 'dist/index.js', 'dist/licenses.txt'),
  bundle('src/lockfiles/parse-worker.ts', 'dist/parse-worker.js', 'dist/licenses-parse-worker.txt'),
];
