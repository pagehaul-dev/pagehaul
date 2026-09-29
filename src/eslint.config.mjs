// SPDX-License-Identifier: MIT
import { defineConfig } from 'eslint/config';
import js from '@eslint/js';
import globals from 'globals';

export default defineConfig([
  js.configs.recommended,
  {
    files: ['**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
      'no-undef': 'error',
      'no-constant-condition': 'warn',
      'no-empty': ['error', { allowEmptyCatch: false }],
      'no-redeclare': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-throw-literal': 'error',
      'prefer-const': 'error',
      'no-var': 'error',
      'no-console': 'off',
    },
  },
  {
    // `**/tests/**` not `tests/**`: flat-config `files` patterns resolve against
    // the CWD, so the old glob only matched when eslint ran from `src/`. The
    // pre-commit hook runs from the repo root with `src/tests/*.mjs` paths, so
    // this block was silently skipped there and the test globals below were
    // never declared — turning pre-existing `no-undef` hits into a hard commit
    // failure for any staged test file. Match on either base.
    files: ['**/tests/**/*.mjs'],
    languageOptions: {
      globals: {
        test: 'readonly',
        describe: 'readonly',
        it: 'readonly',
        expect: 'readonly',
        beforeEach: 'readonly',
        afterEach: 'readonly',
        beforeAll: 'readonly',
        afterAll: 'readonly',
      },
    },
    // Tests use hasMockModule guard: let variables assigned conditionally inside
    // if (hasMockModule) blocks, and dynamic imports resolved at runtime inside
    // those blocks. ESLint's static analysis can't trace either pattern.
    rules: {
      'no-unassigned-vars': 'off',
      'no-undef': 'off',
    },
  },
  {
    ignores: ['node_modules/**', '.cache/**'],
  },
]);
