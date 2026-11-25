import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{apps,packages,tools}/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/.astro/**'],
    environment: 'node',
    restoreMocks: true,
  },
});
