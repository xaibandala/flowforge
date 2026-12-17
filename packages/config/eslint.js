import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/** Server-only packages that must never be bundled into the browser app. */
const serverOnlyImports = [
  { name: '@flowforge/database', message: 'Server-only package. Not allowed in apps/web.' },
  { name: '@flowforge/server-common', message: 'Server-only package. Not allowed in apps/web.' },
  { name: '@flowforge/nodes/executors', message: 'Node executors run in the worker only.' },
];

/**
 * Shared ESLint flat config. Import boundaries follow docs/architecture/monorepo-structure.md §3.
 */
export default defineConfig(
  globalIgnores([
    '**/dist/**',
    '**/coverage/**',
    '**/node_modules/**',
    '**/src/generated/**',
    '**/*.d.ts',
  ]),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      eqeqeq: ['error', 'always'],
    },
  },
  {
    // NestJS dependency injection reads constructor parameter types at runtime.
    // `import type` would erase them, so the type-import rule is off for the server apps.
    files: ['apps/api/**/*.ts', 'apps/worker/**/*.ts'],
    rules: { '@typescript-eslint/consistent-type-imports': 'off' },
  },
  {
    files: ['packages/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['**/apps/**'], message: 'Packages must not import from apps.' }] },
      ],
    },
  },
  {
    // Browser-safe packages (monorepo rule 3).
    files: [
      'packages/shared-types/**/*.ts',
      'packages/node-sdk/**/*.ts',
      'packages/workflow-core/**/*.ts',
      'packages/nodes/src/definitions/**/*.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: serverOnlyImports,
          patterns: [
            {
              group: ['node:*'],
              message: 'Browser-safe package: Node.js built-ins are not allowed.',
            },
            { group: ['**/apps/**'], message: 'Packages must not import from apps.' },
          ],
        },
      ],
    },
  },
  {
    // Engine tests may run the real executors; tests are never bundled for the browser.
    files: ['packages/workflow-core/test/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: serverOnlyImports.filter((entry) => entry.name !== '@flowforge/nodes/executors'),
          patterns: [
            {
              group: ['node:*'],
              message: 'Browser-safe package: Node.js built-ins are not allowed.',
            },
            { group: ['**/apps/**'], message: 'Packages must not import from apps.' },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'no-restricted-imports': ['error', { paths: serverOnlyImports }],
    },
  },
  prettier,
);
