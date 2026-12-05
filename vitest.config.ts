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
          // packages' own settings.
          exclude: [
            '**/node_modules/**',
            '**/dist/**',
            '**/.astro/**',
            '**/*.integration.test.ts',
            'packages/forms/**',
            'packages/content/**',
            'packages/home/**',
          ],
          environment: 'node',
          restoreMocks: true,
        },
      },
      'packages/forms/vitest.config.ts',
      'packages/content/vitest.config.ts',
      'packages/home/vitest.config.ts',
    ],
  },
});
