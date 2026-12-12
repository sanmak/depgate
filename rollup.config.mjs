// Bundles the action into a single ESM file at dist/index.js.
// dist/ is committed and must only ever be produced by `npm run bundle`.
import commonjs from '@rollup/plugin-commonjs';
import json from '@rollup/plugin-json';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import typescript from '@rollup/plugin-typescript';
import license from 'rollup-plugin-license';

/** Known-harmless warnings from @actions/* CommonJS output; anything else still prints. */
const IGNORED_IN_DEPS = new Set(['THIS_IS_UNDEFINED', 'CIRCULAR_DEPENDENCY']);

export default {
  onwarn(warning, warn) {
    const fromDeps = (warning.id ?? warning.ids?.join(' ') ?? '').includes('node_modules');
    if (IGNORED_IN_DEPS.has(warning.code) && fromDeps) return;
    warn(warning);
  },
  input: 'src/index.ts',
  output: {
    file: 'dist/index.js',
    format: 'es',
    sourcemap: false,
    inlineDynamicImports: true,
  },
  plugins: [
    typescript({ tsconfig: './tsconfig.build.json' }),
    nodeResolve({ preferBuiltins: true, exportConditions: ['node'] }),
    commonjs(),
    json(),
    license({
      thirdParty: {
        output: { file: 'dist/licenses.txt' },
      },
    }),
  ],
};
