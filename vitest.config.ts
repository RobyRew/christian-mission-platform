import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{apps,packages,tools}/**/*.test.ts'],
    // A test that needs a database runs under vitest.integration.config.ts.
    exclude: ['**/node_modules/**', '**/dist/**', '**/.astro/**', '**/*.integration.test.ts'],
    environment: 'node',
    restoreMocks: true,
  },
});
