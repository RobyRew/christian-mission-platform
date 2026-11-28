import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['{apps,packages,tools}/**/*.test.ts'],
          // A test that needs a database runs under vitest.integration.config.ts. The tests of
          // packages/forms render Astro components and run under that package's own settings.
          exclude: [
            '**/node_modules/**',
            '**/dist/**',
            '**/.astro/**',
            '**/*.integration.test.ts',
            'packages/forms/**',
          ],
          environment: 'node',
          restoreMocks: true,
        },
      },
      'packages/forms/vitest.config.ts',
    ],
  },
});
