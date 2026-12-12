import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/', 'coverage/', 'build/', 'node_modules/'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    rules: {
      // SPEC §9: no dynamic code execution, ever.
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ImportExpression[source.type!="Literal"]',
          message: 'Dynamic import of a computed path is not allowed (SPEC §9).',
        },
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'node:child_process',
              message:
                'depgate must never execute anything (SPEC §9). Use git via @actions/exec only in context.ts.',
            },
            { name: 'child_process', message: 'Use node: prefix, and see SPEC §9.' },
            { name: 'node:vm', message: 'No dynamic code (SPEC §9).' },
          ],
        },
      ],
    },
  },
);
