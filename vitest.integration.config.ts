import { existsSync } from 'node:fs';

import { defineConfig } from 'vitest/config';

// The addresses of the local database (docs/slices/P0-03a.md). A name set in the environment already wins,
// which is how CI gives its own.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  test: {
    include: ['{apps,packages,tools}/**/*.integration.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/.astro/**'],
    environment: 'node',
    restoreMocks: true,
    globalSetup: ['./tools/db/integration-setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
