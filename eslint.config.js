import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import astro from 'eslint-plugin-astro';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores([
    '**/node_modules/',
    '**/dist/',
    '**/.astro/',
    '**/test-results/',
    '**/playwright-report/',
    'gitdir/',
    'private/',
  ]),

  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      globals: globals.node,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
      reportUnusedInlineConfigs: 'error',
    },
    rules: {
      eqeqeq: 'error',
      'no-console': 'error',
      // Internal packages are loaded as source by Vite and by Node's type stripping (docs/development.md),
      // and Node resolves a relative import only when it names the file as it is on disk.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^\\.{1,2}/(?:.*/)?[^/.]+$',
              message:
                "A relative import names its file with its extension, for example './log.ts'.",
            },
            {
              regex: '^\\.{1,2}/.*\\.[cm]?js$',
              message: 'Import TypeScript source by its .ts name.',
            },
          ],
        },
      ],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
    },
  },

  // Astro components. Their frontmatter is type-checked by `astro check`; the type-aware lint rules need a
  // TypeScript program that does not understand .astro files, so they are switched off here.
  astro.configs.recommended,
  {
    files: ['**/*.astro'],
    extends: [tseslint.configs.disableTypeChecked],
    rules: {
      // docs/plan/04-security-privacy.md §7.7: text is never rendered as markup.
      'astro/no-set-html-directive': 'error',
    },
  },

  // Plain JavaScript configuration files are outside every TypeScript project.
  {
    files: ['**/*.js', '**/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
  },

  // Code that runs in the browser inside a Playwright test.
  {
    files: ['tests/e2e/**/*.ts'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
);
