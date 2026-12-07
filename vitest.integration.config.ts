import { existsSync } from 'node:fs';

import { defineConfig } from 'vitest/config';

// The addresses of the local database (docs/slices/P0-03a.md). A name set in the environment already wins,
// which is how CI gives its own.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'integration',
          include: ['{apps,packages,tools}/**/*.integration.test.ts'],
          // The site's rendering tests over a database compile Astro components and run under
          // apps/web/vitest.integration.config.ts, the project `web-integration`.
          exclude: [
            '**/node_modules/**',
            '**/dist/**',
            '**/.astro/**',
            'apps/web/test/**/*.render.integration.test.ts',
          ],
          environment: 'node',
          restoreMocks: true,
          globalSetup: ['./tools/db/integration-setup.ts'],
          testTimeout: 30_000,
          hookTimeout: 30_000,
        },
      },
      'apps/web/vitest.integration.config.ts',
    ],
  },
});
