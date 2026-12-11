import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      'apps/mobile/dist-web/**',
      'apps/mobile/.expo/**',
      'apps/mobile/src/api/schema.g.ts',
      'apps/mobile/*.config.js',
      'apps/mobile/*.cjs',
      '**/dist/**',
      'apps/desktop/out/**',
      'apps/desktop/release/**',
      'packages/contracts/src/generated/**',
      'design/**',
      'docs/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      'no-console': 'off',
      eqeqeq: ['error', 'smart'],
      'prefer-const': 'error',
    },
  },
  {
    files: ['apps/desktop/src/renderer/**/*.ts', 'apps/desktop/src/renderer/**/*.tsx'],
    rules: {
      // SECURITY.md §4.1 E15: the renderer is the one context where an injection becomes code
      // execution inside a privileged window. These three are the only ways to build executable
      // HTML from a string, and nothing in this interface needs them (DESIGN.md §1.1 R5).
      'no-restricted-syntax': [
        'error',
        {
          selector: 'JSXAttribute[name.name="dangerouslySetInnerHTML"]',
          message:
            'No dangerouslySetInnerHTML in the renderer (docs/SECURITY.md §4.1 E15). Render text as a child.',
        },
        {
          selector: "CallExpression[callee.name='eval']",
          message: 'eval() is banned in the renderer (docs/SECURITY.md §4.1 E15).',
        },
        {
          selector: "NewExpression[callee.name='Function']",
          message: 'new Function() is banned in the renderer (docs/SECURITY.md §4.1 E15).',
        },
      ],
    },
  },
  {
    files: ['**/*.test.ts', '**/*.test.tsx', 'packages/test-utils/**/*.ts', 'scripts/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    // Expo config plugins are CommonJS by contract (loaded by @expo/config-plugins from
    // app.config.js); `require`/`module` are the runtime, not a style choice.
    files: ['apps/mobile/plugins/**/*.js'],
    languageOptions: {
      globals: {
        module: 'readonly',
        require: 'readonly',
      },
    },
    rules: {
      '@typescript-eslint/no-require-imports': 'off',
      'no-undef': 'off',
    },
  },
  {
    files: ['scripts/**/*.mjs', '**/scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
        Buffer: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': 'off',
      'no-undef': 'off',
    },
  },
);
