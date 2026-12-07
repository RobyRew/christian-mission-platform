import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['{apps,packages,tools}/**/*.test.ts'],
          // A test that needs a database runs under vitest.integration.config.ts. The tests of
          // packages/forms, packages/content and packages/home render Astro components and run under those
          // packages' own settings, and so do the rendering tests of apps/web and apps/app (`*.render.test.ts`).
          exclude: [
            '**/node_modules/**',
            '**/dist/**',
            '**/.astro/**',
            '**/*.integration.test.ts',
            'packages/forms/**',
            'packages/content/**',
            'packages/home/**',
            'apps/web/test/**/*.render.test.ts',
            'apps/app/test/**/*.render.test.ts',
          ],
          environment: 'node',
          restoreMocks: true,
          // A style sheet imported as text (`?raw`) keeps its text, as it does in the build: `app` writes the
          // page of a refused sign-in with the theme's tokens in it (apps/app/src/session.ts). Any other
          // style sheet is read as empty, the test runner's default.
          css: { include: [/\.css\?raw$/] },
        },
      },
      'packages/forms/vitest.config.ts',
      'packages/content/vitest.config.ts',
      'packages/home/vitest.config.ts',
      'apps/web/vitest.config.ts',
      'apps/app/vitest.config.ts',
    ],
  },
});
