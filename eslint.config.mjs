import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/cdk.out/**',
      '**/build/**',
      '**/dist/**',
      '**/.dart_tool/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
];
